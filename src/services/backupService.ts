import messageService from './messageService'

export interface BackupItem {
  id: string
  name: string
  fileName: string
  createdAt: string
  modifiedAt: string
  fileSize: string
  comment: string
  dataSourceId: string
  databaseName: string
  objects: BackupObjectSelection
}

export interface BackupObjectSelection {
  tables: string[]
  views: string[]
  routines: string[]
  triggers: string[]
  events: string[]
}

export interface CreateBackupParams {
  dataSourceId: string
  databaseName: string
  fileName: string
  comment: string
  objects: BackupObjectSelection
  disableForeignKeyChecks: boolean
  extendedInsert: boolean
  compress: boolean
  setGtidPurged: 'OFF' | 'AUTO' | 'ON'
}

export interface RestoreBackupParams {
  dataSourceId: string
  databaseName: string
  backupId: string
  objects: BackupObjectSelection
}

export interface ExtractSqlParams {
  dataSourceId: string
  databaseName: string
  backupId: string
  objects: BackupObjectSelection
  outputFilePath: string
}

export interface LogMessage {
  timestamp: number
  type: 'info' | 'success' | 'error' | 'warning'
  message: string
}

class BackupService {
  private async invoke(channel: string, ...args: any[]): Promise<any> {
    try {
      return await window.ipcRenderer.invoke(channel, ...args)
    } catch (error: any) {
      const msg = error?.message || String(error)
      const cleaned = msg.replace(/^Error invoking remote method '[^']*':\s*/i, '')
      throw new Error(cleaned)
    }
  }

  async getBackupList(dataSourceId: string, databaseName: string): Promise<BackupItem[]> {
    try {
      const result = await this.invoke('backup:list', dataSourceId, databaseName)
      return result || []
    } catch (error: any) {
      messageService.error(`获取备份列表失败: ${error.message}`)
      throw error
    }
  }

  async createBackup(params: CreateBackupParams): Promise<BackupItem> {
    try {
      const result = await this.invoke('backup:create', params)
      messageService.success('备份创建成功')
      return result
    } catch (error: any) {
      messageService.error(`创建备份失败: ${error.message}`)
      throw error
    }
  }

  async restoreBackup(params: RestoreBackupParams): Promise<{ success: boolean; errors: { sql: string; error: string }[] }> {
    try {
      const result = await this.invoke('backup:restore', params)
      if (result.success) {
        messageService.success('备份还原成功')
      } else {
        messageService.warning(`备份还原完成，但有 ${result.errors.length} 条语句执行失败`)
      }
      return result
    } catch (error: any) {
      messageService.error(`还原备份失败: ${error.message}`)
      throw error
    }
  }

  async deleteBackup(backupId: string): Promise<boolean> {
    try {
      const result = await this.invoke('backup:delete', backupId)
      return result
    } catch (error: any) {
      messageService.error(`删除备份失败: ${error.message}`)
      throw error
    }
  }

  async extractSql(params: ExtractSqlParams): Promise<boolean> {
    try {
      const result = await this.invoke('backup:extractSql', params)
      messageService.success('SQL提取成功')
      return result
    } catch (error: any) {
      messageService.error(`提取SQL失败: ${error.message}`)
      throw error
    }
  }

  async getDatabaseObjects(dataSourceId: string, databaseName: string): Promise<BackupObjectSelection> {
    try {
      const result = await this.invoke('backup:getObjects', dataSourceId, databaseName)
      return result || { tables: [], views: [], routines: [], triggers: [], events: [] }
    } catch (error: any) {
      messageService.error(`获取数据库对象失败: ${error.message}`)
      throw error
    }
  }

  async selectSaveFilePath(defaultFileName: string): Promise<string | null> {
    try {
      const result = await this.invoke('backup:selectSavePath', defaultFileName)
      return result || null
    } catch {
      return null
    }
  }

  async openInDirectory(backupId: string): Promise<boolean> {
    try {
      const result = await this.invoke('backup:openInDirectory', backupId)
      return result
    } catch (error: any) {
      messageService.error(`打开目录失败: ${error.message}`)
      throw error
    }
  }
}

export const backupService = new BackupService()
export default backupService
