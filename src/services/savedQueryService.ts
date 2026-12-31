import fileStorageService from '@/services/fileStorageService';

export interface SavedQuery {
  id: string;
  name: string;
  sql: string;
  createdAt: string;
  updatedAt: string;
  dataSource?: string;
  database?: string;
  /** 保存位置：local=本地，cloud=云端。旧数据无该字段视为 local */
  scope?: 'local' | 'cloud';
}

const STORAGE_KEY = 'savedQueries';

class SavedQueryService {
  private cache: SavedQuery[] = [];
  private loaded = false;
  private loading: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.loaded) return
    if (this.loading) return this.loading
    this.loading = (async () => {
      try {
        const data = await fileStorageService.get(STORAGE_KEY);
        this.cache = Array.isArray(data) ? data : [];
      } catch {
        this.cache = [];
      } finally {
        this.loaded = true;
        this.loading = null;
      }
    })();
    return this.loading;
  }

  private persist() {
    fileStorageService.set(STORAGE_KEY, this.cache).catch(console.error);
  }

  /**
   * 切换用户数据目录后重载：重置 init 守卫，从新目录重新读取。
   */
  async reload(): Promise<void> {
    this.loaded = false;
    this.loading = null;
    this.cache = [];
    return this.init();
  }

  getAll(): SavedQuery[] {
    return [...this.cache];
  }

  getById(id: string): SavedQuery | undefined {
    return this.cache.find(q => q.id === id);
  }

  add(query: Omit<SavedQuery, 'id'>): SavedQuery {
    const newQuery: SavedQuery = {
      ...query,
      id: Date.now().toString(),
    };
    this.cache.push(newQuery);
    this.persist();
    return newQuery;
  }

  update(id: string, updates: Partial<Omit<SavedQuery, 'id'>>): SavedQuery | undefined {
    const index = this.cache.findIndex(q => q.id === id);
    if (index === -1) return undefined;
    this.cache[index] = { ...this.cache[index], ...updates };
    this.persist();
    return this.cache[index];
  }

  delete(id: string): boolean {
    const initialLength = this.cache.length;
    this.cache = this.cache.filter(q => q.id !== id);
    if (this.cache.length === initialLength) return false;
    this.persist();
    return true;
  }

  clear(): void {
    this.cache = [];
    fileStorageService.remove(STORAGE_KEY).catch(console.error);
  }
}

export const savedQueryService = new SavedQueryService();
export default savedQueryService;
