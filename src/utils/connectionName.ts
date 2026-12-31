import dbConnectionService from '@/services/dbConnectionService'
import cloudConnectionService from '@/services/cloudConnectionService'

/**
 * 检查指定作用域内是否存在同名数据源。
 * 本地与云端各自独立判断，跨作用域允许重名。
 *
 * @param name 数据源名称
 * @param scope 作用域：local 只查本地，cloud 只查云端
 * @param excludeId 需排除的数据源 id（编辑/重命名自身），可选
 */
export function isConnectionNameExists(
  name: string,
  scope: 'local' | 'cloud',
  excludeId?: string,
): boolean {
  const service = scope === 'cloud' ? cloudConnectionService : dbConnectionService
  return service.getAll().some(c => c.name === name && c.id !== excludeId)
}
