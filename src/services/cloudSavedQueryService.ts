import { getByType, syncData } from '@/services/cloudDataApi'
import { SavedQuery } from '@/services/savedQueryService'

/**
 * 云端保存查询服务：纯内存 + 后端，不在本地落盘（与本地查询 savedQueries 完全分开）。
 * - 登录时 pull() 从后端拉取到内存
 * - 任何变更后立即整体上传后端（syncData type=1）
 * - 登出时 clearCache() 清空内存，云端数据留在后端，重新登录 pull 回来
 * 注：查询云同步为 Pro 能力，调用方需自行做 Pro gate
 */
class CloudSavedQueryService {
  private cache: SavedQuery[] = []
  private loaded = false

  /** 登录后从后端拉取到内存 */
  async pull(): Promise<void> {
    const record = await getByType(1)
    if (!record || !record.content) {
      this.cache = []
      this.loaded = true
      return
    }
    try {
      this.cache = JSON.parse(record.content) as SavedQuery[]
    } catch (error) {
      console.warn('cloud saved queries pull 解析失败:', error)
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
      await syncData(1, JSON.stringify(this.cache))
    } catch (error) {
      console.warn('cloud saved queries syncToRemote 失败:', error)
    }
  }

  getAll(): SavedQuery[] {
    return [...this.cache]
  }

  getById(id: string): SavedQuery | undefined {
    return this.cache.find(q => q.id === id)
  }

  async add(query: Omit<SavedQuery, 'id'>): Promise<SavedQuery> {
    const newQuery: SavedQuery = { ...query, id: Date.now().toString() }
    this.cache.push(newQuery)
    await this.syncToRemote()
    return newQuery
  }

  async update(id: string, updates: Partial<Omit<SavedQuery, 'id'>>): Promise<SavedQuery | undefined> {
    const index = this.cache.findIndex(q => q.id === id)
    if (index === -1) return undefined
    this.cache[index] = { ...this.cache[index], ...updates }
    await this.syncToRemote()
    return this.cache[index]
  }

  async delete(id: string): Promise<boolean> {
    const initialLength = this.cache.length
    this.cache = this.cache.filter(q => q.id !== id)
    if (this.cache.length === initialLength) return false
    await this.syncToRemote()
    return true
  }

  async clear(): Promise<void> {
    this.cache = []
    await this.syncToRemote()
  }
}

export const cloudSavedQueryService = new CloudSavedQueryService()
export default cloudSavedQueryService
