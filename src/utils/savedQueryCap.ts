import messageService from '@/services/messageService'
import savedQueryService, { SavedQuery } from '@/services/savedQueryService'
import cloudSavedQueryService from '@/services/cloudSavedQueryService'

/** 本地保存查询上限 */
export const MAX_LOCAL_SAVED_QUERIES = 20
/** 云端保存查询上限 */
export const MAX_CLOUD_SAVED_QUERIES = 10

export interface SavedQueryServiceLike {
  getAll(): SavedQuery[]
}

/**
 * 检查目标 service 是否已达上限。
 * - 未满：返回 true
 * - 已满：messageService 提示“{scope}已保存N条查询，达到上限”并返回 false，调用方应放弃本次保存
 *
 * scope 决定上限（本地 20 / 云端 10）与提示文案。
 */
export function checkSavedQueryCapacity(
  service: SavedQueryServiceLike,
  scope: 'local' | 'cloud',
): boolean {
  const max = scope === 'cloud' ? MAX_CLOUD_SAVED_QUERIES : MAX_LOCAL_SAVED_QUERIES
  const label = scope === 'cloud' ? '云端' : '本地'
  if (service.getAll().length < max) return true
  messageService.warning(`${label}已保存${max}条查询，达到上限`)
  return false
}

/**
 * 检查指定作用域内是否存在同名查询。
 * 本地与云端各自独立判断，跨作用域允许重名。
 *
 * @param name 查询名称
 * @param scope 作用域：local 只查本地，cloud 只查云端
 * @param excludeId 需排除的查询 id（重命名/另存为自身），可选
 */
export function isSavedQueryNameExists(
  name: string,
  scope: 'local' | 'cloud',
  excludeId?: string,
): boolean {
  const service = scope === 'cloud' ? cloudSavedQueryService : savedQueryService
  return service.getAll().some(q => q.name === name && q.id !== excludeId)
}
