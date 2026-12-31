import dbConnectionService from '@/services/dbConnectionService'
import savedQueryService, { SavedQuery } from '@/services/savedQueryService'
import CryptoUtils from '@/utils/CryptoUtils'

export interface CloudSyncState {
  lastConnectionSyncAt?: string
  lastSavedQuerySyncAt?: string
  savedQueryCount: number
  pendingBackend: boolean
}

interface EncryptedPayload {
  key: string | false
  data: string
}

class CloudSyncService {
  private state: CloudSyncState = {
    savedQueryCount: 0,
    pendingBackend: true,
  }

  getState(): CloudSyncState {
    return { ...this.state }
  }

  async syncConnections(): Promise<CloudSyncState> {
    const connections = dbConnectionService.getAll()
    const payload = connections.map(connection => ({
      id: connection.id,
      name: connection.name,
      type: connection.type,
      host: connection.host,
      port: connection.port,
      user: connection.user,
      password: connection.password || '',
      database: connection.database,
      isShowAll: connection.isShowAll,
    }))

    this.buildEncryptedPayload(payload)
    this.state = {
      ...this.state,
      lastConnectionSyncAt: new Date().toISOString(),
      pendingBackend: true,
    }
    return this.getState()
  }

  async syncSavedQueries(): Promise<CloudSyncState> {
    const queries = this.getCloudSavedQueries()
    this.buildEncryptedPayload(queries)
    this.state = {
      ...this.state,
      lastSavedQuerySyncAt: new Date().toISOString(),
      savedQueryCount: queries.length,
      pendingBackend: true,
    }
    return this.getState()
  }

  getCloudSavedQueries(limit = 10): SavedQuery[] {
    return savedQueryService.getAll()
      .sort((a, b) => {
        const at = new Date(a.updatedAt || a.createdAt).getTime()
        const bt = new Date(b.updatedAt || b.createdAt).getTime()
        return bt - at
      })
      .slice(0, limit)
  }

  private buildEncryptedPayload(payload: unknown): EncryptedPayload | null {
    try {
      if (!import.meta.env.VITE_SERVER_PUBLIC_KEY) {
        return null
      }
      const aesKey = CryptoUtils.generateAESKey()
      return {
        key: CryptoUtils.encryptRSA(aesKey),
        data: CryptoUtils.encryptAES(JSON.stringify(payload), aesKey),
      }
    } catch (error) {
      console.warn('build encrypted payload failed', error)
      return null
    }
  }
}

export const cloudSyncService = new CloudSyncService()
export default cloudSyncService
