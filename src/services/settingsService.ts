import fileStorageService from '@/services/fileStorageService';

const STORAGE_KEY = 'settings';

export interface AppSettings {
  leftMenuWidth?: number;
  rightInfoWidth?: number;
  cloudSyncPromptDismissedAt?: string;
  /** 新建数据源默认保存目标（记住选择后写入） */
  defaultConnectionSaveTarget?: 'local' | 'cloud';
  /** 保存查询默认保存目标（记住选择后写入） */
  defaultSavedQuerySaveTarget?: 'local' | 'cloud';
  /** 表详情分页每页条数（翻页处修改 pageSize 后写入） */
  tableDataPageSize?: number;
}

class SettingsService {
  private cache: AppSettings = {};
  private loaded = false;
  private loading: Promise<void> | null = null;

  async init(): Promise<void> {
    if (this.loaded) return;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      try {
        const data = await fileStorageService.get(STORAGE_KEY);
        this.cache = data && typeof data === 'object' ? data : {};
      } catch {
        this.cache = {};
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
    this.cache = {};
    return this.init();
  }

  get<K extends keyof AppSettings>(key: K): AppSettings[K] | undefined {
    return this.cache[key];
  }

  set<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    this.cache[key] = value;
    this.persist();
  }
}

export const settingsService = new SettingsService();
export default settingsService;
