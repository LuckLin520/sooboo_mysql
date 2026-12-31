import { ColumnsType } from 'antd/es/table'
import { ColumnMeta } from '@/utils/cellEditUtils'
import * as React from 'react'

export interface ColumnFilter {
  operator: string
  value: string
  /** 临时禁用：true 时不参与 WHERE 过滤，UI 置灰 */
  disabled?: boolean
}

export interface SortItem {
  field: string
  order: 'ASC' | 'DESC'
}

/** 单元格矩形选区（跨行跨列），start/end 为拖拽起终点（未归一化，比较时取 min/max） */
export interface CellSelection {
  startRow: number
  endRow: number
  startCol: number
  endCol: number
}

export interface VirtualEditableTableProps {
  dataSourceId: string
  databaseName: string
  tableName: string | null
  /** 复用 antd ColumnsType 仅取 dataIndex/title/width/ellipsis 字段，便于 props 兼容 */
  columns: ColumnsType<any>
  data: any[]
  setData: React.Dispatch<React.SetStateAction<any[]>>
  columnMetaMap?: Record<string, ColumnMeta>
  primaryKeyColumns?: string[]
  editableFields?: Set<string>
  onRefresh?: () => void
  loading?: boolean
  pagination?: {
    current: number
    pageSize: number
    /** 总条数：传了用 antd Pagination 展示，不传则用自定义分页不展示总数（表数据浏览 / 查询结果均走此分支） */
    total?: number
    onChange?: (current: number, pageSize: number) => void
    /** 分页信息获取中（最后一页 COUNT 确认中） */
    countLoading?: boolean
    /** 跳最后一页确认后的回调（精确 COUNT + 跳最后一页） */
    onConfirmLastPage?: () => void
  }
  rowClassName?: (record: any, index: number) => string
  className?: string
  readOnly?: boolean
  /** 跳过 information_schema 表行数预估，点末页直接弹确认框（SqlEditor 任意查询：结果行数无法用表行数预估） */
  skipLastPageEstimate?: boolean
  /** 是否展示排序/筛选入口（表头图标、表头右键菜单排序筛选项、分页栏旁筛选按钮、FilterSortBar）。
   *  表详情默认 true；SqlEditor 查询结果传 false（过滤/排序直接在 SQL 里写 WHERE/ORDER BY） */
  showFilterSort?: boolean
  sorts?: SortItem[]
  columnFilters?: Record<string, ColumnFilter>
  onSortChange?: (sorts: SortItem[]) => void
  /** originField 存在且与 field 不同时表示编辑改名：原子删除旧键、写入新键 */
  onFilterApply?: (field: string, operator: string, value: string, originField?: string) => void
  onFilterRemove?: (field: string) => void
  onFilterClear?: () => void
  /** 临时禁用 / 重新启用单个过滤条件 */
  onFilterToggle?: (field: string) => void
  /** 是否展示页内搜索入口（表详情开启；SqlEditor 查询结果不开启） */
  showSearch?: boolean
  /** 外部请求打开/聚焦搜索框（Ctrl+F），值变化即触发 */
  searchFocusToken?: number
}

/** 内部列定义，从 antd ColumnsType 解析得到 */
export interface InternalColumn {
  key: string
  field: string
  title: string
  /** 自定义渲染的 title 节点，优先于 title 字符串。用于排序/筛选图标 */
  titleNode?: React.ReactNode
  width: number
  editable: boolean
  columnType: string
  /** 列是否允许 NULL —— 来自 columnMetaMap.Null，默认 true */
  nullable: boolean
  /** 列是否能由 DB 自动填充 —— auto_increment 或有显式默认值；
   *  新增行的右键菜单据此判断「设为 NULL」是否可用（DB 会自动生成值） */
  autoFillable: boolean
}
