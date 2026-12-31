import dbConnectionService, { type DbConnection } from '@/services/dbConnectionService'
import cloudConnectionService from '@/services/cloudConnectionService'

/**
 * 按 id 查找连接配置：本地优先，其次云端。
 *
 * 本地与云端连接分别存在两个 service / 两个 store 列表里，但选中数据源后下游
 * 通常只持有 dataSourceId。统一走这里，避免各处只查本地导致云端连接被当成不存在。
 */
export function getConnectionById(id: string): DbConnection | undefined {
  return dbConnectionService.getById(id) || cloudConnectionService.getById(id)
}
