import dbConnectionService from './dbConnectionService'
import { sqlLogService } from '@/utils/sqlLogService'
import savedQueryService from './savedQueryService'
import settingsService from './settingsService'
import modelService from './modelService'
import cloudConnectionService from './cloudConnectionService'
import cloudSavedQueryService from './cloudSavedQueryService'
import useCommonStore from '@/store/common'

/**
 * 初始化本地数据（整机共享，应用启动调用一次）。
 * 本地不再按用户隔离，登录/登出不重载本地 service。
 */
export async function initLocalData(): Promise<void> {
  await Promise.all([
    dbConnectionService.init(),
    sqlLogService.init(),
    savedQueryService.init(),
    settingsService.init(),
    modelService.init(),
  ])
  useCommonStore.getState().setConnections(dbConnectionService.getAll())
}

/**
 * 同步云端数据（登录/登出调用）：
 * - email 非空（登录）：从后端 pull 云端数据源与查询到内存
 * - email 为空（登出）：清空云端内存缓存（云端数据仍保留在后端）
 * 最后把云端连接列表刷进 common store。
 *
 * 注意：token 失效（http 401）触发的登出不调用本函数——被动掉线时不清云端缓存，
 * 避免云端 tab 突然清空；显式登录/登出才同步。
 */
export async function syncCloudData(email: string | null): Promise<void> {
  if (email) {
    await Promise.all([
      cloudConnectionService.pull(),
      cloudSavedQueryService.pull(),
    ])
  } else {
    cloudConnectionService.clearCache()
    cloudSavedQueryService.clearCache()
  }
  useCommonStore.getState().setCloudConnections(cloudConnectionService.getAll())
}
