import { ipcMain } from './ipcCompat'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import readline from 'node:readline'
import { openPath } from './openPath'
import { execute } from './mysqlHandle'
import {
  findMysqldump,
  findMysqlClient,
  getMissingBinMessage,
  runMysqldump,
  runMysqlClient,
  createDatabaseIfNeeded,
  queryViews,
  buildSslArgs,
  LogEntry,
} from './mysqlBinUtils'
import { DbSslConfig } from '@/types/db'

// 备份文件存储根路径
const BACKUP_DIR = path.join(os.homedir(), '.sooboo', 'backups')

// 确保目录存在
if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
}

interface BackupMeta {
  id: string
  name: string
  fileName: string
  createdAt: string
  modifiedAt: string
  fileSize: string
  comment: string
  dataSourceId: string
  databaseName: string
  objects: BackupObjectSelection
}

interface BackupObjectSelection {
  tables: string[]
  views: string[]
  routines: string[]
  triggers: string[]
  events: string[]
}

// 获取文件大小
const getFileSize = (filePath: string): string => {
  try {
    const stats = fs.statSync(filePath)
    const bytes = stats.size
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  } catch {
    return '0 B'
  }
}

// 从 SQL 文件头部解析元数据
const parseBackupMeta = (filePath: string): BackupMeta | null => {
  try {
    if (!fs.existsSync(filePath)) return null
    const content = fs.readFileSync(filePath, 'utf-8')
    const lines = content.split('\n')

    // 检查是否为 Sooboo 备份文件
    if (!lines[0]?.startsWith('-- Sooboo MySQL Backup')) return null

    let databaseName = ''
    let createdAt = ''
    let comment = ''
    let objectsJson = ''

    for (const line of lines) {
      if (line.startsWith('-- Database: ')) {
        databaseName = line.substring('-- Database: '.length)
      } else if (line.startsWith('-- Date: ')) {
        createdAt = line.substring('-- Date: '.length)
      } else if (line.startsWith('-- Comment: ')) {
        comment = line.substring('-- Comment: '.length)
      } else if (line.startsWith('-- Objects: ')) {
        objectsJson = line.substring('-- Objects: '.length)
      } else if (!line.startsWith('--')) {
        break // 头部结束
      }
    }

    const fileName = path.basename(filePath)
    const name = fileName.replace(/\.sql$/i, '')
    const stats = fs.statSync(filePath)

    let objects: BackupObjectSelection = { tables: [], views: [], routines: [], triggers: [], events: [] }
    if (objectsJson) {
      try {
        const parsed = JSON.parse(objectsJson)
        // 兼容旧格式（functions 字段）
        if (parsed.functions && !parsed.routines) {
          parsed.routines = parsed.functions
          delete parsed.functions
        }
        if (parsed.procedures) {
          parsed.routines = [...(parsed.routines || []), ...parsed.procedures]
          delete parsed.procedures
        }
        objects = { tables: [], views: [], routines: [], triggers: [], events: [], ...parsed }
      } catch { /* ignore */ }
    }

    return {
      id: filePath,
      name,
      fileName,
      createdAt: createdAt || stats.birthtime.toISOString(),
      modifiedAt: stats.mtime.toISOString(),
      fileSize: getFileSize(filePath),
      comment,
      dataSourceId: '',
      databaseName,
      objects,
    }
  } catch {
    return null
  }
}

// 扫描目录获取指定数据源的备份列表
const scanBackupFiles = (dataSourceId: string, databaseName: string): BackupMeta[] => {
  const backupDir = path.join(BACKUP_DIR, dataSourceId, databaseName)
  if (!fs.existsSync(backupDir)) return []

  const results: BackupMeta[] = []
  const files = fs.readdirSync(backupDir)

  for (const file of files) {
    if (!file.endsWith('.sql')) continue
    const filePath = path.join(backupDir, file)
    const meta = parseBackupMeta(filePath)
    if (meta) {
      meta.dataSourceId = dataSourceId
      meta.databaseName = databaseName
      results.push(meta)
    }
  }

  return results
}

export const registerBackupIpcHandlers = (): void => {

  // backup:create / backup:extractSql 的 abort 标志 + mysqldump 子进程引用
  let backupCreateAborted = false
  let backupCreateChild: ReturnType<typeof import('node:child_process').spawn> | null = null
  ipcMain.on('backup:abortCreate', () => {
    backupCreateAborted = true
    if (backupCreateChild) {
      try { backupCreateChild.kill() } catch {}
    }
  })
  let extractSqlAborted = false
  ipcMain.on('backup:abortExtract', () => {
    extractSqlAborted = true
  })

  // 获取备份列表
  ipcMain.handle('backup:list', async (_, dataSourceId: string, databaseName: string) => {
    return scanBackupFiles(dataSourceId, databaseName)
  })

  // 创建备份（使用 mysqldump）
  ipcMain.handle('backup:create', async (_, params: {
    dataSourceId: string
    databaseName: string
    fileName: string
    comment: string
    objects: BackupObjectSelection
    disableForeignKeyChecks: boolean
    extendedInsert: boolean
    compress: boolean
    setGtidPurged: 'OFF' | 'AUTO' | 'ON'
  }) => {
    const { dataSourceId, databaseName, fileName, comment, objects,
      disableForeignKeyChecks, extendedInsert, compress, setGtidPurged } = params

    const mysqldumpPath = findMysqldump()
    if (!mysqldumpPath) {
      throw new Error(getMissingBinMessage('mysqldump'))
    }

    // 重置 abort 标志（每次新任务进入时清掉残留）
    backupCreateAborted = false
    backupCreateChild = null

    const backupFileName = fileName.endsWith('.sql') ? fileName : `${fileName}.sql`
    const backupFilePath = path.join(BACKUP_DIR, dataSourceId, databaseName, backupFileName)
    const backupFileDir = path.dirname(backupFilePath)

    if (!fs.existsSync(backupFileDir)) {
      fs.mkdirSync(backupFileDir, { recursive: true })
    }

    // 临时文件：mysqldump 输出
    const tempOutputPath = backupFilePath + '.tmp'

    const cleanup = () => {
      try { if (fs.existsSync(tempOutputPath)) fs.unlinkSync(tempOutputPath) } catch {}
      try { if (fs.existsSync(backupFilePath)) fs.unlinkSync(backupFilePath) } catch {}
    }

    try {
      // 构建 mysqldump 参数
      const args: string[] = [
        '--single-transaction',
        '--quick',
      ]

      // GTID 选项
      if (setGtidPurged === 'OFF') {
        args.push('--set-gtid-purged=OFF')
      } else if (setGtidPurged === 'ON') {
        args.push('--set-gtid-purged=ON')
      }
      // AUTO 是默认值，不需要显式指定

      // 关闭外键检查
      if (disableForeignKeyChecks) {
        args.push('--disable-keys')
      }

      // INSERT 语句模式
      if (extendedInsert) {
        args.push('--extended-insert')
      } else {
        args.push('--skip-extended-insert')
      }

      // 传输压缩
      if (compress) {
        args.push('--compress')
      }

      // 获取连接信息
      const connInfo = await getConnInfo(dataSourceId)
      args.push('-h', connInfo.host, '-P', String(connInfo.port), '-u', connInfo.user)
      // 启用了 SSL 的连接,把对应 --ssl-* 参数透传给 mysqldump,保持加密链一致
      args.push(...buildSslArgs(connInfo.ssl))

      // 触发器：默认包含，不包含则 --skip-triggers
      if (!objects.triggers || objects.triggers.length === 0) {
        args.push('--skip-triggers')
      }

      // 函数/存储过程：--routines
      if (objects.routines && objects.routines.length > 0) {
        args.push('--routines')
      }

      // 事件：--events
      if (objects.events && objects.events.length > 0) {
        args.push('--events')
      }

      // 判断是否需要排除视图
      const excludeViews = !objects.views || objects.views.length === 0

      // 使用 --databases 模式（库级别，支持 routines/events/triggers）
      args.push('--databases', databaseName)

      // 排除不需要的表和视图
      if (objects.tables && objects.tables.length > 0) {
        // 用户选了部分表：需要用 --ignore-table 排除未选的表和不需要的视图
        const allTables = (await execute(dataSourceId,
          `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${databaseName.replace(/'/g, "''")}' AND TABLE_TYPE = 'BASE TABLE'`
        )).rows.map((r: any) => r.TABLE_NAME)

        const selectedSet = new Set(objects.tables)
        for (const t of allTables) {
          if (!selectedSet.has(t)) {
            args.push(`--ignore-table=${databaseName}.${t}`)
          }
        }
      }

      // 排除视图
      if (excludeViews) {
        const viewList = await queryViews(connInfo.host, connInfo.port, connInfo.user, connInfo.password, databaseName, undefined, connInfo.ssl)
        for (const viewName of viewList) {
          args.push(`--ignore-table=${databaseName}.${viewName}`)
        }
      }

      // 执行 mysqldump
      const { code, stderr } = await runMysqldump(
        mysqldumpPath, args, connInfo.password, tempOutputPath,
        (proc) => { backupCreateChild = proc }
      )
      backupCreateChild = null

      if (backupCreateAborted) {
        cleanup()
        throw new Error('用户已停止备份')
      }

      if (code !== 0) {
        throw new Error(`mysqldump 失败: ${stderr.trim()}`)
      }

      // 写入自定义头部 + mysqldump 输出
      const now = new Date().toISOString()
      const header = [
        '-- Sooboo MySQL Backup',
        `-- Database: ${databaseName}`,
        `-- Date: ${now}`,
        `-- Comment: ${comment || ''}`,
        `-- Objects: ${JSON.stringify(objects)}`,
        '',
        '',
      ].join('\n')

      const dumpContent = fs.readFileSync(tempOutputPath, 'utf-8')
      fs.writeFileSync(backupFilePath, header + dumpContent, 'utf-8')

      // 清理临时文件
      try { fs.unlinkSync(tempOutputPath) } catch {}

      // 返回元数据
      const meta = parseBackupMeta(backupFilePath)
      if (meta) {
        meta.dataSourceId = dataSourceId
        meta.databaseName = databaseName
      }

      return meta
    } catch (error: any) {
      // 清理临时文件 + 半成品备份
      cleanup()
      console.error('创建备份失败:', error)
      throw error
    }
  })

  // 还原备份（使用 mysql 客户端）
  ipcMain.handle('backup:restore', async (_, params: {
    dataSourceId: string
    databaseName: string
    backupId: string
    objects: BackupObjectSelection
  }) => {
    const { dataSourceId, databaseName, backupId } = params

    const mysqlPath = findMysqlClient()
    if (!mysqlPath) {
      throw new Error(getMissingBinMessage('mysql'))
    }

    try {
      if (!fs.existsSync(backupId)) throw new Error('备份文件不存在')

      // 确保目标数据库存在
      const connInfo = await getConnInfo(dataSourceId)
      const sendLog = (_entry: LogEntry) => {} // 还原时不需要发送日志到前端
      await createDatabaseIfNeeded(mysqlPath, connInfo.host, connInfo.port, connInfo.user, connInfo.password, databaseName, sendLog, connInfo.ssl)

      // 如果用户选择了特定对象，提取相关 SQL 块到临时文件再还原
      const { objects } = params
      const hasAllObjects = (objects.tables.length > 0 || objects.views.length > 0 || objects.routines.length > 0 || objects.triggers.length > 0 || objects.events.length > 0)
        && (await isFullSelection(dataSourceId, databaseName, objects))

      let filePathToRestore = backupId

      if (!hasAllObjects) {
        // 部分还原：提取相关 SQL 块到临时文件
        const extractedPath = await extractObjectsToTempFile(backupId, objects)
        if (extractedPath) {
          filePathToRestore = extractedPath
        }
      }

      const args = [
        '-h', connInfo.host,
        '-P', String(connInfo.port),
        '-u', connInfo.user,
        ...buildSslArgs(connInfo.ssl),
        databaseName,
      ]

      const { code, stderr } = await runMysqlClient(
        mysqlPath, args, connInfo.password, filePathToRestore, databaseName
      )

      // 清理临时文件
      if (filePathToRestore !== backupId) {
        try { fs.unlinkSync(filePathToRestore) } catch {}
      }

      if (code === 0) {
        return { success: true, errors: [] }
      } else {
        return { success: false, errors: [{ sql: '', error: stderr.trim() }] }
      }
    } catch (error: any) {
      console.error('还原备份失败:', error)
      throw error
    }
  })

  // 删除备份
  ipcMain.handle('backup:delete', async (_, backupId: string) => {
    try {
      if (!fs.existsSync(backupId)) throw new Error('备份文件不存在')
      fs.unlinkSync(backupId)
      return true
    } catch (error: any) {
      console.error('删除备份失败:', error)
      throw error
    }
  })

  // 提取SQL
  ipcMain.handle('backup:extractSql', async (_, params: {
    dataSourceId: string
    databaseName: string
    backupId: string
    objects: BackupObjectSelection
    outputFilePath: string
  }) => {
    const { backupId, objects, outputFilePath } = params

    // 进入新任务：清掉上一次残留
    extractSqlAborted = false

    const cleanupOutput = () => {
      try { if (fs.existsSync(outputFilePath)) fs.unlinkSync(outputFilePath) } catch {}
    }

    try {
      if (!fs.existsSync(backupId)) throw new Error('备份文件不存在')

      // 收集所有选中的对象名
      const allObjectNames = [
        ...objects.tables,
        ...objects.views,
        ...objects.routines,
        ...objects.triggers,
        ...objects.events,
      ]

      // 流式按行读 → 过滤 → 按行写。每 500 行检查一次 abort 标志，并让出事件循环
      const blockStartRegex = /-- (?:Table structure|Dumping data|View structure|Temporary view structure|Trigger|Function|Procedure|Event) (?:for|on) `([^`]+)`/i
      const filterAll = allObjectNames.length === 0  // 没选对象 → 输出全部内容（去掉头部）

      const writeStream = fs.createWriteStream(outputFilePath, { encoding: 'utf-8' })
      const writeWithBackpressure = (chunk: string): Promise<void> => new Promise((resolve, reject) => {
        if (writeStream.write(chunk)) resolve()
        else {
          writeStream.once('drain', resolve)
          writeStream.once('error', reject)
        }
      })

      const rl = readline.createInterface({ input: fs.createReadStream(backupId, { encoding: 'utf-8' }), crlfDelay: Infinity })

      let inRelevantBlock = false
      let headerEnded = false
      let lineCount = 0
      try {
        for await (const line of rl) {
          if (extractSqlAborted) {
            rl.close()
            break
          }
          if (filterAll) {
            // 跳过开头的 `--` / 空行 头部
            if (!headerEnded) {
              if (line.startsWith('--') || line.trim() === '') continue
              headerEnded = true
            }
            await writeWithBackpressure(line + '\n')
          } else {
            const match = line.match(blockStartRegex)
            if (match) {
              const objName = match[1]
              inRelevantBlock = allObjectNames.includes(objName)
            }
            if (inRelevantBlock) {
              await writeWithBackpressure(line + '\n')
            }
          }
          lineCount++
          if (lineCount % 500 === 0) {
            await new Promise<void>(resolve => setImmediate(resolve))
          }
        }
      } finally {
        await new Promise<void>(resolve => writeStream.end(() => resolve()))
      }

      if (extractSqlAborted) {
        cleanupOutput()
        throw new Error('用户已停止提取')
      }
      return true
    } catch (error: any) {
      // 异常时清理半成品输出文件
      cleanupOutput()
      console.error('提取SQL失败:', error)
      throw error
    }
  })

  // 获取数据库对象列表
  ipcMain.handle('backup:getObjects', async (_, dataSourceId: string, databaseName: string) => {
    try {
      const tables = (await execute(dataSourceId,
        `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${databaseName.replace(/'/g, "''")}' AND TABLE_TYPE = 'BASE TABLE'`
      )).rows.map((r: any) => r.TABLE_NAME)

      const views = (await execute(dataSourceId,
        `SELECT TABLE_NAME FROM information_schema.VIEWS WHERE TABLE_SCHEMA = '${databaseName.replace(/'/g, "''")}'`
      )).rows.map((r: any) => r.TABLE_NAME)

      const routines = (await execute(dataSourceId,
        `SELECT ROUTINE_NAME FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = '${databaseName.replace(/'/g, "''")}'`
      )).rows.map((r: any) => r.ROUTINE_NAME)

      const triggers = (await execute(dataSourceId,
        `SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = '${databaseName.replace(/'/g, "''")}'`
      )).rows.map((r: any) => r.TRIGGER_NAME)

      const events = (await execute(dataSourceId,
        `SELECT EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA = '${databaseName.replace(/'/g, "''")}'`
      )).rows.map((r: any) => r.EVENT_NAME)

      return { tables, views, routines, triggers, events }
    } catch (error: any) {
      console.error('获取数据库对象失败:', error)
      throw error
    }
  })

  // 选择保存文件路径：原生保存对话框由 Rust 壳处理（backend/../src-tauri 的 channel 拦截）

  // 在系统目录中打开备份文件所在目录
  ipcMain.handle('backup:openInDirectory', async (_, backupId: string) => {
    try {
      if (!fs.existsSync(backupId)) throw new Error('备份文件不存在')

      const dirPath = path.dirname(backupId)
      if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true })
      }

      await openPath(dirPath)
      return true
    } catch (error: any) {
      console.error('打开目录失败:', error)
      throw error
    }
  })
}

// 从 dataSourceId 获取连接信息
async function getConnInfo(dataSourceId: string): Promise<{ host: string; port: number; user: string; password: string; ssl?: DbSslConfig }> {
  // 从 mysqlHandle 的连接池配置中获取(完整 DbConfig,含 ssl)
  const { getPoolConfig } = await import('./mysqlHandle')
  const config = getPoolConfig(dataSourceId)
  return {
    host: config?.host || '127.0.0.1',
    port: config?.port || 3306,
    user: config?.user || 'root',
    password: config?.password || '',
    ssl: config?.ssl,
  }
}

// 判断是否选择了全部对象
async function isFullSelection(dataSourceId: string, databaseName: string, objects: BackupObjectSelection): Promise<boolean> {
  const allObjects = (await execute(dataSourceId,
    `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${databaseName.replace(/'/g, "''")}' AND TABLE_TYPE = 'BASE TABLE'`
  )).rows.map((r: any) => r.TABLE_NAME)

  const allViews = (await execute(dataSourceId,
    `SELECT TABLE_NAME FROM information_schema.VIEWS WHERE TABLE_SCHEMA = '${databaseName.replace(/'/g, "''")}'`
  )).rows.map((r: any) => r.TABLE_NAME)

  const allRoutines = (await execute(dataSourceId,
    `SELECT ROUTINE_NAME FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = '${databaseName.replace(/'/g, "''")}'`
  )).rows.map((r: any) => r.ROUTINE_NAME)

  const allTriggers = (await execute(dataSourceId,
    `SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = '${databaseName.replace(/'/g, "''")}'`
  )).rows.map((r: any) => r.TRIGGER_NAME)

  const allEvents = (await execute(dataSourceId,
    `SELECT EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA = '${databaseName.replace(/'/g, "''")}'`
  )).rows.map((r: any) => r.EVENT_NAME)

  return (
    arraysEqual(objects.tables.sort(), allObjects.sort()) &&
    arraysEqual(objects.views.sort(), allViews.sort()) &&
    arraysEqual(objects.routines.sort(), allRoutines.sort()) &&
    arraysEqual(objects.triggers.sort(), allTriggers.sort()) &&
    arraysEqual(objects.events.sort(), allEvents.sort())
  )
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  return a.every((v, i) => v === b[i])
}

// 移除备份文件的自定义头部
function removeHeader(sqlContent: string): string {
  const lines = sqlContent.split('\n')
  let headerEnd = 0
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('--') || lines[i].trim() === '') {
      headerEnd = i + 1
    } else {
      break
    }
  }
  return lines.slice(headerEnd).join('\n')
}

// 按对象名过滤 SQL 块
function filterSqlByObjects(sqlContent: string, objectNames: string[]): string {
  const lines = sqlContent.split('\n')
  const filteredLines: string[] = []
  let inRelevantBlock = false

  // mysqldump 输出的块标记格式：
  // -- Table structure for `tablename`
  // -- Dumping data for table `tablename`
  // -- View structure for `viewname`  (不太常见，mysqldump 通常不单独标记视图)
  // -- Temporary view structure for `viewname`
  // -- Dumping routines for `dbname`
  // -- Trigger for table `tablename`
  const blockStartRegex = /-- (?:Table structure|Dumping data|View structure|Temporary view structure|Trigger|Function|Procedure|Event) (?:for|on) `([^`]+)`/i

  for (const line of lines) {
    const match = line.match(blockStartRegex)
    if (match) {
      const objName = match[1]
      inRelevantBlock = objectNames.includes(objName)
    }

    // 空行可能表示块结束，但 mysqldump 的块之间可能有多个空行
    // 我们只在遇到新的块标记时切换状态

    if (inRelevantBlock) {
      filteredLines.push(line)
    }
  }

  return filteredLines.join('\n')
}

// 提取指定对象的 SQL 到临时文件
async function extractObjectsToTempFile(backupId: string, objects: BackupObjectSelection): Promise<string | null> {
  try {
    const sqlContent = fs.readFileSync(backupId, 'utf-8')
    const allObjectNames = [
      ...objects.tables,
      ...objects.views,
      ...objects.routines,
      ...objects.triggers,
      ...objects.events,
    ]

    if (allObjectNames.length === 0) return null

    const filtered = filterSqlByObjects(sqlContent, allObjectNames)
    if (!filtered.trim()) return null

    // 写入临时文件
    const tempPath = backupId + '.partial.tmp'
    fs.writeFileSync(tempPath, filtered, 'utf-8')
    return tempPath
  } catch {
    return null
  }
}
