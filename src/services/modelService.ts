import fileStorageService from '@/services/fileStorageService';
import { ModelDoc } from '@/types/model';

const STORAGE_KEY = 'db_models';

/**
 * 物理模型本地持久化服务（整机共享，不按用户隔离）。
 * 模式与 savedQueryService 一致：内存缓存 + 异步落盘。
 */
class ModelService {
  private cache: ModelDoc[] = [];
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

  /** 切换用户数据目录后重载 */
  async reload(): Promise<void> {
    this.loaded = false;
    this.loading = null;
    this.cache = [];
    return this.init();
  }

  getAll(): ModelDoc[] {
    return [...this.cache];
  }

  getById(id: string): ModelDoc | undefined {
    return this.cache.find(m => m.id === id);
  }

  isNameExists(name: string, excludeId?: string): boolean {
    return this.cache.some(m => m.name === name && m.id !== excludeId);
  }

  add(model: Omit<ModelDoc, 'id' | 'createdAt' | 'updatedAt'> & Partial<ModelDoc>): ModelDoc {
    const now = new Date().toISOString();
    const newModel: ModelDoc = {
      createdAt: now,
      updatedAt: now,
      ...model,
      id: model.id || Date.now().toString(),
    } as ModelDoc;
    this.cache.push(newModel);
    this.persist();
    return newModel;
  }

  update(id: string, updates: Partial<Omit<ModelDoc, 'id'>>): ModelDoc | undefined {
    const index = this.cache.findIndex(m => m.id === id);
    if (index === -1) return undefined;
    this.cache[index] = {
      ...this.cache[index],
      ...updates,
      id,
      updatedAt: new Date().toISOString(),
    };
    this.persist();
    return this.cache[index];
  }

  delete(id: string): boolean {
    const initialLength = this.cache.length;
    this.cache = this.cache.filter(m => m.id !== id);
    if (this.cache.length === initialLength) return false;
    this.persist();
    return true;
  }
}

export const modelService = new ModelService();
export default modelService;
