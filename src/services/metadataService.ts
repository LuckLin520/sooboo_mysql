/**
 * 元数据服务
 *
 * 替代 dbMetadataCache 的被动缓存模式，改为连接切换时主动拉取。
 * 核心思路：
 * 1. 连接初始化后，通过 IPC 从 MySQL information_schema 批量拉取完整元数据
 * 2. 内存缓存 + TTL（5分钟），过期自动刷新
 * 3. 同步读取接口供 SQL 智能提示使用
 * 4. 不再需要在各组件中散落调用 updateDataSource
 */

// 元数据结构：数据源 → { 库 → { 表 → 列名[] } }
type MetadataMap = Record<string, Record<string, string[]>>

const CACHE_TTL = 5 * 60 * 1000 // 5分钟

interface CacheEntry {
  data: MetadataMap
  timestamp: number
  loading: Promise<void> | null
}

class MetadataService {
  // 以 dataSourceId 为键的缓存
  private cache = new Map<string, CacheEntry>()

  private async invoke(channel: string, ...args: any[]): Promise<any> {
    try {
      return await window.ipcRenderer.invoke(channel, ...args)
    } catch (error: any) {
      const msg = error?.message || String(error)
      const cleaned = msg.replace(/^Error invoking remote method '[^']*':\s*/i, '')
      throw new Error(cleaned)
    }
  }

  /**
   * 为指定数据源加载元数据（异步，不阻塞）
   * 连接初始化后调用此方法，后台拉取元数据到内存
   */
  async load(dataSourceId: string): Promise<void> {
    const entry = this.cache.get(dataSourceId)

    // 正在加载中，等待完成
    if (entry?.loading) return entry.loading

    // 缓存未过期，无需重新加载
    if (entry && Date.now() - entry.timestamp < CACHE_TTL) return

    const loading = (async () => {
      try {
        const data = await this.invoke('mysql:db:getMetadata', dataSourceId)
        if (data && typeof data === 'object') {
          this.cache.set(dataSourceId, {
            data: data as MetadataMap,
            timestamp: Date.now(),
            loading: null,
          })
        }
      } catch (err) {
        console.error('加载元数据失败:', err)
      } finally {
        // 确保 loading 状态清除
        const current = this.cache.get(dataSourceId)
        if (current) current.loading = null
      }
    })()

    // 先设置 loading 状态
    if (entry) {
      entry.loading = loading
    } else {
      this.cache.set(dataSourceId, { data: {}, timestamp: 0, loading })
    }

    return loading
  }

  /**
   * 强制刷新指定数据源的元数据
   */
  async refresh(dataSourceId: string): Promise<void> {
    this.cache.delete(dataSourceId)
    await this.load(dataSourceId)
  }

  /**
   * 清除指定数据源的缓存
   */
  clear(dataSourceId: string): void {
    this.cache.delete(dataSourceId)
  }

  /**
   * 清除所有缓存
   */
  clearAll(): void {
    this.cache.clear()
  }

  /**
   * 获取指定数据源的完整元数据（同步，供智能提示使用）
   */
  getDataSource(dataSourceId: string): MetadataMap | undefined {
    const entry = this.cache.get(dataSourceId)
    return entry?.data
  }

  /**
   * 获取指定数据源的所有数据库名
   */
  getDbNames(dataSourceId: string): string[] {
    const data = this.getDataSource(dataSourceId)
    return data ? Object.keys(data) : []
  }

  /**
   * 获取指定数据库下的所有表名
   */
  getTableNames(dataSourceId: string, dbName: string): string[] {
    const data = this.getDataSource(dataSourceId)
    if (!data || !data[dbName]) return []
    return Object.keys(data[dbName])
  }

  /**
   * 获取指定表的所有列名
   */
  getColumnNames(dataSourceId: string, dbName: string, tableName: string): string[] {
    const data = this.getDataSource(dataSourceId)
    if (!data || !data[dbName] || !data[dbName][tableName]) return []
    return data[dbName][tableName]
  }

  /**
   * 检查指定数据源是否已加载元数据
   */
  isLoaded(dataSourceId: string): boolean {
    const entry = this.cache.get(dataSourceId)
    return !!entry && entry.timestamp > 0
  }
}

export const metadataService = new MetadataService()
export default metadataService
