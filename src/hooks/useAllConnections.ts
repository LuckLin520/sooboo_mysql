import { useMemo } from 'react'
import useCommonStore from '@/store/common'
import type { DbConnection } from '@/services/dbConnectionService'

/**
 * 本地 + 云端的连接合并列表。
 *
 * 左侧树按作用域分开渲染（connections / cloudConnections），但选中数据源后的下游
 * （对象页、表数据、SQL 编辑器等）只拿到 dataSourceId，需要同时能查到本地与云端
 * 连接；否则云端数据源会被当成“连接不存在”，既不会建连接池，也取不到名称与
 * isShowAll 等连接级配置。
 */
export const useAllConnections = (): DbConnection[] => {
  const localConnections = useCommonStore(state => state.connections)
  const cloudConnections = useCommonStore(state => state.cloudConnections)
  return useMemo(
    () => [...localConnections, ...cloudConnections],
    [localConnections, cloudConnections],
  )
}

export default useAllConnections
