/**
 * 文件存储服务 - 通过 IPC 将数据存储到系统文件
 * 替代 localStorage，数据存储在 ~/.sooboo/data/ 目录下
 */
class FileStorageService {
  private async invoke(channel: string, ...args: any[]): Promise<any> {
    try {
      return await window.ipcRenderer.invoke(channel, ...args)
    } catch (error: any) {
      const msg = error?.message || String(error)
      const cleaned = msg.replace(/^Error invoking remote method '[^']*':\s*/i, '')
      throw new Error(cleaned)
    }
  }

  async get(key: string): Promise<any> {
    return this.invoke('storage:get', key)
  }

  async set(key: string, value: any): Promise<void> {
    return this.invoke('storage:set', key, value)
  }

  async remove(key: string): Promise<void> {
    return this.invoke('storage:remove', key)
  }
}

export const fileStorageService = new FileStorageService()
export default fileStorageService
