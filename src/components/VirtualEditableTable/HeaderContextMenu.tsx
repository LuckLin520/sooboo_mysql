import React, { useEffect, useRef, useState } from 'react'
import { Menu } from 'antd'
import { ArrowDownOutlined, ArrowUpOutlined, ClearOutlined, EyeInvisibleOutlined, EyeOutlined } from '@ant-design/icons'
import { ColumnFilter, SortItem } from './types'

export interface HeaderContextMenuState {
  field: string
  x: number
  y: number
}

export interface HeaderContextMenuProps {
  state: HeaderContextMenuState | null
  onClose: () => void
  sorts: SortItem[]
  columnFilters?: Record<string, ColumnFilter>
  onSortChange?: (sorts: SortItem[]) => void
  onFilterApply?: (field: string, operator: string, value: string) => void
  onFilterRemove?: (field: string) => void
  /** 临时禁用 / 重新启用单个过滤条件 */
  onFilterToggle?: (field: string) => void
  /** 跳转到"输入筛选值"流程，由父组件处理 */
  onStartFilter?: (field: string, operator: string, initialValue: string) => void
  /** 生成该字段的 ADD COLUMN SQL */
  onGenerateColumnSql?: (field: string) => void
  /** 是否展示排序/筛选相关菜单项（false 时只保留复制列名/生成SQL） */
  showFilterSort?: boolean
  /** 「设为NULL」可用（列可编辑且允许 NULL）-- 整列（当前页所有行）批量设值 */
  columnSetNullAvailable?: boolean
  /** 「设为空字符」可用（列可编辑且为字符串类型） */
  columnSetEmptyAvailable?: boolean
  /** 整列批量设值回调：value 为 null（设为NULL）或 ''（设为空字符） */
  onSetColumnValue?: (field: string, value: null | '') => void
}

/**
 * 表头右键菜单 —— fixed 定位的浮层 + Menu
 * 支持：复制列名 / Order by / 自定义筛选（=, <>, >, <, LIKE） / 剪贴板快捷
 */
const HeaderContextMenu: React.FC<HeaderContextMenuProps> = ({
  state,
  onClose,
  sorts,
  columnFilters,
  onSortChange,
  onFilterApply,
  onFilterRemove,
  onFilterToggle,
  onStartFilter,
  onGenerateColumnSql,
  showFilterSort = true,
  columnSetNullAvailable,
  columnSetEmptyAvailable,
  onSetColumnValue,
}) => {
  const [clipboardText, setClipboardText] = useState('')
  const overlayRef = useRef<HTMLDivElement>(null)

  // 打开时读取剪贴板（注意：navigator.clipboard.readText 需要文档处于聚焦/已许可状态）
  useEffect(() => {
    if (!state) return
    let cancelled = false
    const read = async () => {
      try {
        const text = await navigator.clipboard.readText()
        if (!cancelled) {
          setClipboardText(text?.trim().slice(0, 200) || '')
        }
      } catch {
        if (!cancelled) setClipboardText('')
      }
    }
    read()
    return () => { cancelled = true }
  }, [state])

  if (!state) return null

  const { field } = state
  const hasCurrentSort = sorts.some((s) => s.field === field)
  const hasCurrentFilter = !!columnFilters?.[field]

  const items: any[] = [
    { key: 'copy-field', label: '复制列名' },
    ...(onGenerateColumnSql ? [{ key: 'gen-sql', label: '生成 SQL' }] : []),
  ]

  // 整列批量设值（当前页所有行），与单元格右键「设为NULL/设为空字符」同语义
  if (onSetColumnValue) {
    const columnSetItems: any[] = []
    if (columnSetNullAvailable) columnSetItems.push({ key: 'set-column-null', label: '设为NULL' })
    if (columnSetEmptyAvailable) columnSetItems.push({ key: 'set-column-empty', label: '设为空字符' })
    if (columnSetItems.length > 0) {
      items.push({ type: 'divider' }, ...columnSetItems)
    }
  }

  if (showFilterSort) {
    items.push(
      { type: 'divider' },
      { key: 'sort-asc', icon: <ArrowUpOutlined />, label: `Order by ${field} ASC` },
      { key: 'sort-desc', icon: <ArrowDownOutlined />, label: `Order by ${field} DESC` },
      { type: 'divider' },
      {
        key: 'custom-group',
        type: 'group' as const,
        label: '自定义',
        children: [
          { key: 'filter-=', label: `${field} = ..` },
          { key: 'filter-<>', label: `${field} <> ..` },
          { key: 'filter->', label: `${field} > ..` },
          { key: 'filter-<', label: `${field} < ..` },
          { key: 'filter-LIKE', label: `${field} LIKE ..` },
        ],
      },
    )
    if (clipboardText) {
      const displayText = clipboardText.length > 30 ? clipboardText.slice(0, 30) + '...' : clipboardText
      items.push(
        { type: 'divider' },
        {
          key: 'clipboard-group',
          type: 'group' as const,
          label: '剪贴板',
          children: [
            { key: 'clipboard-=', label: `${field} = '${displayText}'` },
            { key: 'clipboard-<>', label: `${field} <> '${displayText}'` },
            { key: 'clipboard->', label: `${field} > '${displayText}'` },
            { key: 'clipboard-<', label: `${field} < '${displayText}'` },
            { key: 'clipboard-LIKE%', label: `${field} LIKE '${displayText}%'` },
            { key: 'clipboard-%LIKE', label: `${field} LIKE '%${displayText}'` },
            { key: 'clipboard-%LIKE%', label: `${field} LIKE '%${displayText}%'` },
          ],
        },
      )
    }
    items.push(
      { type: 'divider' },
      ...(hasCurrentFilter ? [{
        key: 'toggle-filter',
        icon: columnFilters?.[field]?.disabled ? <EyeOutlined /> : <EyeInvisibleOutlined />,
        label: `${columnFilters?.[field]?.disabled ? '启用' : '禁用'}过滤 ${field}`,
      }] : []),
      {
        key: 'clear',
        icon: <ClearOutlined />,
        label: '移除排序/过滤',
        disabled: !hasCurrentSort && !hasCurrentFilter,
      },
    )
  }

  const handleClick = ({ key }: { key: string }) => {
    if (key === 'copy-field') {
      navigator.clipboard.writeText(field)
    } else if (key === 'gen-sql') {
      onGenerateColumnSql?.(field)
    } else if (key === 'set-column-null') {
      onSetColumnValue?.(field, null)
    } else if (key === 'set-column-empty') {
      onSetColumnValue?.(field, '')
    } else if (key === 'sort-asc' || key === 'sort-desc') {
      const order = key === 'sort-asc' ? 'ASC' : 'DESC'
      const existing = sorts.find((s) => s.field === field)
      if (existing) {
        onSortChange?.(sorts.map((s) => s.field === field ? { ...s, order } : s))
      } else {
        onSortChange?.([...sorts, { field, order }])
      }
    } else if (key.startsWith('filter-')) {
      const rawOp = key.replace('filter-', '')
      // 自定义筛选：进入输入流程
      if (rawOp === 'LIKE%') {
        onStartFilter?.(field, 'LIKE', '%')
      } else if (rawOp === '%LIKE') {
        onStartFilter?.(field, 'LIKE', '%')
      } else if (rawOp === '%LIKE%') {
        onStartFilter?.(field, 'LIKE', '%%')
      } else {
        onStartFilter?.(field, rawOp, '')
      }
    } else if (key.startsWith('clipboard-')) {
      const rawOp = key.replace('clipboard-', '')
      if (rawOp === 'LIKE%') {
        onFilterApply?.(field, 'LIKE', clipboardText + '%')
      } else if (rawOp === '%LIKE') {
        onFilterApply?.(field, 'LIKE', '%' + clipboardText)
      } else if (rawOp === '%LIKE%') {
        onFilterApply?.(field, 'LIKE', '%' + clipboardText + '%')
      } else {
        onFilterApply?.(field, rawOp, clipboardText)
      }
    } else if (key === 'toggle-filter') {
      onFilterToggle?.(field)
    } else if (key === 'clear') {
      if (hasCurrentSort) onSortChange?.(sorts.filter((s) => s.field !== field))
      if (hasCurrentFilter) onFilterRemove?.(field)
    }
    onClose()
  }

  return (
    <div
      ref={overlayRef}
      style={{ position: 'fixed', inset: 0, zIndex: 9999 }}
      onClick={onClose}
      onContextMenu={(e) => {
        // 在覆盖层上再次右键 —— 关闭菜单（让浏览器默认右键也不出现）
        e.preventDefault()
        onClose()
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: state.x,
          top: state.y,
          background: '#fff',
          borderRadius: 8,
          boxShadow:
            '0 6px 16px 0 rgba(0,0,0,.08), 0 3px 6px -4px rgba(0,0,0,.12), 0 9px 28px 8px rgba(0,0,0,.05)',
        }}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
      >
        <Menu items={items} onClick={handleClick} style={{ borderInlineEnd: 'none' }} />
      </div>
    </div>
  )
}

export default HeaderContextMenu
