import { getByType, syncData } from '@/services/cloudDataApi'
import { DbConnection } from '@/services/dbConnectionService'

/**
 * 云端数据源连接服务：纯内存 + 后端，不在本地落盘（与本地连接 db_connections 完全分开）。
 * - 登录时 pull() 从后端拉取到内存
 * - 任何变更（add/update/delete）后立即整体上传后端（syncData type=0）
 * - 登出时 clearCache() 清空内存，云端数据留在后端，重新登录 pull 回来
 */
class CloudConnectionService {
  private cache: DbConnection[] = []
  private loaded = false

  /** 登录后从后端拉取到内存 */
  async pull(): Promise<void> {
    const record = await getByType(0)
    if (!record || !record.content) {
      this.cache = []
      this.loaded = true
      return
    }
    try {
      this.cache = JSON.parse(record.content) as DbConnection[]
    } catch (error) {
      console.warn('cloud connections pull 解析失败:', error)
      this.cache = []
    }
    this.loaded = true
  }

  /** 登出时清空内存缓存（云端数据仍保留在后端） */
  clearCache(): void {
    this.cache = []
    this.loaded = false
  }

  isLoaded(): boolean {
    return this.loaded
  }

  private async syncToRemote() {
    try {
      await syncData(0, JSON.stringify(this.cache))
    } catch (error) {
      console.warn('cloud connections syncToRemote 失败:', error)
    }
  }

  getAll(): DbConnection[] {
    return [...this.cache]
  }

  getById(id: string): DbConnection | undefined {
    return this.cache.find(conn => conn.id === id)
  }

  async add(connection: Omit<DbConnection, 'id'>): Promise<DbConnection> {
    const newConnection: DbConnection = { ...connection, id: Date.now().toString() }
    this.cache.push(newConnection)
    await this.syncToRemote()
    return newConnection
  }

  async update(id: string, updates: Partial<Omit<DbConnection, 'id'>>): Promise<DbConnection | undefined> {
    const index = this.cache.findIndex(conn => conn.id === id)
    if (index === -1) return undefined
    this.cache[index] = { ...this.cache[index], ...updates }
    await this.syncToRemote()
    return this.cache[index]
  }

  async delete(id: string): Promise<boolean> {
    const initialLength = this.cache.length
    this.cache = this.cache.filter(conn => conn.id !== id)
    if (this.cache.length === initialLength) return false
    await this.syncToRemote()
    return true
  }

  async clear(): Promise<void> {
    this.cache = []
    await this.syncToRemote()
  }
}

export const cloudConnectionService = new CloudConnectionService()
export default cloudConnectionService
