import React, { useState, useEffect, forwardRef, useImperativeHandle, useCallback, useRef } from 'react'
import { Button, Select, Modal, Input, Tabs, Descriptions, Tag } from 'antd'
import { PlayCircleOutlined, ClearOutlined, CodeOutlined, SaveOutlined, SelectOutlined, FileTextOutlined, HistoryOutlined, CheckCircleOutlined, CloseCircleOutlined } from '@ant-design/icons'
import { format } from 'sql-formatter'
import dbService from '@/services/MysqlService'
import useCommonStore from '@/store/common'
import savedQueryService from '@/services/savedQueryService'
import SqlCodeEditor, { SqlCodeEditorRef } from './SqlCodeEditor'
import DraggableContainer from './DraggableContainer'
import messageService from '@/services/messageService'
import { metadataService } from '@/services/metadataService'
import { sqlLogService, SqlLogItem } from '@/utils/sqlLogService'
import { ColumnsType } from 'antd/es/table'
import { getDbAndTable, stripSqlComments } from '@/utils/util'
import { checkSavedQueryCapacity, isSavedQueryNameExists } from '@/utils/savedQueryCap'
import VirtualEditableTable from './VirtualEditableTable'
import { ColumnMeta } from '@/utils/cellEditUtils'
import ExportResultModal from './ExportResultModal'
import cloudSavedQueryService from '@/services/cloudSavedQueryService'
import SaveTargetModal, { SaveTarget } from './CloudSync/SaveTargetModal'
import settingsService from '@/services/settingsService'
import useUserStore from '@/store/user'
import { useAllConnections } from '@/hooks/useAllConnections'

/**
 * 智能拆分 SQL：
 * 1. 支持 DELIMITER 命令切换分隔符（如 DELIMITER //）
 * 2. 识别 BEGIN...END 块内的分号，不将其作为分隔符
 * 3. 正确处理 END IF / END WHILE / END LOOP / END REPEAT / END CASE
 * 4. 跳过引号（单引号、双引号、反引号）和注释内的分号
 */
function splitSql(sql: string): string[] {
  const statements: string[] = []
  let current = ''
  let i = 0
  const len = sql.length
  let delimiter = ';'

  const flush = () => {
    const trimmed = current.trim()
    // 仅含注释（如语句结尾分号后的 `# 备注`）的片段不是可执行语句，丢弃之，
    // 否则会被当作一条 SQL 送去预处理，MySQL 报 1295 (not supported in prepared statement protocol)
    if (trimmed && stripSqlComments(trimmed).trim()) statements.push(trimmed)
    current = ''
  }

  while (i < len) {
    // 检测 DELIMITER 命令（仅在语句边界处识别）
    if (current.trim() === '') {
      const rest = sql.slice(i)
      const delimMatch = rest.match(/^DELIMITER\s+([^\s\r\n]+)/i)
      if (delimMatch) {
        delimiter = delimMatch[1]
        // 跳过 DELIMITER 行
        while (i < len && sql[i] !== '\n' && sql[i] !== '\r') i++
        while (i < len && (sql[i] === '\n' || sql[i] === '\r')) i++
        continue
      }
    }

    const ch = sql[i]

    // 单行注释 --
    if (ch === '-' && i + 1 < len && sql[i + 1] === '-') {
      while (i < len && sql[i] !== '\n') {
        current += sql[i]
        i++
      }
      continue
    }

    // 单行注释 #
    if (ch === '#') {
      while (i < len && sql[i] !== '\n') {
        current += sql[i]
        i++
      }
      continue
    }

    // 多行注释 /* */
    if (ch === '/' && i + 1 < len && sql[i + 1] === '*') {
      current += '/*'
      i += 2
      while (i + 1 < len && !(sql[i] === '*' && sql[i + 1] === '/')) {
        current += sql[i]
        i++
      }
      if (i + 1 < len) {
        current += '*/'
        i += 2
      }
      continue
    }

    // 单引号字符串
    if (ch === "'") {
      current += ch
      i++
      while (i < len) {
        if (sql[i] === "'" && i + 1 < len && sql[i + 1] === "'") {
          current += "''"
          i += 2
        } else if (sql[i] === "'") {
          current += "'"
          i++
          break
        } else if (sql[i] === '\\') {
          current += sql[i]
          i++
          if (i < len) { current += sql[i]; i++ }
        } else {
          current += sql[i]
          i++
        }
      }
      continue
    }

    // 双引号字符串
    if (ch === '"') {
      current += ch
      i++
      while (i < len) {
        if (sql[i] === '"' && i + 1 < len && sql[i + 1] === '"') {
          current += '""'
          i += 2
        } else if (sql[i] === '"') {
          current += '"'
          i++
          break
        } else if (sql[i] === '\\') {
          current += sql[i]
          i++
          if (i < len) { current += sql[i]; i++ }
        } else {
          current += sql[i]
          i++
        }
      }
      continue
    }

    // 反引号标识符
    if (ch === '`') {
      current += ch
      i++
      while (i < len) {
        if (sql[i] === '`' && i + 1 < len && sql[i + 1] === '`') {
          current += '``'
          i += 2
        } else if (sql[i] === '`') {
          current += '`'
          i++
          break
        } else {
          current += sql[i]
          i++
        }
      }
      continue
    }

    // 检测当前分隔符
    if (sql.slice(i).startsWith(delimiter)) {
      if (delimiter === ';' && isInsideBeginEnd(current)) {
        // 在 BEGIN...END 块内，分号不作为分隔符
        current += ch
        i++
      } else {
        flush()
        i += delimiter.length
      }
      continue
    }

    current += ch
    i++
  }

  flush()
  return statements
}

/**
 * 判断 SQL 片段是否处于未闭合的 BEGIN...END 块中
 * 正确处理 END IF / END WHILE / END LOOP / END REPEAT / END CASE
 * 以及 CASE...END 表达式
 */
function isInsideBeginEnd(sql: string): boolean {
  const upper = sql.toUpperCase()
  if (!/\bBEGIN\b/.test(upper)) return false

  let beginDepth = 0
  let caseDepth = 0

  // 按顺序匹配关键字：
  // 组1: BEGIN
  // 组2+3: END IF / END WHILE / END LOOP / END REPEAT / END CASE
  // 组4: 独立的 END（不跟 IF/WHILE/LOOP/REPEAT/CASE）
  // 组5: CASE（不被 END 修饰的）
  const regex = /\b(BEGIN)\b|\b(END)\s+(IF|WHILE|LOOP|REPEAT|CASE)\b|\b(END)\b|\b(CASE)\b/gi
  let match: RegExpExecArray | null
  while ((match = regex.exec(sql)) !== null) {
    if (match[1]) {
      // BEGIN → 开启块
      beginDepth++
    } else if (match[2] && match[3]) {
      // END IF / END WHILE / END LOOP / END REPEAT → 不关闭 BEGIN 块
      // END CASE → 关闭 CASE 块
      if (match[3].toUpperCase() === 'CASE') {
        caseDepth--
      }
    } else if (match[4]) {
      // 独立的 END
      if (caseDepth > 0) {
        // 关闭 CASE 表达式
        caseDepth--
      } else {
        // 关闭 BEGIN 块
        beginDepth--
      }
    } else if (match[5]) {
      // CASE → 开启 CASE 块
      caseDepth++
    }
  }

  return beginDepth > 0
}

/**
 * 构造精确 COUNT 语句。COUNT 只关心行数、不关心列值，
 * 把最外层 SELECT 的选择列改写为常量 1 再包裹派生表：
 *   SELECT * FROM a JOIN b ... → SELECT COUNT(*) FROM (SELECT 1 FROM a JOIN b ...) AS _t
 * 同名列（如两表都有 id）不再进入派生表定义，规避 ER_DUP_FIELDNAME；
 * WHERE/GROUP BY/ORDER BY 等尾部原样保留，行数语义不变。
 * DISTINCT / UNION 会因塌缩为 1 改变行数，检测到顶层出现则不改写，返回 null 退回原始包裹。
 * 改写基于引号/括号感知的顶层扫描，子查询内的 FROM 不受干扰。
 */
function buildCountSql(rawSql: string): string | null {
  const sql = stripSqlComments(rawSql).trim()
  if (!/^SELECT\b/i.test(sql)) return null

  const len = sql.length
  let i = 6 // 跳过 SELECT
  let depth = 0
  let fromIdx = -1
  while (i < len) {
    const ch = sql[i]
    // 引号上下文整体跳过（字符串/标识符内可能出现 FROM、括号等）
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i++
      while (i < len) {
        if (sql[i] === '\\' && quote !== '`') {
          i++
        } else if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            // 重复引号是转义，仍留在引号内
            i++
          } else {
            i++
            break
          }
        }
        i++
      }
      continue
    }
    if (ch === '(') { depth++; i++; continue }
    if (ch === ')') { depth--; i++; continue }
    // 仅在顶层 token 中找首个 FROM；顶层 DISTINCT/UNION（含 UNION ALL，塌缩为 1 后行数语义不可靠）不改写
    if (depth === 0 && /[A-Za-z_]/.test(ch)) {
      const m = /^[A-Za-z0-9_$]+/.exec(sql.slice(i))!
      const word = m[0].toUpperCase()
      if (word === 'DISTINCT' || word === 'DISTINCTROW' || word === 'UNION') return null
      if (word === 'FROM' && fromIdx === -1) fromIdx = i
      i += m[0].length
      continue
    }
    i++
  }

  // 无顶层 FROM（如 SELECT 1, 2）：结果恒 1 行
  if (fromIdx === -1) return 'SELECT COUNT(*) as total FROM (SELECT 1) AS _t'
  return `SELECT COUNT(*) as total FROM (SELECT 1 ${sql.slice(fromIdx)}) AS _t`
}

interface SqlEditorRef {
  saveQuery: () => void
}

const { Option } = Select
const { TextArea } = Input

interface SqlEditorProps {
  onModified?: (isModified: boolean) => void;
  initialSql?: string;
  initialDataSource?: string;
  initialDatabase?: string;
  initialQueryId?: string;
  initialIsSavedQuery?: boolean;
  /** 打开已保存查询时的来源作用域，决定后续 update 走本地还是云端 */
  initialQueryScope?: 'local' | 'cloud';
}

const SqlEditor = forwardRef<SqlEditorRef, SqlEditorProps>(({ onModified, initialSql = '', initialDataSource = '', initialDatabase = '', initialQueryId = '', initialIsSavedQuery = false, initialQueryScope = 'local' }, ref) => {
  const { selectedDataSource, selectedDatabase } = useCommonStore()
  // 本地 + 云端连接：数据源下拉与 isShowAll/default database 过滤都要覆盖云端
  const connections = useAllConnections()
  const user = useUserStore(state => state.user)
  const isPro = useUserStore(state => state.isPro)
  const openUpgradeModal = useUserStore(state => state.openUpgradeModal)
  const [sql, setSql] = useState(initialSql)
  const [result, setResult] = useState<any[]>([])
  const [columns, setColumns] = useState<ColumnsType<any>>([])
  const [loading, setLoading] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [databases, setDatabases] = useState<string[]>([])
  const [currentDataSource, setCurrentDataSource] = useState(initialDataSource || selectedDataSource || '')
  const [currentDatabase, setCurrentDatabase] = useState(initialDatabase || selectedDatabase || '')
  const [loadingDatabases, setLoadingDatabases] = useState(false)
  const [saveModalVisible, setSaveModalVisible] = useState(false)
  const [queryName, setQueryName] = useState('')
  const [currentQueryId, setCurrentQueryId] = useState<string>(initialQueryId)
  const [isSavedQuery, setIsSavedQuery] = useState(initialIsSavedQuery)
  const [currentQueryScope, setCurrentQueryScope] = useState<'local' | 'cloud'>(initialQueryScope)
  // 新建查询保存目标选择（本地/云端）
  const [saveTargetOpen, setSaveTargetOpen] = useState(false)
  // 新查询保存流程：先定目标 → 查上限 → 弹名称；此处缓存已选目标供名称确认时使用
  const [pendingSaveTarget, setPendingSaveTarget] = useState<SaveTarget | null>(null)
  const [pagination, setPagination] = useState({
    current: 1,
    // 与表详情页共用同一持久化设置（tableDataPageSize），新开 Tab 复用上次选择
    pageSize: settingsService.get('tableDataPageSize') || 100,
  })
  // 末页确认后精确 COUNT 跳转时置位，分页栏降透明度并禁用
  const [countLoading, setCountLoading] = useState(false)

  const [detectedTableName, setDetectedTableName] = useState<string | null>(null)
  const [detectedDbName, setDetectedDbName] = useState<string | null>(null)
  const [primaryKeyColumns, setPrimaryKeyColumns] = useState<string[]>([])
  const [columnMetaMap, setColumnMetaMap] = useState<Record<string, ColumnMeta>>({})
  const [editableFields, setEditableFields] = useState<Set<string> | undefined>(undefined)
  const userChangedDataSource = useRef(false)
  const sqlCodeEditorRef = useRef<SqlCodeEditorRef>(null)

  const [activeTab, setActiveTab] = useState('result')
  const [logs, setLogs] = useState<SqlLogItem[]>([])
  const logCountBeforeExecute = useRef(0)
  const [executingButton, setExecutingButton] = useState<'execute' | 'executeSelected' | null>(null)
  const [lastExecuteType, setLastExecuteType] = useState<'execute' | 'executeSelected' | null>(null)
  const [lastExecuteDuration, setLastExecuteDuration] = useState<number | null>(null)
  const [executingMs, setExecutingMs] = useState(0)
  const executeTimerRef = useRef<number | null>(null)
  const executeStartRef = useRef(0)
  // 用户主动停止标记：handleStop 设为 true，handleExecute 在分批执行/finally 中据此短路并抑制错误提示
  const abortedRef = useRef(false)
  // 当前执行查询的 queryId，用于精确中断（stopExecute 按 queryId 定位连接，避免误杀同数据源其他并发查询）
  const currentQueryIdRef = useRef<string | null>(null)

  // 结果导出弹窗
  const [exportModalVisible, setExportModalVisible] = useState(false)
  // 记录最近一次"可分页"执行的 SQL 上下文，供导出全量时复用
  const lastQueryContextRef = useRef<{ cleanSql: string; isSelect: boolean; hasUserLimit: boolean } | null>(null)

  /** 格式化毫秒为秒（保留1位小数） */
  const fmtSec = (ms: number) => (ms / 1000).toFixed(1)

  useImperativeHandle(ref, () => ({
    saveQuery: handleSaveQuery
  }))

  useEffect(() => {
    if (initialDataSource) {
      setCurrentDataSource(initialDataSource)
    }
    if (initialDatabase) {
      setCurrentDatabase(initialDatabase)
    }
  }, [initialDataSource, initialDatabase])

  useEffect(() => {
    if (currentDataSource) {
      fetchDatabases(currentDataSource)
    }
  }, [currentDataSource])

  const fetchDatabases = async (dataSourceId: string) => {
    setLoadingDatabases(true)
    try {
      // 连接配置（本地/云端）与建池统一交给 ensureDataSource
      await dbService.ensureDataSource(dataSourceId)
      const dbList = await dbService.getAllDatabases(dataSourceId, connections)
      setDatabases(dbList)

      // 用户手动切换数据源时清空数据库，否则优先保留 initialDatabase/selectedDatabase
      if (userChangedDataSource.current) {
        const connectionInfo = connections.find((conn: any) => conn.id === dataSourceId)
        if (connectionInfo?.database && !connectionInfo.isShowAll && dbList.includes(connectionInfo.database)) {
          setCurrentDatabase(connectionInfo.database)
        } else if (dbList.length === 1) {
          setCurrentDatabase(dbList[0])
        } else {
          setCurrentDatabase('')
        }
      } else if (initialDatabase && dbList.includes(initialDatabase)) {
        setCurrentDatabase(initialDatabase)
      } else if (selectedDatabase && dbList.includes(selectedDatabase)) {
        setCurrentDatabase(selectedDatabase)
      } else {
        const connectionInfo = connections.find((conn: any) => conn.id === dataSourceId)
        if (connectionInfo?.database && !connectionInfo.isShowAll && dbList.includes(connectionInfo.database)) {
          setCurrentDatabase(connectionInfo.database)
        } else if (dbList.length === 1) {
          setCurrentDatabase(dbList[0])
        } else {
          setCurrentDatabase('')
        }
      }
    } catch (error) {
      console.error('获取数据库列表失败:', error)
      messageService.error('获取数据库列表失败')
    } finally {
      setLoadingDatabases(false)
    }
  }

  const handleExecute = async (
    newPagination?: {current: number, pageSize: number},
    selectedSql?: string,
  ) => {
    // 分页/刷新：复用上次执行的查询上下文，避免使用编辑器中已修改但未执行的 SQL
    const isReexecute = !selectedSql && !!newPagination
    const lastCtx = lastQueryContextRef.current
    if (isReexecute && !lastCtx) return
    const sqlToExecute = isReexecute ? (lastCtx?.cleanSql || '') : (selectedSql || sql)
    if (!sqlToExecute.trim()) {
      if (isReexecute) return
      messageService.warning('请输入 SQL 语句')
      return
    }
    if (!currentDataSource) {
      messageService.warning('请选择数据源')
      return
    }

    setLoading(true)
    const btnType = selectedSql ? 'executeSelected' : 'execute'
    setExecutingButton(btnType)
    setLastExecuteType(btnType)
    setLastExecuteDuration(null)
    abortedRef.current = false
    // 生成本次执行的 queryId，传给各 execute 调用，用于精确中断
    const queryId = crypto.randomUUID()
    currentQueryIdRef.current = queryId
    logCountBeforeExecute.current = sqlLogService.getLogs().length
    executeStartRef.current = Date.now()
    setExecutingMs(0)
    const tick = () => {
      setExecutingMs(Date.now() - executeStartRef.current)
      executeTimerRef.current = requestAnimationFrame(tick)
    }
    executeTimerRef.current = requestAnimationFrame(tick)
    let isResultQuery = false
    try {
      if (currentDatabase) {
        await dbService.execute(currentDataSource, `USE \`${currentDatabase}\``, undefined, false)
      }

      // 智能拆分多条 SQL：跳过 BEGIN...END 块和引号内的分号
      const statements = splitSql(sqlToExecute)

      if (statements.length === 0) {
        messageService.warning('请输入 SQL 语句')
        return
      }

      // 逐条执行非最后一条的 SQL（非 SELECT 语句）
      // 最后一条 SQL 根据类型决定如何展示结果
      for (let i = 0; i < statements.length - 1; i++) {
        if (abortedRef.current) return
        await dbService.execute(currentDataSource, statements[i], undefined, false, true, queryId)
        // DDL/DML 执行后刷新元数据（基于去注释后的内容判断，前导注释不应影响识别）
        const upper = stripSqlComments(statements[i]).trim().toUpperCase()
        if (upper.startsWith('CREATE') || upper.startsWith('ALTER') || upper.startsWith('DROP') ||
            upper.startsWith('INSERT') || upper.startsWith('UPDATE') || upper.startsWith('DELETE') ||
            upper.startsWith('RENAME') || upper.startsWith('TRUNCATE')) {
          metadataService.refresh(currentDataSource).catch(console.error)
        }
      }

      if (abortedRef.current) return

      // 处理最后一条 SQL
      const cleanSql = statements[statements.length - 1]
      // 类型判断基于去注释版本：前导注释会让 startsWith('SELECT') 等开头判断失效，注释内的 JOIN/FROM 等也会干扰正则
      const sqlForJudge = stripSqlComments(cleanSql)
      const upperSql = sqlForJudge.toUpperCase()
      const isSelect = upperSql.startsWith('SELECT')
      const isPagable = isSelect || upperSql.startsWith('SHOW') || upperSql.startsWith('EXPLAIN') || upperSql.startsWith('DESC')

      // Detect if user SQL already contains LIMIT
      const hasUserLimit = isSelect && /\bLIMIT\s+\d+/i.test(sqlForJudge)

      if (isPagable) {
        isResultQuery = true
        lastQueryContextRef.current = { cleanSql, isSelect, hasUserLimit }
        let current = newPagination ? newPagination.current : 1
        let pageSize = newPagination ? newPagination.pageSize : pagination.pageSize
        const offset = (current - 1) * pageSize

        // 是否需要查表列元数据：仅单表 SELECT *（非聚合、非 JOIN）支持编辑，且用于空结果建表头。
        // 聚合 / JOIN / 指定列 / SHOW 等不可编辑，不发 SHOW FULL COLUMNS。
        const obj = getDbAndTable(sqlForJudge)
        const isJoin = /\bJOIN\b/i.test(sqlForJudge)
        const isAgg = /(?:COUNT|SUM|AVG|MAX|MIN|GROUP_CONCAT)\s*\(/i.test(sqlForJudge)
        const isSelectAll = isSelect && /^SELECT\s+(?:\*|`?\w+`?\.\*)\s+FROM\b/i.test(sqlForJudge)
        const needColumns = !!(obj?.table) && !isJoin && !isAgg && isSelectAll

        // SELECT 与 SHOW FULL COLUMNS 并发（needColumns 时才发后者），整段只查一次、复用结果
        const selectSql = !isSelect
          ? cleanSql
          : (hasUserLimit ? cleanSql : `${cleanSql} LIMIT ${pageSize} OFFSET ${offset}`)
        const [allRows, cols] = await Promise.all([
          dbService.execute(currentDataSource, selectSql, undefined, false, !isSelect, queryId, true),
          needColumns
            ? dbService.getTableColumns(currentDataSource, obj!.db || currentDatabase, obj!.table).catch(() => null as any[] | null)
            : Promise.resolve(null),
        ])

        // 前端分页（SHOW/EXPLAIN/DESC 或用户自带 LIMIT）；自动分页已由 SQL 的 LIMIT/OFFSET 完成
        const rows: any[] = (!isSelect || hasUserLimit)
          ? (allRows?.slice(offset, offset + pageSize) || [])
          : (allRows || [])

        // 仅新执行时记一次日志，记录实际执行的 SQL（含 LIMIT 包装）；分页/刷新重跑不记
        if (isSelect && !isReexecute) {
          sqlLogService.addLog({ sql: selectSql.trim(), dataSourceId: currentDataSource, status: 'success', duration: Date.now() - executeStartRef.current })
        }

        setResult(rows)

        // 用 cols 建元数据/可编辑性（cols 为 null 即不可编辑）
        let resolvedTableName: string | null = null
        let resolvedDbName: string | null = null
        let newPrimaryKeyColumns: string[] = []
        let newColumnMetaMap: Record<string, ColumnMeta> = {}
        let newEditableFields: Set<string> | undefined = undefined

        if (needColumns && cols && cols.length > 0) {
          resolvedTableName = obj!.table
          resolvedDbName = obj!.db || currentDatabase
          newPrimaryKeyColumns = cols.filter((col: any) => col.Key === 'PRI').map((col: any) => col.Field)
          const metaMap: Record<string, ColumnMeta> = {}
          const tableColumnNames = new Set<string>()
          cols.forEach((col: any) => {
            metaMap[col.Field] = {
              Type: col.Type || '',
              Null: col.Null || 'YES',
              Key: col.Key || '',
              Default: col.Default,
              Extra: col.Extra || '',
            }
            tableColumnNames.add(col.Field)
          })
          newColumnMetaMap = metaMap

          if (rows && rows.length > 0) {
            const resultFields = Object.keys(rows[0]).filter(k => !k.startsWith('_'))
            const matchedFields = new Set(resultFields.filter(f => tableColumnNames.has(f)))
            if (matchedFields.size > 0) {
              newEditableFields = matchedFields
            } else {
              // 结果字段与表列无交集，保守不可编辑
              resolvedTableName = null
              resolvedDbName = null
              newPrimaryKeyColumns = []
              newColumnMetaMap = {}
              newEditableFields = undefined
            }
          } else {
            newEditableFields = tableColumnNames
          }
        }

        setDetectedTableName(resolvedTableName)
        setDetectedDbName(resolvedDbName)
        setPrimaryKeyColumns(newPrimaryKeyColumns)
        setColumnMetaMap(newColumnMetaMap)
        setEditableFields(newEditableFields)

        // 建表头：优先从结果集字段元数据（_fields，LIMIT 0 空结果也有）；兜底从首行字段名
        const resultFields = (allRows as any)?._fields as any[] | undefined
        if (resultFields && resultFields.length > 0) {
          setColumns(resultFields.map((f: any, index) => ({
            title: f._title || f.name,
            dataIndex: f.name,
            ...(index < resultFields.length - 1 ? { width: 90 } : {}),
            ellipsis: true,
          })))
        } else if (rows.length > 0) {
          const fields = Object.keys(rows[0]).filter(k => !k.startsWith('_'))
          setColumns(fields.map((field, index) => ({
            title: field,
            dataIndex: field,
            ...(index < fields.length - 1 ? { width: 90 } : {}),
            ellipsis: true,
          })))
        } else {
          setColumns([])
        }

        setPagination(prev => ({
          ...prev,
          current,
          pageSize
        }))
      } else {
        // 非 SELECT 语句直接执行
        lastQueryContextRef.current = null
        const result = await dbService.execute(currentDataSource, cleanSql, undefined, false, true, queryId)
        // DDL/DML 执行后刷新元数据
        if (upperSql.startsWith('CREATE') || upperSql.startsWith('ALTER') || upperSql.startsWith('DROP') ||
            upperSql.startsWith('INSERT') || upperSql.startsWith('UPDATE') || upperSql.startsWith('DELETE') ||
            upperSql.startsWith('RENAME') || upperSql.startsWith('TRUNCATE')) {
          metadataService.refresh(currentDataSource).catch(console.error)
        }
        setDetectedTableName(null)
        setDetectedDbName(null)
        setPrimaryKeyColumns([])
        setColumnMetaMap({})
        setEditableFields(undefined)

        if (Array.isArray(result) && result.length > 0) {
          setResult(result)
          const fields = Object.keys(result[0]).filter(k => !k.startsWith('_'))
          setColumns(fields.map((field, index) => ({
            title: field,
            dataIndex: field,
            ...(index < fields.length - 1 ? { width: 90 } : {}),
            ellipsis: true,
          })))
          setPagination(prev => ({ ...prev, current: 1 }))
        } else {
          setResult([])
          setColumns([])
          setPagination(prev => ({ ...prev, current: 1 }))
        }
      }

    } catch (error: any) {
      // 用户主动停止：服务端 KILL QUERY 后会抛 ER_QUERY_INTERRUPTED，吞掉避免重复提示
      if (abortedRef.current) return
      const msg = error?.message || String(error)
      if (msg.includes('No database selected')) {
        messageService.warning('未指定数据库')
      } else if (msg.includes('超出数据源执行范围')) {
        messageService.warning(msg)
      } else {
        messageService.error(`SQL 执行失败: ${msg}`)
      }
    } finally {
      if (executeTimerRef.current) {
        cancelAnimationFrame(executeTimerRef.current)
        executeTimerRef.current = null
      }
      const finalMs = Date.now() - executeStartRef.current
      setLoading(false)
      setExecutingButton(null)
      setLastExecuteDuration(finalMs)
      setExecutingMs(finalMs)
      // 分页/排序/筛选/刷新复用上次查询、不记日志，保留已有日志面板不动
      if (!isReexecute) {
        const allLogs = sqlLogService.getLogs()
        const newLogs = allLogs.slice(logCountBeforeExecute.current)
        setLogs(newLogs)

        // DQL（结果查询）切到结果 tab，否则切到日志 tab
        setActiveTab(isResultQuery ? 'result' : 'log')
      }
    }
  }

  const handleClear = () => {
    setSql('')
    setResult([])
    setColumns([])
    setDetectedTableName(null)
    setDetectedDbName(null)
    setPrimaryKeyColumns([])
    setColumnMetaMap({})
    setEditableFields(undefined)
    lastQueryContextRef.current = null
    if (onModified) {
      onModified(true)
    }
  }

  const handleFormat = () => {
    if (!sql.trim()) {
      messageService.warning('请输入 SQL 语句')
      return
    }
    try {
      const formattedSql = format(sql, {
        language: 'mysql'
      })
      setSql(formattedSql)
      if (onModified) {
        onModified(true)
      }
    } catch (error) {
      messageService.error('SQL 格式化失败')
    }
  }

  const handleStop = async () => {
    if (!currentDataSource) {
      messageService.warning('请选择数据源')
      return
    }
    setStopping(true)
    // 先打标记，handleExecute 的多语句循环和 catch 会据此短路
    abortedRef.current = true
    try {
      const queryId = currentQueryIdRef.current
      if (!queryId) {
        messageService.warning('没有正在执行的查询')
        return
      }
      const result = await dbService.stopExecute(queryId)
      if (result) {
        messageService.success('查询已停止')
      } else {
        messageService.error('停止查询失败')
      }
    } catch (error) {
      messageService.error('停止查询失败')
    } finally {
      setStopping(false)
      // UI 复位交给 handleExecute 的 finally；这里不再 setLoading(false)，避免与之竞态
    }
  }

  // 新查询保存流程：① 定目标（默认 or 弹 SaveTargetModal）→ ② 查上限 → ③ 弹名称输入
  const proceedToName = (target: SaveTarget) => {
    const targetService = target === 'cloud' ? cloudSavedQueryService : savedQueryService
    if (!checkSavedQueryCapacity(targetService, target)) {
      return  // 达上限已提示，中止
    }
    setPendingSaveTarget(target)
    setSaveModalVisible(true)
  }

  const startNewQuerySave = () => {
    if (!user) {
      proceedToName('local')
      return
    }
    const pref = settingsService.get('defaultSavedQuerySaveTarget')
    if (pref === 'local' || (pref === 'cloud' && isPro())) {
      proceedToName(pref)
      return
    }
    // 无合法默认目标，弹窗让用户选
    setSaveTargetOpen(true)
  }

  const handleSaveQuery = () => {
    const dataSourceName = connections.find((conn: any) => conn.id === currentDataSource)?.name || currentDataSource

    if (isSavedQuery && currentQueryId) {
      const updates = {
        sql: sql,
        updatedAt: new Date().toISOString(),
        dataSource: dataSourceName,
        database: currentDatabase
      }
      // 按该查询的来源 scope 路由到对应 service
      if (currentQueryScope === 'cloud') {
        cloudSavedQueryService.update(currentQueryId, updates).catch(() => messageService.warning('云端更新失败，本地不受影响'))
      } else {
        savedQueryService.update(currentQueryId, updates)
      }
      if (onModified) {
        onModified(false)
      }
    } else {
      startNewQuerySave()
    }
  }

  /** 按目标把当前查询新增到本地或云端（上限已在 proceedToName 阶段检查） */
  const routeAddQuery = async (target: SaveTarget) => {
    const dataSourceName = connections.find((conn: any) => conn.id === currentDataSource)?.name || currentDataSource
    const base = {
      name: queryName,
      sql,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      dataSource: dataSourceName,
      database: currentDatabase,
    }
    if (target === 'cloud') {
      const newQuery = await cloudSavedQueryService.add({ ...base, scope: 'cloud' })
      setCurrentQueryId(newQuery.id)
      setCurrentQueryScope('cloud')
    } else {
      const newQuery = savedQueryService.add({ ...base, scope: 'local' })
      setCurrentQueryId(newQuery.id)
      setCurrentQueryScope('local')
    }
    setIsSavedQuery(true)
    if (onModified) {
      onModified(false)
    }
  }

  const handleConfirmSave = () => {
    if (!queryName.trim()) {
      messageService.warning('请输入查询名称')
      return
    }

    const target = pendingSaveTarget ?? 'local'
    // 重名检查：仅判断目标作用域，本地与云端允许重名
    if (isSavedQueryNameExists(queryName, target, currentQueryId)) {
      messageService.warning(`${target === 'cloud' ? '云端' : '本地'}已存在同名查询`)
      return
    }

    routeAddQuery(target).then(() => {
      setSaveModalVisible(false)
      setQueryName('')
      setPendingSaveTarget(null)
    })
  }

  const handleSaveTargetChoose = (target: SaveTarget, remember: boolean) => {
    if (remember) settingsService.set('defaultSavedQuerySaveTarget', target)
    setSaveTargetOpen(false)
    proceedToName(target)
  }

  const handleCancelSaveTarget = () => {
    setSaveTargetOpen(false)
  }

  const handleCancelSave = () => {
    setSaveModalVisible(false)
    setQueryName('')
    setPendingSaveTarget(null)
  }

  const handlePaginationChange = useCallback((current: number, pageSize: number) => {
    // pageSize 变化（含 size changer）时持久化，与表详情页共用同一设置
    if (pageSize !== settingsService.get('tableDataPageSize')) {
      settingsService.set('tableDataPageSize', pageSize)
    }
    handleExecute({current, pageSize})
  }, [handleExecute])

  // 末页确认后：精确统计总行数 -> 跳最后一页（与表详情一致，COUNT 仅在此刻按需执行）
  const handleConfirmLastPage = useCallback(async () => {
    const lastCtx = lastQueryContextRef.current
    if (!lastCtx) return
    setCountLoading(true)
    try {
      let exactTotal = 0
      if (lastCtx.isSelect) {
        // 候选 COUNT 语句：选择列改写为 1 的版本在前（规避 JOIN 同名列派生表 ER_DUP_FIELDNAME），
        // 原始包裹兜底（覆盖 HAVING 引用选择列别名等改写后失效的写法）
        const countCandidates: string[] = []
        const rewritten = buildCountSql(lastCtx.cleanSql)
        if (rewritten) countCandidates.push(rewritten)
        countCandidates.push(`SELECT COUNT(*) as total FROM (${lastCtx.cleanSql}) AS _t`)
        for (const countSql of countCandidates) {
          try {
            const countResult = await dbService.execute(
              currentDataSource,
              countSql,
              undefined, false, false
            )
            exactTotal = Number(countResult[0]?.total) || 0
            break
          } catch {
            // 换下一个候选
          }
        }
      } else {
        // SHOW/EXPLAIN/DESC：全量获取计数
        const allRows = await dbService.execute(currentDataSource, lastCtx.cleanSql, undefined, false, true)
        exactTotal = allRows?.length || 0
      }
      const lastPage = Math.max(1, Math.ceil(exactTotal / pagination.pageSize))
      handleExecute({ current: lastPage, pageSize: pagination.pageSize })
    } catch {
      // COUNT 失败不跳转
    } finally {
      setCountLoading(false)
    }
  }, [currentDataSource, pagination.pageSize, handleExecute])

  const rowClassName = useCallback((_record: any, index: number) =>
    index % 2 === 0 ? 'ant-table-row-even' : 'ant-table-row-odd'
  , [])

  const handleRefresh = useCallback(() => {
    handleExecute({ current: pagination.current, pageSize: pagination.pageSize })
  }, [handleExecute, pagination.current, pagination.pageSize])

  const handleExecuteSelected = useCallback(() => {
    const selectedSql = sqlCodeEditorRef.current?.getSelection()
    if (!selectedSql) {
      messageService.warning('请先选中要执行的 SQL')
      return
    }
    handleExecute(undefined, selectedSql)
  }, [handleExecute])

  return (
    <div className="flex flex-col h-full">
      <div className="flex mb-2 items-center px-2">
        <Select
          value={currentDataSource}
          onChange={(v) => {
            userChangedDataSource.current = true
            setCurrentDataSource(v)
          }}
          style={{ width: 200, marginRight: '8px' }}
          placeholder="选择数据源"
        >
          {connections.map((conn: any) => (
            <Option key={conn.id} value={conn.id}>
              {conn.name}
            </Option>
          ))}
        </Select>
        <Select
          value={currentDatabase}
          onChange={setCurrentDatabase}
          style={{ width: 200, marginRight: '8px' }}
          placeholder="选择数据库"
          loading={loadingDatabases}
        >
          {databases.map((db) => (
            <Option key={db} value={db}>
              {db}
            </Option>
          ))}
        </Select>
        <Button
          type="primary"
          icon={<PlayCircleOutlined />}
          onClick={() => handleExecute()}
          loading={executingButton === 'execute'}
          disabled={loading}
          title='Ctrl+R'
          style={{ marginRight: '8px' }}
        >
          {executingButton === 'execute' ? `${fmtSec(executingMs)}s` : lastExecuteDuration != null && lastExecuteType === 'execute' ? `执行 (${fmtSec(lastExecuteDuration)}s)` : '执行'}
        </Button>
        <Button
          icon={<SelectOutlined />}
          type="primary"
          ghost
          onClick={() => {
            const selectedSql = sqlCodeEditorRef.current?.getSelection()
            if (!selectedSql) {
              messageService.warning('请先选中要执行的 SQL')
              return
            }
            handleExecute(undefined, selectedSql)
          }}
          loading={executingButton === 'executeSelected'}
          disabled={loading}
          title='Ctrl+Shift+R'
          style={{ marginRight: '8px' }}
        >
          {executingButton === 'executeSelected' ? `${fmtSec(executingMs)}s` : lastExecuteDuration != null && lastExecuteType === 'executeSelected' ? `执行选中 (${fmtSec(lastExecuteDuration)}s)` : '执行选中'}
        </Button>
        {loading && (
          <Button
            danger
            onClick={handleStop}
            loading={stopping}
            style={{ marginRight: '8px' }}
          >
            停止
          </Button>
        )}
        <Button
          icon={<CodeOutlined />}
          onClick={handleFormat}
          title='Ctrl+Shift+F'
          style={{ marginRight: '8px' }}
        >
          美化 SQL
        </Button>
        <Button
          icon={<SaveOutlined />}
          onClick={handleSaveQuery}
          title='Ctrl+S'
          style={{ marginRight: '8px' }}
        >
          保存查询
        </Button>
        <Button
          icon={<ClearOutlined />}
          onClick={handleClear}
        >
          清空
        </Button>
      </div>
      <DraggableContainer
        direction="bottom"
        initialSize={300}
        defaultSize={300}
        // minSize={150}
        maxSize={800}
      >
        <SqlCodeEditor
          ref={sqlCodeEditorRef}
          dataSourceId={currentDataSource}
          databaseName={currentDatabase}
          value={sql}
          onChange={(value) => {
            setSql(value)
            if (onModified) {
              onModified(true)
            }
          }}
          onExecute={() => handleExecute()}
          onExecuteSelected={handleExecuteSelected}
          onFormat={handleFormat}
          onSave={handleSaveQuery}
        />
      </DraggableContainer>
      <div className="flex flex-col flex-1 h-0 relative">
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          size="small"
          style={{ height: '100%', display: 'flex', flexDirection: 'column' }}
          items={[
            {
              key: 'result',
              label: (
                <span>
                  <FileTextOutlined style={{ marginRight: 4 }} />
                  结果
                </span>
              ),
              children: (
                <div style={{ height: '100%', overflow: 'auto' }}>
                  {columns.length > 0 ? (
                    <VirtualEditableTable
                      dataSourceId={currentDataSource}
                      databaseName={detectedDbName || currentDatabase}
                      tableName={detectedTableName}
                      columns={columns}
                      data={result}
                      setData={setResult}
                      columnMetaMap={columnMetaMap}
                      primaryKeyColumns={primaryKeyColumns}
                      editableFields={editableFields}
                      loading={loading}
                      pagination={{
                        current: pagination.current,
                        pageSize: pagination.pageSize,
                        onChange: handlePaginationChange,
                        countLoading,
                        onConfirmLastPage: handleConfirmLastPage,
                      }}
                      skipLastPageEstimate
                      rowClassName={rowClassName}
                      onRefresh={handleRefresh}
                      showFilterSort={false}
                    />
                  ) : (
                    <div style={{ padding: 24, color: '#999', textAlign: 'center' }}>
                      执行的查询结果将在此显示
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'log',
              label: (
                <span>
                  <HistoryOutlined style={{ marginRight: 4 }} />
                  执行日志
                </span>
              ),
              children: (
                <div style={{ height: '100%', overflow: 'auto', padding: '0 8px' }}>
                  {logs.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 8 }}>
                      {[...logs].map((log, idx) => (
                        <Descriptions
                          key={idx}
                          size="small"
                          column={3}
                          bordered
                          style={{ fontSize: 12 }}
                          styles={{ label: { width: 100, fontWeight: 500, background: '#fafafa'}, content: { fontSize: 12} }}
                        >
                          <Descriptions.Item label="执行时间">
                            {log.timestamp ? new Date(log.timestamp).toLocaleTimeString() : '-'}
                          </Descriptions.Item>
                          <Descriptions.Item label="状态">
                            {log.status === 'success' ? (
                              <Tag color="success" icon={<CheckCircleOutlined />} style={{ fontSize: 11 }}>
                                成功
                              </Tag>
                            ) : (
                              <Tag color="error" icon={<CloseCircleOutlined />} style={{ fontSize: 11 }}>
                                失败
                              </Tag>
                            )}
                          </Descriptions.Item>
                          <Descriptions.Item label="耗时">
                            {log.duration != null ? `${log.duration}ms` : '-'}
                          </Descriptions.Item>
                          {log.affectedRows != null && log.affectedRows > 0 && (
                            <Descriptions.Item label="影响行数">
                              <Tag color="blue" style={{ fontSize: 11 }}>{log.affectedRows} 行</Tag>
                            </Descriptions.Item>
                          )}
                          <Descriptions.Item label="SQL" span={3}>
                            <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontFamily: 'monospace', fontSize: 12 }}>
                              {log.sql}
                            </pre>
                          </Descriptions.Item>
                          {log.error && (
                            <Descriptions.Item label="错误信息" span={3} style={{ color: '#ff4d4f' }}>
                              <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: 12 }}>
                                {log.error}
                              </pre>
                            </Descriptions.Item>
                          )}
                        </Descriptions>
                      ))}
                    </div>
                  ) : (
                    <div style={{ padding: 24, color: '#999', textAlign: 'center' }}>
                      暂无执行日志
                    </div>
                  )}
                </div>
              ),
            },
          ]}
        />
        <Button
          className="absolute! top-[1.5px] right-[8px]"
          disabled={result.length === 0 || columns.length === 0}
          onClick={() => {
            if (result.length === 0) {
              messageService.warning('无结果可导出')
              return
            }
            setExportModalVisible(true)
          }}
        >
          结果导出
        </Button>
      </div>

      <ExportResultModal
        visible={exportModalVisible}
        onCancel={() => setExportModalVisible(false)}
        dataSourceId={currentDataSource}
        database={currentDatabase}
        cleanSql={lastQueryContextRef.current?.cleanSql || ''}
        isSelect={lastQueryContextRef.current?.isSelect || false}
        hasUserLimit={lastQueryContextRef.current?.hasUserLimit || false}
        sorts={[]}
        columnFilters={{}}
        currentPageRows={result}
        fields={columns.map((c: any) => c.dataIndex).filter(Boolean)}
        totalCount={0}
        detectedDbName={detectedDbName}
        detectedTableName={detectedTableName}
      />

      <Modal
        title="保存查询"
        open={saveModalVisible}
        onOk={handleConfirmSave}
        onCancel={handleCancelSave}
      >
        <div style={{ marginBottom: '16px' }}>
          <label style={{ display: 'block', marginBottom: '8px' }}>查询名称</label>
          <Input
            value={queryName}
            onChange={(e) => setQueryName(e.target.value)}
            placeholder="请输入查询名称"
          />
        </div>
        <div>
          <label style={{ display: 'block', marginBottom: '8px' }}>SQL 语句</label>
          <TextArea
            value={sql}
            rows={4}
            readOnly
            style={{ backgroundColor: '#f5f5f5' }}
          />
        </div>
      </Modal>

      <SaveTargetModal
        open={saveTargetOpen}
        title="保存查询到"
        description="选择该查询脚本的保存位置。云端保存为 Pro 专属功能。"
        allowCloud={isPro()}
        cloudDisabledReason="保存到云端为 Pro 专属功能，请升级 Pro 后使用"
        onChoose={handleSaveTargetChoose}
        onCancel={handleCancelSaveTarget}
      />
    </div>
  )
})

export default React.memo(SqlEditor)
