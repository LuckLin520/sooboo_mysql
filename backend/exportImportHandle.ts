import { ipcMain, IpcMainInvokeEvent } from './ipcCompat'
import fs from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { openPath } from './openPath'
import {
  findMysqldump,
  findMysqlClient,
  getMissingBinMessage,
  runMysqldump,
  runMysqlClient,
  createDatabaseIfNeeded,
  queryViews,
  buildSslArgs,
  formatTime,
  LogEntry,
} from './mysqlBinUtils'
import { DbSslConfig } from '@/types/db'

interface ExportOptions {
  host: string
  port: number
  user: string
  password: string
  ssl?: DbSslConfig
  databases: string[]
  tables: Record<string, string[]>
  outputDir: string
  noData: boolean
  includeViews: boolean
  includeTriggers: boolean
  includeRoutines: boolean
  includeEvents: boolean
  exportScope: 'database' | 'table'
  disableForeignKeyChecks: boolean
  extendedInsert: boolean
  compress: boolean
  setGtidPurged: 'OFF' | 'AUTO' | 'ON'
}

/**
 * CSV 字段转义（RFC4180）：null/undefined → 空串；含 , " \r \n 时双引号包裹，内部 " 转为 ""
 */
function csvEscape(v: any): string {
  if (v === null || v === undefined) return ''
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

/**
 * SQL 值转义：null → NULL；number/boolean 直出；Date → 'YYYY-MM-DD HH:mm:ss'；
 * Buffer → 0xHEX；其他作为字符串，转义反斜杠/单引号/换行/NUL。
 */
function sqlEscapeValue(v: any): string {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL'
  if (typeof v === 'boolean') return v ? '1' : '0'
  if (v instanceof Date) {
    const pad = (n: number) => String(n).padStart(2, '0')
    const s = `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())} ${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}`
    return `'${s}'`
  }
  if (Buffer.isBuffer(v)) {
    return `0x${v.toString('hex')}`
  }
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\x00/g, '\\0')}'`
}

/**
 * XLSX 单元格值规整：全部按字符串写入，保证与界面结果表显示一致；
 * null/undefined 写空串，Buffer 转 0xHEX，对象 JSON.stringify。
 */
function normalizeXlsxValue(v: any): any {
  if (v === null || v === undefined) return ''
  if (Buffer.isBuffer(v)) return `0x${v.toString('hex')}`
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

interface ExportQueryResultOptions {
  format: 'sql' | 'csv' | 'xlsx'
  outputDir: string
  fileName: string
  fields: string[]
  rows: any[]
  batchSize: number
  // SQL 模式下需要
  dbName?: string
  tableName?: string
}

interface ImportOptions {
  dataSourceId: string
  host: string
  port: number
  user: string
  password: string
  ssl?: DbSslConfig
  filePaths: string[]
  database: string
  dbFromFilename: boolean
}

export const registerExportImportHandlers = (): void => {
  ipcMain.handle('exportImport:openDirectory', async (_event, dirPath: string) => {
    try {
      await openPath(dirPath)
    } catch {}
  })

  // exportImport:selectDirectory / exportImport:selectFiles 为原生对话框，
  // 由 Rust 壳（src-tauri）拦截处理，侧车不再注册。

  // 导出 SQL 任务的 abort 标志 + 当前 mysqldump 子进程引用
  let exportSqlAborted = false
  let exportSqlChild: ReturnType<typeof import('node:child_process').spawn> | null = null
  ipcMain.on('exportImport:abortExportSql', () => {
    exportSqlAborted = true
    if (exportSqlChild) {
      try { exportSqlChild.kill() } catch {}
    }
  })

  ipcMain.handle('exportImport:exportSql', async (event: IpcMainInvokeEvent, options: ExportOptions) => {
    const sender = event.sender
    const sendLog = (entry: LogEntry) => {
      try { sender.send('export:log', entry) } catch {}
    }
    // 进入新任务：清掉上一次残留状态
    exportSqlAborted = false
    exportSqlChild = null

    try {
      const mysqldumpPath = findMysqldump()
      if (!mysqldumpPath) {
        throw new Error(getMissingBinMessage('mysqldump'))
      }

      if (!fs.existsSync(options.outputDir)) {
        fs.mkdirSync(options.outputDir, { recursive: true })
      }

      sendLog({ time: formatTime(), level: 'info', message: `开始导出到: ${options.outputDir}` })

      let totalSuccess = 0
      let totalFail = 0

      if (options.exportScope === 'table') {
        outer: for (const dbName of options.databases) {
          const tables = options.tables[dbName] || []
          const dbDir = path.join(options.outputDir, dbName)
          if (!fs.existsSync(dbDir)) {
            fs.mkdirSync(dbDir, { recursive: true })
          }

          for (const tableName of tables) {
            if (exportSqlAborted) break outer
            const args: string[] = [
              '--single-transaction',
              '--quick',
              '-h', options.host,
              '-P', String(options.port),
              '-u', options.user,
              ...buildSslArgs(options.ssl),
            ]

            if (options.noData) {
              args.push('--no-data')
            }

            if (!options.includeTriggers) {
              args.push('--skip-triggers')
            }

            // GTID 选项
            if (options.setGtidPurged === 'OFF') {
              args.push('--set-gtid-purged=OFF')
            } else if (options.setGtidPurged === 'ON') {
              args.push('--set-gtid-purged=ON')
            }

            // 关闭外键检查
            if (options.disableForeignKeyChecks) {
              args.push('--disable-keys')
            }

            // INSERT 语句模式
            if (options.extendedInsert) {
              args.push('--extended-insert')
            } else {
              args.push('--skip-extended-insert')
            }

            // 传输压缩
            if (options.compress) {
              args.push('--compress')
            }

            args.push(dbName, tableName)

            const outputPath = path.join(dbDir, `${tableName}.sql`)
            sendLog({ time: formatTime(), level: 'info', message: `导出 ${dbName}.${tableName}...` })

            const { code, stderr } = await runMysqldump(
              mysqldumpPath, args, options.password, outputPath,
              (proc) => { exportSqlChild = proc }
            )
            exportSqlChild = null

            if (exportSqlAborted) {
              if (fs.existsSync(outputPath)) {
                try { fs.unlinkSync(outputPath) } catch {}
              }
              break outer
            }

            if (code === 0) {
              totalSuccess++
              sendLog({ time: formatTime(), level: 'success', message: `${dbName}.${tableName} -> ${dbName}/${tableName}.sql` })
            } else {
              totalFail++
              if (fs.existsSync(outputPath)) {
                try { fs.unlinkSync(outputPath) } catch {}
              }
              sendLog({ time: formatTime(), level: 'error', message: `${dbName}.${tableName} 导出失败: ${stderr.trim()}` })
            }
          }
        }
      } else {
        outer: for (const dbName of options.databases) {
          if (exportSqlAborted) break outer
          const args: string[] = [
            '--single-transaction',
            '--quick',
            '-h', options.host,
            '-P', String(options.port),
            '-u', options.user,
            ...buildSslArgs(options.ssl),
          ]

          if (options.noData) {
            args.push('--no-data')
          }

          if (!options.includeTriggers) {
            args.push('--skip-triggers')
          }

          if (options.includeRoutines) {
            args.push('--routines')
          }

          if (options.includeEvents) {
            args.push('--events')
          }

          // GTID 选项
          if (options.setGtidPurged === 'OFF') {
            args.push('--set-gtid-purged=OFF')
          } else if (options.setGtidPurged === 'ON') {
            args.push('--set-gtid-purged=ON')
          }

          // 关闭外键检查
          if (options.disableForeignKeyChecks) {
            args.push('--disable-keys')
          }

          // INSERT 语句模式
          if (options.extendedInsert) {
            args.push('--extended-insert')
          } else {
            args.push('--skip-extended-insert')
          }

          // 传输压缩
          if (options.compress) {
            args.push('--compress')
          }

          args.push('--databases', dbName)

          if (!options.includeViews) {
            const viewRows = await queryViews(options.host, options.port, options.user, options.password, dbName, sendLog, options.ssl)
            for (const viewName of viewRows) {
              args.push(`--ignore-table=${dbName}.${viewName}`)
            }
          }

          const outputPath = path.join(options.outputDir, `${dbName}.sql`)
          sendLog({ time: formatTime(), level: 'info', message: `导出数据库 ${dbName}...` })

          const { code, stderr } = await runMysqldump(
            mysqldumpPath, args, options.password, outputPath,
            (proc) => { exportSqlChild = proc }
          )
          exportSqlChild = null

          if (exportSqlAborted) {
            if (fs.existsSync(outputPath)) {
              try { fs.unlinkSync(outputPath) } catch {}
            }
            break outer
          }

          if (code === 0) {
            totalSuccess++
            sendLog({ time: formatTime(), level: 'success', message: `${dbName} -> ${dbName}.sql` })
          } else {
            totalFail++
            if (fs.existsSync(outputPath)) {
              try { fs.unlinkSync(outputPath) } catch {}
            }
            sendLog({ time: formatTime(), level: 'error', message: `${dbName} 导出失败: ${stderr.trim()}` })
          }
        }
      }

      if (exportSqlAborted) {
        sendLog({ time: formatTime(), level: 'error', message: `用户已停止导出！成功: ${totalSuccess}, 失败: ${totalFail}` })
        return { success: false, aborted: true, totalSuccess, totalFail }
      }
      sendLog({ time: formatTime(), level: totalFail === 0 ? 'success' : 'error', message: `导出完成! 成功: ${totalSuccess}, 失败: ${totalFail}` })
      return { success: totalFail === 0, totalSuccess, totalFail }
    } catch (e: any) {
      sendLog({ time: formatTime(), level: 'error', message: `导出异常: ${e.message}` })
      return { success: false, message: e.message }
    }
  })

  // 导出任务级 abort 标志，由 'exportImport:abortQueryResult' 触发
  let queryResultAbort = false
  ipcMain.on('exportImport:abortQueryResult', () => { queryResultAbort = true })

  ipcMain.handle('exportImport:exportQueryResult', async (event: IpcMainInvokeEvent, options: ExportQueryResultOptions) => {
    const sender = event.sender
    const total = options.rows.length
    // 进入新任务：清掉上一次残留的 abort 标志
    queryResultAbort = false
    // 节流：每 batchSize 行（最少每 50 行）推一次进度，最后一次必发
    const progressStep = Math.max(50, Math.min(2000, Math.max(1, options.batchSize | 0)))
    const sendProgress = (processed: number, done = false) => {
      try {
        sender.send('exportImport:queryResultProgress', { processed, total, done })
      } catch {}
    }

    try {
      if (!fs.existsSync(options.outputDir)) {
        fs.mkdirSync(options.outputDir, { recursive: true })
      }

      const ext = options.format === 'sql' ? 'sql' : options.format === 'xlsx' ? 'xlsx' : 'csv'
      const safeName = options.fileName.replace(/[\\/:*?"<>|]/g, '_')
      const outputPath = path.join(options.outputDir, `${safeName}.${ext}`)
      const batchSize = Math.max(1, options.batchSize | 0)

      sendProgress(0)

      // XLSX 走 exceljs 自己的流式写入器，与 csv/sql 的 fs.createWriteStream 路径分开
      if (options.format === 'xlsx') {
        try {
          const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
            filename: outputPath,
            useStyles: false,
            useSharedStrings: false,
          })
          const sheetName = (options.tableName || 'Result').slice(0, 31).replace(/[\\/?*[\]:]/g, '_')
          const sheet = workbook.addWorksheet(sheetName)
          sheet.addRow(options.fields).commit()

          for (let i = 0; i < options.rows.length; i++) {
            if (queryResultAbort) throw new Error('用户已停止导出')
            const row = options.rows[i]
            const values = options.fields.map(f => normalizeXlsxValue(row[f]))
            sheet.addRow(values).commit()
            // 每 batchSize 行让出一次事件循环，避免长时间阻塞，并推一次进度
            if ((i + 1) % batchSize === 0) {
              await new Promise<void>(resolve => setImmediate(resolve))
            }
            if ((i + 1) % progressStep === 0) {
              sendProgress(i + 1)
            }
          }

          // 列宽按字段名估算（XLSX 的字符宽度单位约为 1 个字符 ~ 1）
          sheet.columns = options.fields.map(f => ({ key: f, width: Math.min(40, Math.max(10, f.length + 4)) }))
          sheet.commit()
          await workbook.commit()
          sendProgress(total, true)
          return { success: true, outputPath }
        } catch (e: any) {
          if (fs.existsSync(outputPath)) {
            try { fs.unlinkSync(outputPath) } catch {}
          }
          sendProgress(total, true)
          return { success: false, message: e.message }
        }
      }

      const stream = fs.createWriteStream(outputPath, { encoding: 'utf8' })

      // 通用：等待 backpressure 释放
      const writeWithBackpressure = (chunk: string): Promise<void> => {
        return new Promise((resolve, reject) => {
          if (stream.write(chunk)) {
            resolve()
          } else {
            stream.once('drain', resolve)
            stream.once('error', reject)
          }
        })
      }

      try {
        if (options.format === 'csv') {
          // UTF-8 BOM，方便 Excel 直接打开中文
          stream.write('﻿')
          // 表头
          await writeWithBackpressure(options.fields.map(csvEscape).join(',') + '\r\n')

          let buffer = ''
          let count = 0
          for (const row of options.rows) {
            if (queryResultAbort) throw new Error('用户已停止导出')
            buffer += options.fields.map(f => csvEscape(row[f])).join(',') + '\r\n'
            count++
            if (count % batchSize === 0) {
              await writeWithBackpressure(buffer)
              buffer = ''
            }
            if (count % progressStep === 0) {
              sendProgress(count)
            }
          }
          if (buffer) await writeWithBackpressure(buffer)
        } else {
          // SQL 模式
          if (!options.tableName) {
            throw new Error('SQL 格式导出需要识别到原表名')
          }
          const dbPart = options.dbName ? `\`${options.dbName}\`.` : ''
          const tableRef = `${dbPart}\`${options.tableName}\``
          const colList = options.fields.map(f => `\`${f}\``).join(', ')

          // 文件头
          stream.write(`-- 查询结果导出\n`)
          stream.write(`-- 表: ${tableRef}\n`)
          stream.write(`-- 行数: ${options.rows.length}\n\n`)

          // 按 batchSize 合并 INSERT
          for (let i = 0; i < options.rows.length; i += batchSize) {
            if (queryResultAbort) throw new Error('用户已停止导出')
            const slice = options.rows.slice(i, i + batchSize)
            const valuesList = slice.map(row => {
              const vals = options.fields.map(f => sqlEscapeValue(row[f])).join(', ')
              return `(${vals})`
            }).join(',\n  ')
            await writeWithBackpressure(`INSERT INTO ${tableRef} (${colList}) VALUES\n  ${valuesList};\n`)
            sendProgress(Math.min(i + batchSize, total))
          }
        }

        await new Promise<void>((resolve, reject) => {
          stream.end((err?: Error | null) => err ? reject(err) : resolve())
        })

        sendProgress(total, true)
        return { success: true, outputPath }
      } catch (e: any) {
        try { stream.destroy() } catch {}
        if (fs.existsSync(outputPath)) {
          try { fs.unlinkSync(outputPath) } catch {}
        }
        sendProgress(total, true)
        return { success: false, message: e.message }
      }
    } catch (e: any) {
      sendProgress(total, true)
      return { success: false, message: e.message }
    }
  })

  ipcMain.handle('exportImport:importSql', async (event: IpcMainInvokeEvent, options: ImportOptions) => {
    const sender = event.sender
    const sendLog = (entry: LogEntry) => {
      try { sender.send('import:log', entry) } catch {}
    }

    try {
      const mysqlPath = findMysqlClient()
      if (!mysqlPath) {
        throw new Error(getMissingBinMessage('mysql'))
      }

      let successCount = 0
      let failCount = 0

      for (const filePath of options.filePaths) {
        const fileName = path.basename(filePath)
        try {
          sendLog({ time: formatTime(), level: 'info', message: `导入文件: ${fileName}...` })

          const args: string[] = [
            '-h', options.host,
            '-P', String(options.port),
            '-u', options.user,
            ...buildSslArgs(options.ssl),
          ]

          let targetDb: string | undefined

          if (options.dbFromFilename) {
            const dbName = path.basename(fileName, path.extname(fileName))
            if (dbName) {
              targetDb = dbName
              await createDatabaseIfNeeded(mysqlPath, options.host, options.port, options.user, options.password, dbName, sendLog, options.ssl)
              args.push(dbName)
              sendLog({ time: formatTime(), level: 'info', message: `目标数据库: ${dbName}` })
            }
          } else if (options.database) {
            targetDb = options.database
            await createDatabaseIfNeeded(mysqlPath, options.host, options.port, options.user, options.password, options.database, sendLog, options.ssl)
            args.push(options.database)
            sendLog({ time: formatTime(), level: 'info', message: `目标数据库: ${options.database}` })
          }

          const { code, stderr } = await runMysqlClient(
            mysqlPath, args, options.password, filePath, targetDb
          )

          if (code === 0) {
            successCount++
            sendLog({ time: formatTime(), level: 'success', message: `${fileName} 导入成功` })
          } else {
            failCount++
            sendLog({ time: formatTime(), level: 'error', message: `${fileName} 导入失败: ${stderr.trim()}` })
          }
        } catch (e: any) {
          failCount++
          sendLog({ time: formatTime(), level: 'error', message: `${fileName} 导入失败: ${e.message}` })
        }
      }

      sendLog({ time: formatTime(), level: failCount === 0 ? 'success' : 'error', message: `导入完成! 成功: ${successCount}, 失败: ${failCount}` })
      return { success: failCount === 0, totalSuccess: successCount, totalFail: failCount }
    } catch (e: any) {
      sendLog({ time: formatTime(), level: 'error', message: `导入异常: ${e.message}` })
      return { success: false, message: e.message }
    }
  })
}
