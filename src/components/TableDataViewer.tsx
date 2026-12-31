import React, { useEffect, useState, useCallback } from 'react'
import dbService from '@/services/MysqlService'
import VirtualEditableTable, { ColumnFilter, SortItem } from './VirtualEditableTable'
import { ColumnsType } from 'antd/es/table'
import { ColumnMeta, escapeSqlValue, isGeometryType } from '@/utils/cellEditUtils'
import useCommonStore, { TabItem } from '@/store/common'
import settingsService from '@/services/settingsService'

function buildFilterCondition(field: string, filter: ColumnFilter): string {
  const op = filter.operator
  if (op === 'LIKE%') return `\`${field}\` LIKE ${escapeSqlValue(filter.value + '%')}`
  if (op === '%LIKE') return `\`${field}\` LIKE ${escapeSqlValue('%' + filter.value)}`
  if (op === '%LIKE%') return `\`${field}\` LIKE ${escapeSqlValue('%' + filter.value + '%')}`
  return `\`${field}\` ${op} ${escapeSqlValue(filter.value)}`
}

interface TableDataViewerProps {
  dataSourceId: string
  databaseName: string
  tableName: string
  readOnly?: boolean
}

const TableDataViewer: React.FC<TableDataViewerProps> = ({
  dataSourceId,
  databaseName,
  tableName,
  readOnly: readOnlyProp,
}) => {
  const [columns, setColumns] = useState<ColumnsType<any>>([])
  const [data, setData] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [readOnly, setReadOnly] = useState(readOnlyProp ?? false)
  const [pagination, setPagination] = useState(() => ({
    current: 1,
    // 持久化的每页条数（应用启动时 settings 已由 initLocalData 加载进缓存）
    pageSize: settingsService.get('tableDataPageSize') || 100,
  }))
  const [primaryKeyColumns, setPrimaryKeyColumns] = useState<string[]>([])
  const [columnMetaMap, setColumnMetaMap] = useState<Record<string, ColumnMeta>>({})
  // SELECT 字段列表（GEOMETRY 列用 ST_AsText 转 WKT），随列结构一起更新，翻页/排序/筛选复用
  const [fieldList, setFieldList] = useState('')

  // Sort & Filter state
  const [sorts, setSorts] = useState<SortItem[]>([])
  const [columnFilters, setColumnFilters] = useState<Record<string, ColumnFilter>>({})

  // 分页信息获取中（跳最后一页确认 COUNT 时）
  const [countLoading, setCountLoading] = useState(false)

  // 页内搜索：Ctrl+F 时递增，通知表格打开并聚焦搜索框
  const [searchFocusToken, setSearchFocusToken] = useState(0)

  const fetchTableData = useCallback(async (
    newPagination?: {current: number, pageSize: number},
    sortFilterOverride?: {sorts: SortItem[], columnFilters: Record<string, ColumnFilter>}
  ) => {
    if (!fieldList) return  // 列未就绪，等列加载 effect 触发首次查询
    setLoading(true)
    try {
      // 连接配置（本地/云端）与建池统一交给 ensureDataSource
      await dbService.ensureDataSource(dataSourceId)

      // 未传分页参数 = 原地重载（刷新按钮 / 保存成功），沿用当前页码；传参则按传入值查询
      let current = newPagination ? newPagination.current : pagination.current
      let pageSize = newPagination ? newPagination.pageSize : pagination.pageSize

      const effectiveSorts = sortFilterOverride?.sorts ?? sorts
      const effectiveColumnFilters = sortFilterOverride?.columnFilters ?? columnFilters

      // Build WHERE and ORDER BY clauses（临时禁用的过滤条件不参与）
      const activeFilterEntries = Object.entries(effectiveColumnFilters).filter(([, filter]) => !filter.disabled)
      const whereClause = activeFilterEntries.length > 0
        ? ' WHERE ' + activeFilterEntries.map(([field, filter]) => buildFilterCondition(field, filter)).join(' AND ')
        : ''
      const orderByClause = effectiveSorts.length > 0
        ? ' ORDER BY ' + effectiveSorts.map(s => `\`${s.field}\` ${s.order}`).join(', ')
        : ''

      const offset = (current - 1) * pageSize
      const querySql = `SELECT ${fieldList} FROM \`${databaseName}\`.\`${tableName}\`${whereClause}${orderByClause} LIMIT ${pageSize} OFFSET ${offset}`
      const rows = await dbService.execute(dataSourceId, querySql)
      setData(rows)

      setPagination(prev => ({
        ...prev,
        current,
        pageSize
      }))
    } finally {
      setLoading(false)
    }
  }, [dataSourceId, databaseName, tableName, pagination.current, pagination.pageSize, sorts, columnFilters, fieldList])

  // 列结构加载：只在换表时查一次 SHOW FULL COLUMNS，翻页/排序/筛选复用，不重复查询
  useEffect(() => {
    let cancelled = false
    dbService.getTableColumns(dataSourceId, databaseName, tableName).then(cols => {
      if (cancelled || !Array.isArray(cols)) return
      setPrimaryKeyColumns(cols.filter((c: any) => c.Key === 'PRI').map((col: any) => col.Field))
      const metaMap: Record<string, ColumnMeta> = {}
      cols.forEach((col: any) => {
        metaMap[col.Field] = {
          Type: col.Type || '',
          Null: col.Null || 'YES',
          Key: col.Key || '',
          Default: col.Default,
          Extra: col.Extra || '',
        }
      })
      setColumnMetaMap(metaMap)
      setColumns(cols.map((v: any, index: number) => ({
        key: v.Field,
        title: v.Field,
        dataIndex: v.Field,
        ...(index < cols.length - 1 ? { width: 100 } : {}),
        ellipsis: true,
      })))
      setFieldList(cols.map((c: any) =>
        isGeometryType(c.Type) ? `ST_AsText(\`${c.Field}\`) AS \`${c.Field}\`` : `\`${c.Field}\``
      ).join(', '))
    }).catch(() => {
      if (cancelled) return
      setPrimaryKeyColumns([])
      setColumnMetaMap({})
      setColumns([])
      setFieldList('')
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [dataSourceId, databaseName, tableName])

  // 列就绪后首次加载数据（fieldList 由空变非空时触发）
  useEffect(() => {
    if (fieldList) fetchTableData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldList])

  // 只读检测：调用方已显式传入 readOnly（普通表=false / 不可更新视图=true）时直接采用；
  // 仅当未传入（如从对象树直接点开视图）时，挂载时查一次 IS_UPDATABLE 兜底，
  // 不随翻页/排序/筛选重复执行。
  useEffect(() => {
    if (readOnlyProp !== undefined) return
    let cancelled = false
    dbService.execute(
      dataSourceId,
      `SELECT IS_UPDATABLE FROM information_schema.VIEWS WHERE TABLE_SCHEMA = '${databaseName.replace(/'/g, "''")}' AND TABLE_NAME = '${tableName.replace(/'/g, "''")}';`,
      undefined,
      false
    ).then(viewRows => {
      if (cancelled) return
      setReadOnly(Array.isArray(viewRows) && viewRows.length > 0 && viewRows[0].IS_UPDATABLE !== 'YES')
    }).catch(() => {
      if (!cancelled) setReadOnly(false)
    })
    return () => { cancelled = true }
  }, [dataSourceId, databaseName, tableName, readOnlyProp])

  // Ctrl+Q：在表详情中快速打开查询 Tab，默认填入 SELECT * FROM 当前表。
  // 仅响应 Ctrl（Mac 下 Cmd+Q 为退出应用，不拦截）；同一张表只有一个 table-data Tab，
  // 三要素匹配当前活跃 Tab 即本实例响应，避免多个挂载实例重复触发（antd Tabs 不销毁非活跃 Tab）
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.key.toLowerCase() !== 'q') return
      const state = useCommonStore.getState()
      const active = state.tabs.find(t => t.key === state.activeTab)
      if (active?.type !== 'table-data') return
      if (active.tableInfo?.dataSourceId !== dataSourceId ||
          active.tableInfo?.databaseName !== databaseName ||
          active.tableInfo?.tableName !== tableName) return
      e.preventDefault()
      const newTabKey = `query-${Date.now()}`
      const queryTab: TabItem = {
        key: newTabKey,
        label: `查询 ${state.tabs.filter(t => t.type === 'query').length + 1}`,
        closable: true,
        isModified: true,
        type: 'query',
        props: {
          initialSql: `SELECT * FROM \`${tableName}\``,
          initialDataSource: dataSourceId,
          initialDatabase: databaseName,
        },
      }
      state.setTabs((prev: TabItem[]) => [...prev, queryTab])
      state.setActiveTab(newTabKey)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [dataSourceId, databaseName, tableName])

  // Ctrl+F：仅当前活跃 Tab 正是本表详情时响应，打开并聚焦页内搜索框
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f') return
      const state = useCommonStore.getState()
      const active = state.tabs.find(t => t.key === state.activeTab)
      if (active?.type !== 'table-data') return
      if (active.tableInfo?.dataSourceId !== dataSourceId ||
          active.tableInfo?.databaseName !== databaseName ||
          active.tableInfo?.tableName !== tableName) return
      e.preventDefault()
      setSearchFocusToken(t => t + 1)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [dataSourceId, databaseName, tableName])

  const handlePaginationChange = useCallback((current: number, pageSize: number) => {
    // pageSize 变化（含 size changer）时持久化，供新开表详情 Tab 复用
    if (pageSize !== settingsService.get('tableDataPageSize')) {
      settingsService.set('tableDataPageSize', pageSize)
    }
    fetchTableData({ current, pageSize })
  }, [fetchTableData])

  const rowClassName = useCallback((_record: any, index: number) =>
    index % 2 === 0 ? 'ant-table-row-even' : 'ant-table-row-odd'
  , [])

  const handleRefresh = useCallback(() => {
    fetchTableData()
  }, [fetchTableData])

  // 跳最后一页确认后：COUNT(*) 精确统计 -> 跳最后一页
  const handleConfirmLastPage = useCallback(async () => {
    setCountLoading(true)
    try {
      const activeFilterEntries = Object.entries(columnFilters).filter(([, filter]) => !filter.disabled)
      const whereClause = activeFilterEntries.length > 0
        ? ' WHERE ' + activeFilterEntries.map(([field, filter]) => buildFilterCondition(field, filter)).join(' AND ')
        : ''
      const countResult = await dbService.execute(
        dataSourceId,
        `SELECT COUNT(*) as total FROM \`${databaseName}\`.\`${tableName}\`${whereClause}`,
        undefined, false
      )
      const exactTotal = Number(countResult[0]?.total) || 0
      const lastPage = Math.max(1, Math.ceil(exactTotal / pagination.pageSize))
      fetchTableData({ current: lastPage, pageSize: pagination.pageSize })
    } catch {
      // COUNT 失败不跳转
    } finally {
      setCountLoading(false)
    }
  }, [dataSourceId, databaseName, tableName, columnFilters, pagination.pageSize, fetchTableData])

  const handleSortChange = useCallback((newSorts: SortItem[]) => {
    setSorts(newSorts)
    fetchTableData({ current: 1, pageSize: pagination.pageSize }, { sorts: newSorts, columnFilters })
  }, [fetchTableData, pagination.pageSize, columnFilters])

  const handleFilterApply = useCallback((field: string, operator: string, value: string, originField?: string) => {
    const newFilters = { ...columnFilters }
    // 编辑改名：删掉原列的过滤（原子更新，只查一次）
    if (originField && originField !== field) delete newFilters[originField]
    // 同列编辑保留禁用态（启/禁用只走眼睛按钮）；新增/改名默认启用
    const keepDisabled = (!originField || originField === field) && !!newFilters[field]?.disabled
    newFilters[field] = keepDisabled ? { operator, value, disabled: true } : { operator, value }
    setColumnFilters(newFilters)
    fetchTableData({ current: 1, pageSize: pagination.pageSize }, { sorts, columnFilters: newFilters })
  }, [fetchTableData, pagination.pageSize, sorts, columnFilters])

  /** 临时禁用 / 重新启用单个过滤条件：禁用后不参与 WHERE，值保留可随时恢复 */
  const handleFilterToggle = useCallback((field: string) => {
    const target = columnFilters[field]
    if (!target) return
    const newFilters = { ...columnFilters, [field]: { ...target, disabled: !target.disabled } }
    setColumnFilters(newFilters)
    fetchTableData({ current: 1, pageSize: pagination.pageSize }, { sorts, columnFilters: newFilters })
  }, [fetchTableData, pagination.pageSize, sorts, columnFilters])

  const handleFilterRemove = useCallback((field: string) => {
    const newFilters = { ...columnFilters }
    delete newFilters[field]
    setColumnFilters(newFilters)
    fetchTableData({ current: 1, pageSize: pagination.pageSize }, { sorts, columnFilters: newFilters })
  }, [fetchTableData, pagination.pageSize, sorts, columnFilters])

  const handleFilterClear = useCallback(() => {
    setColumnFilters({})
    fetchTableData({ current: 1, pageSize: pagination.pageSize }, { sorts, columnFilters: {} })
  }, [fetchTableData, pagination.pageSize, sorts])

  return (
    <VirtualEditableTable
      dataSourceId={dataSourceId}
      databaseName={databaseName}
      tableName={tableName}
      columns={columns}
      data={data}
      setData={setData}
      columnMetaMap={columnMetaMap}
      primaryKeyColumns={primaryKeyColumns}
      loading={loading}
      readOnly={readOnly}
      pagination={{
        current: pagination.current,
        pageSize: pagination.pageSize,
        onChange: handlePaginationChange,
        countLoading,
        onConfirmLastPage: handleConfirmLastPage,
      }}
      rowClassName={rowClassName}
      onRefresh={handleRefresh}
      sorts={sorts}
      columnFilters={columnFilters}
      onSortChange={handleSortChange}
      onFilterApply={handleFilterApply}
      onFilterRemove={handleFilterRemove}
      onFilterClear={handleFilterClear}
      onFilterToggle={handleFilterToggle}
      showSearch
      searchFocusToken={searchFocusToken}
    />
  )
}

export default React.memo(TableDataViewer)
