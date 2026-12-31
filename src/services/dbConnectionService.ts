import fileStorageService from '@/services/fileStorageService';
import cryptoService from '@/services/cryptoService';
import { DbConfig } from '@/types/db';

// 连接信息接口,扩展 DbConfig 以包含 id 和名称
export interface DbConnection extends DbConfig {
  id: string;
  name: string;
  type: 'mysql';
}

// 存储键名
const STORAGE_KEY = 'db_connections';

// 加密标记前缀,与主进程 cryptoHandle.ts 保持一致
const ENC_PREFIX = 'enc:v1:';

class DbConnectionService {
  private cache: DbConnection[] = [];
  private loaded = false;
  private loading: Promise<void> | null = null;

  /**
   * 从文件加载数据到内存缓存(应用启动时调用)
   * - 加载时若发现已加密的 password(带 ENC_PREFIX),解密回明文供运行期使用。
   * - 旧版明文 password 原样保留,等下次写入时再加密(见 persist)。
   */
  async init(): Promise<void> {
    if (this.loaded) return
    if (this.loading) return this.loading
    this.loading = (async () => {
      try {
        const data = await fileStorageService.get(STORAGE_KEY);
        const list: DbConnection[] = Array.isArray(data) ? data : [];
        // 解密 password 字段;批量并发以减少 IPC 往返延迟
        this.cache = await Promise.all(list.map(async (conn) => {
          if (conn.password && typeof conn.password === 'string' && conn.password.startsWith(ENC_PREFIX)) {
            try {
              return { ...conn, password: await cryptoService.decrypt(conn.password) };
            } catch {
              return { ...conn, password: '' };
            }
          }
          return conn;
        }));
      } catch {
        this.cache = [];
      } finally {
        this.loaded = true;
        this.loading = null;
      }
    })();
    return this.loading;
  }

  /**
   * 切换用户数据目录后重载：重置 init 守卫，从新目录重新读取。
   */
  async reload(): Promise<void> {
    this.loaded = false
    this.loading = null
    this.cache = []
    return this.init()
  }

  /**
   * 将内存缓存持久化到文件
   * - password 始终加密落盘(只要非空),这样重启后无需再次输入。
   * - `isSave` 字段不再控制"是否落盘",只控制"打开编辑弹窗时是否回显密码"
   *   —— 在 ConnectionModal 的 useEffect 里消费。
   */
  private async persist() {
    try {
      const encrypted = await Promise.all(this.cache.map(async (conn) => {
        const password = conn.password ? await cryptoService.encrypt(conn.password) : '';
        return { ...conn, password };
      }));
      await fileStorageService.set(STORAGE_KEY, encrypted);
    } catch (err) {
      console.error('persist db_connections failed', err);
    }
  }

  /**
   * 获取所有连接信息
   */
  getAll(): DbConnection[] {
    return [...this.cache];
  }

  /**
   * 根据 ID 获取连接信息
   */
  getById(id: string): DbConnection | undefined {
    return this.cache.find(conn => conn.id === id);
  }

  /**
   * 添加连接信息
   */
  add(connection: Omit<DbConnection, 'id'>): DbConnection {
    const newConnection: DbConnection = {
      ...connection,
      id: Date.now().toString()
    };
    this.cache.push(newConnection);
    this.persist();
    return newConnection;
  }

  /**
   * 更新连接信息
   */
  update(id: string, updates: Partial<Omit<DbConnection, 'id'>>): DbConnection | undefined {
    const index = this.cache.findIndex(conn => conn.id === id);
    if (index === -1) {
      return undefined;
    }
    this.cache[index] = {
      ...this.cache[index],
      ...updates
    };
    this.persist();
    return this.cache[index];
  }

  /**
   * 删除连接信息
   */
  delete(id: string): boolean {
    const initialLength = this.cache.length;
    this.cache = this.cache.filter(conn => conn.id !== id);
    if (this.cache.length === initialLength) {
      return false;
    }
    this.persist();
    return true;
  }

  /**
   * 清空所有连接信息
   */
  clear(): void {
    this.cache = [];
    fileStorageService.remove(STORAGE_KEY).catch(console.error);
  }
}

export const dbConnectionService = new DbConnectionService();
export default dbConnectionService;
