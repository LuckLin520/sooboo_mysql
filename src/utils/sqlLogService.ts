import fileStorageService from '@/services/fileStorageService'
import { stripSqlComments } from '@/utils/util'

export type SqlCategory = 'DDL' | 'DQL' | 'DML' | '其他'

export interface SqlLogItem {
  id: string
  sql: string
  category: SqlCategory
  dataSourceId: string
  timestamp: number
  status: 'success' | 'error'
  error?: string
  duration?: number
  affectedRows?: number
}

const STORAGE_KEY = 'sqlOperationLogs'
const MAX_LOGS = 5000

function classifySql(sql: string): SqlCategory {
  const trimmed = sql.trim().toUpperCase()
  // DDL: CREATE, ALTER, DROP, TRUNCATE, RENAME
  if (/^(CREATE|ALTER|DROP|TRUNCATE|RENAME)\s/.test(trimmed)) return 'DDL'
  // DQL: SELECT, SHOW, DESC, DESCRIBE, EXPLAIN
  if (/^(SELECT|SHOW|DESC|DESCRIBE|EXPLAIN)\s/.test(trimmed)) return 'DQL'
  // DML: INSERT, UPDATE, DELETE, REPLACE, CALL
  if (/^(INSERT|UPDATE|DELETE|REPLACE|CALL)\s/.test(trimmed)) return 'DML'
  return '其他'
}

class SqlLogService {
  private logs: SqlLogItem[] = []
  private loaded = false
  private loading: Promise<void> | null = null

  /**
   * 从文件加载数据到内存缓存（应用启动时调用）
   */
  async init(): Promise<void> {
    if (this.loaded) return
    if (this.loading) return this.loading
    this.loading = (async () => {
      try {
        const data = await fileStorageService.get(STORAGE_KEY)
        this.logs = Array.isArray(data) ? data : []
      } catch {
        this.logs = []
      } finally {
        this.loaded = true
        this.loading = null
      }
    })()
    return this.loading
  }

  private persist() {
    fileStorageService.set(STORAGE_KEY, this.logs).catch(console.error)
  }

  /**
   * 切换用户数据目录后重载：重置 init 守卫，从新目录重新读取。
   */
  async reload(): Promise<void> {
    this.loaded = false
    this.loading = null
    this.logs = []
    return this.init()
  }

  addLog(params: {
    sql: string
    dataSourceId: string
    status: 'success' | 'error'
    error?: string
    duration?: number
    affectedRows?: number
  }) {
    const cleanedSql = stripSqlComments(params.sql)
    if (!cleanedSql) return
    const category = classifySql(cleanedSql)
    // 排除包含information_schema的语句
    if (cleanedSql.includes('information_schema')) return
    // 其他不记录USE数据库语句
    if (category === '其他' && cleanedSql.toUpperCase().startsWith('USE')) return
    const log: SqlLogItem = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      sql: cleanedSql,
      category,
      dataSourceId: params.dataSourceId,
      timestamp: Date.now(),
      status: params.status,
      error: params.error,
      duration: params.duration,
      affectedRows: params.affectedRows,
    }
    this.logs.push(log)
    // 保留最近5000条
    if (this.logs.length > MAX_LOGS) {
      this.logs = this.logs.slice(-MAX_LOGS)
    }
    this.persist()
  }

  getLogs(category?: SqlCategory | '全部'): SqlLogItem[] {
    if (!category || category === '全部') return [...this.logs]
    return this.logs.filter(log => log.category === category)
  }

  clearLogs() {
    this.logs = []
    this.persist()
  }
}

export const sqlLogService = new SqlLogService()
