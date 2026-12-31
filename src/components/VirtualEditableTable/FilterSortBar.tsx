import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Input, Select, Tooltip } from 'antd'
import { ClearOutlined, CloseOutlined, EyeInvisibleOutlined, EyeOutlined, FilterOutlined, PlusOutlined } from '@ant-design/icons'
import { createStyles } from 'antd-style'
import messageService from '@/services/messageService'
import { ColumnFilter, SortItem } from './types'

const OPERATORS = ['=', '<>', '>', '<', '>=', '<=', 'LIKE']

export const OPERATOR_LABELS: Record<string, string> = {
  '=': '=',
  '<>': '<>',
  '>': '>',
  '<': '<',
  '>=': '>=',
  '<=': '<=',
  'LIKE': 'LIKE',
  'LIKE%': 'LIKE ..%',
  '%LIKE': 'LIKE %..',
  '%LIKE%': 'LIKE %..%',
}

const operatorSelectOptions = OPERATORS.map((op) => ({ label: OPERATOR_LABELS[op], value: op }))
const sortOrderOptions = [
  { label: '↑', value: 'ASC' },
  { label: '↓', value: 'DESC' },
]

const useStyle = createStyles(({ css }) => ({
  filterBar: css`
    .filter-tag {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 6px;
      border: 1px solid var(--ant-color-border);
      border-radius: 4px;
      background: var(--ant-color-bg-container);
      font-size: 12px;
      line-height: 20px;
      .filter-field {
        color: var(--ant-color-primary);
        font-weight: 500;
      }
      .filter-op {
        color: var(--ant-color-text-secondary);
      }
      .filter-val {
        color: var(--ant-color-text);
        max-width: 170px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .filter-remove {
        cursor: pointer;
        color: var(--ant-color-text-quaternary);
        &:hover {
          color: var(--ant-color-text-secondary);
        }
      }
      /* 临时禁用的过滤条件：整体置灰，表示不参与过滤 */
      .filter-disabled {
        opacity: 0.55;
        .filter-field {
          color: var(--ant-color-text-quaternary);
        }
      }
    }
  `,
}))

export interface FilterSortBarProps {
  columnFields: string[]
  sorts: SortItem[]
  columnFilters?: Record<string, ColumnFilter>
  onSortChange?: (sorts: SortItem[]) => void
  /**
   * 应用过滤。`originField` 存在且与 `field` 不同时表示编辑改名：
   * 父组件应原子地删除旧键、写入新键（只查一次），而不是调两次 remove+apply。
   */
  onFilterApply?: (field: string, operator: string, value: string, originField?: string) => void
  onFilterRemove?: (field: string) => void
  onFilterClear?: () => void
  /** 临时禁用 / 重新启用单个过滤条件 */
  onFilterToggle?: (field: string) => void
  /** 由父组件控制：是否打开"添加过滤"输入器（外部按钮也可触发） */
  addingFilter: boolean
  setAddingFilter: (v: boolean) => void
  /** 由父组件控制：编辑/添加过滤时的 draft 状态 */
  editingFilter: { field: string; operator: string; value: string } | null
  setEditingFilter: (v: { field: string; operator: string; value: string } | null) => void
}

const FilterSortBar: React.FC<FilterSortBarProps> = ({
  columnFields,
  sorts,
  columnFilters,
  onSortChange,
  onFilterApply,
  onFilterRemove,
  onFilterClear,
  onFilterToggle,
  addingFilter,
  setAddingFilter,
  editingFilter,
  setEditingFilter,
}) => {
  const { styles } = useStyle()

  const hasFilter = !!(columnFilters && Object.keys(columnFilters).length > 0)
  const hasSort = sorts.length > 0

  // 未筛选的字段
  const unfilteredFields = useMemo(() => {
    const filteredSet = new Set(Object.keys(columnFilters || {}))
    return columnFields.filter((f) => !filteredSet.has(f))
  }, [columnFields, columnFilters])

  // 未排序的字段
  const unsortedFields = useMemo(() => {
    const sortedSet = new Set(sorts.map((s) => s.field))
    return columnFields.filter((f) => !sortedSet.has(f))
  }, [columnFields, sorts])

  // 排序状态
  const [addingSort, setAddingSort] = useState(false)
  const [addingSortField, setAddingSortField] = useState<string>('')
  const [addingSortOrder, setAddingSortOrder] = useState<'ASC' | 'DESC'>('ASC')
  const [editingSortIndex, setEditingSortIndex] = useState<number | null>(null)
  const [editingSortField, setEditingSortField] = useState<string>('')
  const [editingSortOrder, setEditingSortOrder] = useState<'ASC' | 'DESC'>('ASC')

  // 正在编辑已有过滤条件的 tag key —— 必须用独立状态跟踪，而不能拿 editingFilter.field
  // 跟 map 里的 field 比对：编辑器里一切换列名 editingFilter.field 就变了，条件立刻失效、
  // 编辑器被卸载，看起来就是"切换列名没生效"（排序那边用 editingSortIndex 按下标跟踪，无此问题）
  const [editingKey, setEditingKey] = useState<string | null>(null)

  // draft 被外部置空时同步清理 editingKey，避免残留
  useEffect(() => {
    if (!editingFilter) setEditingKey(null)
  }, [editingFilter])

  const cancelFilterEdit = useCallback(() => {
    setEditingFilter(null)
    setEditingKey(null)
  }, [setEditingFilter])

  const handleFilterEditSubmit = useCallback(() => {
    if (!editingFilter || !editingKey) return
    if (editingFilter.value === '') {
      messageService.warning('请输入筛选值')
      return
    }
    onFilterApply?.(
      editingFilter.field,
      editingFilter.operator,
      editingFilter.value,
      editingKey !== editingFilter.field ? editingKey : undefined,
    )
    setEditingFilter(null)
    setEditingKey(null)
  }, [editingFilter, editingKey, onFilterApply, setEditingFilter])

  const handleAddFilterSubmit = useCallback(() => {
    if (!editingFilter) return
    if (editingFilter.value === '') {
      messageService.warning('请输入筛选值')
      return
    }
    onFilterApply?.(editingFilter.field, editingFilter.operator, editingFilter.value)
    setEditingFilter(null)
    setAddingFilter(false)
  }, [editingFilter, onFilterApply, setEditingFilter, setAddingFilter])

  const handleAddSortSubmit = useCallback(() => {
    if (!addingSortField) return
    onSortChange?.([...sorts, { field: addingSortField, order: addingSortOrder }])
    setAddingSort(false)
    setAddingSortField('')
    setAddingSortOrder('ASC')
  }, [addingSortField, addingSortOrder, sorts, onSortChange])

  const handleEditSortSubmit = useCallback(() => {
    if (!editingSortField || editingSortIndex === null) return
    const newSorts = [...sorts]
    newSorts[editingSortIndex] = { field: editingSortField, order: editingSortOrder }
    onSortChange?.(newSorts)
    setEditingSortIndex(null)
  }, [editingSortField, editingSortOrder, editingSortIndex, sorts, onSortChange])

  const handleRemoveSort = useCallback((index: number) => {
    onSortChange?.(sorts.filter((_, i) => i !== index))
  }, [sorts, onSortChange])

  const renderFilterEditor = (
    fieldOptions: { label: string; value: string }[],
    onSubmit: () => void,
    onClose: () => void,
  ) => {
    if (!editingFilter) return null
    return (
      <span className="filter-tag" style={{ gap: 4 }}>
        <Select
          value={editingFilter.field || fieldOptions[0]?.value || ''}
          onChange={(v) => setEditingFilter(editingFilter ? { ...editingFilter, field: v } : null)}
          size="small"
          style={{ width: 160 }}
          options={fieldOptions}
        />
        <Select
          value={editingFilter.operator}
          onChange={(v) => setEditingFilter(editingFilter ? { ...editingFilter, operator: v } : null)}
          size="small"
          style={{ width: 60 }}
          options={operatorSelectOptions}
        />
        <Input
          value={editingFilter.value}
          onChange={(e) => setEditingFilter(editingFilter ? { ...editingFilter, value: e.target.value } : null)}
          size="small"
          style={{ width: 170 }}
          placeholder="筛选值"
          onPressEnter={onSubmit}
          autoFocus
        />
        <Button size="small" type="primary" onClick={onSubmit}>确定</Button>
        <Button size="small" onClick={onClose}>取消</Button>
      </span>
    )
  }

  const renderSortEditor = (
    fieldOptions: { label: string; value: string }[],
    field: string,
    order: 'ASC' | 'DESC',
    onFieldChange: (v: string) => void,
    onOrderChange: (v: 'ASC' | 'DESC') => void,
    onSubmit: () => void,
    onClose: () => void,
  ) => (
    <span className="filter-tag" style={{ gap: 4 }}>
      <Select
        value={field || fieldOptions[0]?.value || ''}
        onChange={onFieldChange}
        size="small"
        style={{ width: 160 }}
        options={fieldOptions}
      />
      <Select
        value={order}
        onChange={onOrderChange}
        size="small"
        style={{ width: 60 }}
        options={sortOrderOptions}
      />
      <Button size="small" type="primary" onClick={onSubmit}>确定</Button>
      <Button size="small" onClick={onClose}>取消</Button>
    </span>
  )

  const hasAny = hasFilter || hasSort || addingFilter || addingSort
  if (!hasAny) return null

  return (
    <div className={styles.filterBar} style={{ borderBottom: '1px solid #eaeaea', fontSize: 12 }}>
      {/* 筛选行 */}
      {(hasFilter || addingFilter) && (
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, padding: '4px 8px' }}>
          {columnFilters && Object.entries(columnFilters).map(([field, filter]) => (
            editingFilter && editingKey === field && !addingFilter ? (
              <React.Fragment key={field}>
                {renderFilterEditor(
                  // 已有其他列过滤的列不再可选，避免改名覆盖掉别人的条件；当前这列自身保留
                  columnFields
                    .filter((f) => f === editingKey || !columnFilters?.[f])
                    .map((f) => ({ label: f, value: f })),
                  handleFilterEditSubmit,
                  cancelFilterEdit,
                )}
              </React.Fragment>
            ) : (
              <span
                key={field}
                className={`filter-tag${filter.disabled ? ' filter-disabled' : ''}`}
                style={{ cursor: 'pointer' }}
                title={filter.disabled ? '已临时禁用，不参与过滤' : undefined}
                onClick={() => {
                  setEditingKey(field)
                  setEditingFilter({ field, operator: filter.operator, value: filter.value })
                }}
              >
                <span className="filter-field">{field}</span>
                <span className="filter-op">{OPERATOR_LABELS[filter.operator] || filter.operator}</span>
                <span className="filter-val" title={filter.value}>{filter.value}</span>
                <Tooltip title={filter.disabled ? '重新启用' : '临时禁用'}>
                  <span
                    className="filter-remove"
                    style={{
                      display: 'inline-flex',
                      fontSize: 11,
                      // 禁用后图标标红（内联样式优先级高于 .filter-remove，hover 也保持红色）
                      ...(filter.disabled ? { color: 'var(--ant-red)' } : {}),
                    }}
                    onClick={(e) => { e.stopPropagation(); onFilterToggle?.(field) }}
                  >
                    {filter.disabled ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                  </span>
                </Tooltip>
                <CloseOutlined
                  className="filter-remove"
                  style={{ fontSize: 10 }}
                  onClick={(e) => { e.stopPropagation(); onFilterRemove?.(field) }}
                />
              </span>
            )
          ))}
          {addingFilter && editingFilter && renderFilterEditor(
            unfilteredFields.map((f) => ({ label: f, value: f })),
            handleAddFilterSubmit,
            () => { setAddingFilter(false); setEditingFilter(null) },
          )}
          {!addingFilter && unfilteredFields.length > 0 && (
            <Button
              size="small"
              type="text"
              icon={<PlusOutlined />}
              style={{ fontSize: 11 }}
              onClick={() => {
                setEditingKey(null)
                setAddingFilter(true)
                setEditingFilter({ field: unfilteredFields[0] || '', operator: '=', value: '' })
              }}
            >
              添加过滤
            </Button>
          )}
          {hasFilter && (
            <Button
              size="small"
              type="text"
              icon={<ClearOutlined />}
              style={{ fontSize: 11 }}
              onClick={() => onFilterClear?.()}
            >
              清除过滤
            </Button>
          )}
        </div>
      )}
      {/* 排序行 */}
      {(hasSort || addingSort) && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 4,
          padding: '4px 8px',
          borderTop: hasFilter || addingFilter ? '1px solid #f0f0f0' : undefined,
        }}>
          {sorts.map((sort, index) => (
            editingSortIndex === index ? (
              <React.Fragment key={sort.field}>
                {renderSortEditor(
                  columnFields.map((f) => ({ label: f, value: f })),
                  editingSortField,
                  editingSortOrder,
                  setEditingSortField,
                  setEditingSortOrder,
                  handleEditSortSubmit,
                  () => setEditingSortIndex(null),
                )}
              </React.Fragment>
            ) : (
              <span
                key={sort.field}
                className="filter-tag"
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  setEditingSortField(sort.field)
                  setEditingSortOrder(sort.order)
                  setEditingSortIndex(index)
                }}
              >
                <span className="filter-field">{sort.field}</span>
                <span className="filter-op text-sm">{sort.order === 'ASC' ? '↑' : '↓'}</span>
                <CloseOutlined
                  className="filter-remove"
                  style={{ fontSize: 10 }}
                  onClick={(e) => { e.stopPropagation(); handleRemoveSort(index) }}
                />
              </span>
            )
          ))}
          {addingSort && renderSortEditor(
            unsortedFields.map((f) => ({ label: f, value: f })),
            addingSortField,
            addingSortOrder,
            setAddingSortField,
            setAddingSortOrder,
            handleAddSortSubmit,
            () => { setAddingSort(false); setAddingSortField(''); setAddingSortOrder('ASC') },
          )}
          {hasSort && !addingSort && unsortedFields.length > 0 && (
            <Button
              size="small"
              type="text"
              icon={<PlusOutlined />}
              style={{ fontSize: 11 }}
              onClick={() => {
                setAddingSort(true)
                setAddingSortField(unsortedFields[0] || '')
                setAddingSortOrder('ASC')
              }}
            >
              添加排序
            </Button>
          )}
          {hasSort && (
            <Button
              size="small"
              type="text"
              icon={<ClearOutlined />}
              style={{ fontSize: 11 }}
              onClick={() => onSortChange?.([])}
            >
              清除排序
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/** 工具栏右侧的"添加筛选"按钮 —— 当 filter bar 不显示时仍提供入口 */
export interface AddFilterButtonProps {
  unfilteredFields: string[]
  visible: boolean
  onAdd: (field: string) => void
}

export const AddFilterButton: React.FC<AddFilterButtonProps> = ({ unfilteredFields, visible, onAdd }) => {
  if (!visible || unfilteredFields.length === 0) return null
  return (
    <Tooltip title="添加筛选">
      <Button
        size="small"
        type="text"
        icon={<FilterOutlined />}
        onClick={() => onAdd(unfilteredFields[0])}
      />
    </Tooltip>
  )
}

export default FilterSortBar
