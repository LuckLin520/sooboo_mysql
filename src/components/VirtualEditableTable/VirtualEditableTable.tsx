import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Checkbox, Dropdown, Empty, Input, Pagination, Popconfirm, Select, Spin, Tooltip } from 'antd'
import {
  ArrowDownOutlined, ArrowUpOutlined, CheckOutlined, FilterOutlined,
  LeftOutlined, MinusOutlined, PlusOutlined, ReloadOutlined, RightOutlined,
  VerticalAlignBottomOutlined, VerticalAlignTopOutlined,
} from '@ant-design/icons'
import { createStyles } from 'antd-style'
import VirtualGrid from './VirtualGrid'
import VirtualCell from './VirtualCell'
import { CellSelection, InternalColumn, VirtualEditableTableProps } from './types'
import { formatCellValue, validateValue } from '@/utils/cellEditUtils'
import { useEditTracker } from './useEditTracker'
import FilterSortBar, { AddFilterButton } from './FilterSortBar'
import HeaderContextMenu, { HeaderContextMenuState } from './HeaderContextMenu'
import SqlPreviewModal from './SqlPreviewModal'
import { extractAddColumnSql, generateInsertRowSql } from './sqlGenerators'
import dbService from '@/services/MysqlService'
import messageService from '@/services/messageService'
import modalService from '@/services/ModalService'
import PageSearchControl from '../PageSearch'
import { usePageSearch } from '@/hooks/usePageSearch'

const DEFAULT_COL_WIDTH = 150
const ROW_HEIGHT = 20
const LEADING_COL_WIDTH = 32
/** 预估行数超过此阈值时，跳最后一页需气泡确认（避免对超大表精确 COUNT 拖慢） */
const ESTIMATED_ROW_THRESHOLD = 2_000_000

/** 字符串基类型集合 -- Delete 批量清空时，非空字符串列回落「设为空字符」（与 VirtualCell 的设值菜单同语义） */
const STRING_BASE_TYPES = new Set([
  'char', 'varchar',
  'tinytext', 'text', 'mediumtext', 'longtext',
  'binary', 'varbinary',
  'tinyblob', 'blob', 'mediumblob', 'longblob',
  'enum', 'set', 'json',
])

/**
 * 解析剪贴板 TSV 文本为二维网格（Excel/本表复制格式：行内 \t、行间 \n）。
 * Excel 复制时对内含 \t / \n / 引号的单元格会用引号包裹并把内部引号翻倍，这里做对应反转义。
 */
const parseClipboardGrid = (text: string): string[][] => {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  return normalized.split('\n').map((line) => line.split('\t').map((cell) => {
    if (cell.length >= 2 && cell.startsWith('"') && cell.endsWith('"') && cell.includes('""')) {
      return cell.slice(1, -1).replace(/""/g, '"')
    }
    return cell
  }))
}

interface PasteError {
  rowLabel: string
  field: string
  value: string | null
  reason: string
}

/** 粘贴校验失败弹窗 -- 与 useEditTracker.handleSave 的校验失败表格保持一致的样式 */
const showPasteErrors = (errors: PasteError[]) => {
  const formatValue = (v: string | null) => {
    if (v === null || v === undefined) return <span style={{ color: '#999' }}>NULL</span>
    const s = formatCellValue(v)
    return s.length > 40 ? s.slice(0, 40) + '…' : s
  }
  const thStyle: React.CSSProperties = {
    padding: '6px 8px', textAlign: 'left', background: '#fafafa',
    borderBottom: '1px solid #f0f0f0', fontWeight: 500, fontSize: 12, whiteSpace: 'nowrap',
  }
  const tdStyle: React.CSSProperties = {
    padding: '6px 8px', borderBottom: '1px solid #f5f5f5',
    fontSize: 12, verticalAlign: 'top', wordBreak: 'break-all',
  }
  modalService.error({
    title: `粘贴已取消：${errors.length} 个单元格不兼容`,
    width: 640,
    content: (
      <div style={{ maxHeight: 380, overflow: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
          <colgroup>
            <col style={{ width: 110 }} />
            <col style={{ width: 140 }} />
            <col style={{ width: 140 }} />
            <col />
          </colgroup>
          <thead>
            <tr>
              <th style={thStyle}>位置</th>
              <th style={thStyle}>列</th>
              <th style={thStyle}>粘贴值</th>
              <th style={thStyle}>原因</th>
            </tr>
          </thead>
          <tbody>
            {errors.map((e, i) => (
              <tr key={i}>
                <td style={tdStyle}>{e.rowLabel}</td>
                <td style={{ ...tdStyle, fontFamily: 'monospace' }}>{e.field}</td>
                <td style={{ ...tdStyle, fontFamily: 'monospace' }}>{formatValue(e.value)}</td>
                <td style={{ ...tdStyle, color: '#ff4d4f' }}>{e.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
  })
}

const useStyle = createStyles(({ css }) => ({
  root: css`
    .vg-row {
      &:hover {
        background: var(--ant-color-fill-secondary);
      }
    }
    .vg-row-stripe {
      background: #f5f7fa;
    }
    .vg-row-selected {
      background: var(--ant-control-item-bg-active)!important;
    }
    .vg-row-selected:hover {
      background: var(--ant-control-item-bg-active-hover)!important;
    }
    .vg-row-added {
      background: color-mix(in srgb, var(--ant-color-primary) 40%, transparent) !important;
    }
    .vg-leading-cell {
      background: #fafafa;
      &:hover {
        background: var(--ant-color-fill-secondary) !important;
      }
      .ant-checkbox-wrapper {
        cursor: default !important;
        .ant-checkbox {
          width: 100%;
          height: 100%;
          border-radius: 0;
          cursor: default;
        }
        .ant-checkbox-input {
          width: 100%;
          height: 100%;
          cursor: default;
        }
        .ant-checkbox-inner {
          width: 100%;
          height: 100%;
          border-radius: 0;
          cursor: default;
        }
      }
    }
  `,
  actionBar: css`
    .save_btn:not(:disabled) {
      color: var(--ant-orange) !important;
    }
    .add_btn:not(:disabled) {
      color: var(--ant-color-primary) !important;
    }
    .delete_btn:not(:disabled) {
      color: var(--ant-red) !important;
    }
    .refresh_btn:not(:disabled) {
      color: var(--ant-blue) !important;
    }
  `,
}))

/**
 * VirtualEditableTable —— 基于 react-virtual 的高性能可编辑表格
 * 替代原 EditableTable，支持行列双向虚拟滚动，万行不卡。
 *
 * Step 7: 完成排序/筛选 bar + 表头右键菜单。下一步替换调用点（Step 8）。
 */
const VirtualEditableTable: React.FC<VirtualEditableTableProps> = ({
  dataSourceId,
  databaseName,
  tableName,
  columns,
  data,
  setData,
  columnMetaMap = {},
  primaryKeyColumns = [],
  editableFields,
  onRefresh,
  loading = false,
  pagination,
  rowClassName: externalRowClassName,
  className,
  readOnly = false,
  skipLastPageEstimate = false,
  showFilterSort = true,
  sorts = [],
  columnFilters,
  onSortChange,
  onFilterApply,
  onFilterRemove,
  onFilterClear,
  onFilterToggle,
  showSearch = false,
  searchFocusToken,
}) => {
  const { styles } = useStyle()
  const isEditable = !!tableName && !readOnly
  // 表格根节点 -- 键盘交互（Ctrl+C/V、直接键入、Delete）以「焦点在表格内」为前提
  const tableRootRef = useRef<HTMLDivElement>(null)

  // ---- 列定义 ----
  // 表头标题需要带排序/筛选图标 —— 通过 titleNode 注入
  const titleNodeMap = useMemo(() => {
    const map: Record<string, React.ReactNode> = {}
    const sortMap = new Map(sorts.map((s) => [s.field, s.order]))
    const filterFields = new Set(Object.keys(columnFilters || {}))
    const allFields = new Set<string>([...sortMap.keys(), ...filterFields])
    for (const f of allFields) {
      const order = sortMap.get(f)
      const filtered = filterFields.has(f)
      // 禁用的过滤条件表头图标置灰，与 FilterSortBar 的 tag 置灰对应
      const filterDisabled = !!columnFilters?.[f]?.disabled
      map[f] = (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
          {f}
          {order === 'ASC' && <ArrowUpOutlined style={{ fontSize: 10, color: 'var(--ant-color-primary)' }} />}
          {order === 'DESC' && <ArrowDownOutlined style={{ fontSize: 10, color: 'var(--ant-color-primary)' }} />}
          {filtered && <FilterOutlined style={{ fontSize: 10, color: filterDisabled ? 'var(--ant-color-text-quaternary)' : 'var(--ant-color-primary)' }} />}
        </span>
      )
    }
    return map
  }, [sorts, columnFilters])

  const internalColumns: InternalColumn[] = useMemo(() => {
    return columns
      .map((col: any) => {
        const field = col.dataIndex as string | undefined
        if (!field) return null
        const meta = columnMetaMap[field]
        const editable = isEditable && (!editableFields || editableFields.has(field))
        const isAutoIncrement = !!(meta?.Extra && meta.Extra.includes('auto_increment'))
        const hasDefault = !!meta && meta.Default !== null && meta.Default !== undefined
        return {
          key: col.key ?? field,
          field,
          title: typeof col.title === 'string' ? col.title : field,
          titleNode: titleNodeMap[field],
          width: typeof col.width === 'number' ? col.width : DEFAULT_COL_WIDTH,
          editable,
          columnType: meta?.Type ?? '',
          // meta.Null === 'YES' 表示允许 NULL；缺失元数据时按允许处理
          nullable: meta ? meta.Null !== 'NO' : true,
          // auto_increment 或有默认值 —— 新增行可设 NULL 让 DB 自动填
          autoFillable: isAutoIncrement || hasDefault,
        } as InternalColumn
      })
      .filter(Boolean) as InternalColumn[]
  }, [columns, columnMetaMap, editableFields, isEditable, titleNodeMap])

  const columnFields = useMemo(
    () => internalColumns.map((c) => c.field),
    [internalColumns],
  )

  // ---- 页内搜索（仅当前页 data） ----
  const getSearchCellText = useCallback((value: unknown, field: string) => (
    value === null || value === undefined
      ? 'NULL'
      : formatCellValue(value, columnMetaMap[field]?.Type)
  ), [columnMetaMap])

  const pageSearch = usePageSearch(data, columnFields, {
    getText: getSearchCellText,
    // 翻页 / 切换表后关闭搜索，避免结果指向旧数据
    resetKey: `${dataSourceId}|${databaseName}|${tableName}|${pagination?.current ?? ''}|${pagination?.pageSize ?? ''}`,
  })
  const {
    open: pageSearchOpen,
    openSearch: openPageSearch,
    closeSearch: closePageSearch,
  } = pageSearch

  // 外部（表详情 Ctrl+F）请求打开/重新聚焦搜索框
  useEffect(() => {
    if (!showSearch || !searchFocusToken) return
    openPageSearch()
  }, [showSearch, searchFocusToken, openPageSearch])

  // Esc 关闭搜索：焦点在单元格编辑器内时交给编辑器自身处理（取消编辑）
  useEffect(() => {
    if (!pageSearchOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const active = document.activeElement as HTMLElement | null
      if (active && (
        active.tagName === 'INPUT'
        || active.tagName === 'TEXTAREA'
        || active.isContentEditable
      )) return
      e.preventDefault()
      closePageSearch()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [pageSearchOpen, closePageSearch])

  const fieldColumnIndex = useMemo(() => {
    const map = new Map<string, number>()
    internalColumns.forEach((c, i) => map.set(c.field, i))
    return map
  }, [internalColumns])

  const searchMatchCells = useMemo(() => {
    const result: { row: number; col: number }[] = []
    for (const m of pageSearch.matches) {
      const col = fieldColumnIndex.get(m.field)
      if (col != null) result.push({ row: m.row, col })
    }
    return result
  }, [pageSearch.matches, fieldColumnIndex])

  const activeSearchCell = useMemo(() => {
    if (!pageSearch.activeMatch) return null
    const col = fieldColumnIndex.get(pageSearch.activeMatch.field)
    return col == null ? null : { row: pageSearch.activeMatch.row, col }
  }, [pageSearch.activeMatch, fieldColumnIndex])

  // ---- 编辑追踪 ----
  const {
    addedRowKeys,
    deletedRowKeys,
    selectedRowKeys,
    setSelectedRowKeys,
    hasChanges,
    dataRevision,
    internalEditVersion,
    handleCellSave,
    handleAddRow,
    handleDeleteRows,
    handleSave,
    handleRefresh,
  } = useEditTracker({
    dataSourceId,
    databaseName,
    tableName,
    data,
    setData,
    columnFields,
    columnMetaMap,
    primaryKeyColumns,
    onRefresh,
  })

  // 添加新行后滚动到底部
  const gridContainerRef = useRef<HTMLDivElement>(null)
  const onAddRow = useCallback(() => {
    handleAddRow()
    requestAnimationFrame(() => {
      const scrollEl = gridContainerRef.current?.querySelector<HTMLDivElement>('.vg-scroll')
      if (scrollEl) {
        scrollEl.scrollTo({ top: scrollEl.scrollHeight, behavior: 'smooth' })
      }
    })
  }, [handleAddRow])

  // ---- 列宽 override ----
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({})

  useEffect(() => {
    setColumnWidths((prev) => {
      const validFields = new Set(internalColumns.map(c => c.field))
      const next: Record<string, number> = {}
      let changed = false
      for (const f of Object.keys(prev)) {
        if (validFields.has(f)) {
          next[f] = prev[f]
        } else {
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [internalColumns])

  const handleColumnWidthChange = useCallback((field: string, width: number) => {
    setColumnWidths((prev) => ({ ...prev, [field]: width }))
  }, [])

  // ---- 校验 ----
  const validate = useCallback((dataIndex: string, val: any, isNewRow: boolean) => {
    return validateValue(dataIndex, val, columnMetaMap, { isNewRow })
  }, [columnMetaMap])

  // ---- 单元格矩形选区（与行选择 selectedRowKeys 解耦，用于复制/批量设值）----
  const [cellSelection, setCellSelection] = useState<CellSelection | null>(null)
  // ctrl+click 附加的不连续 cell（key: "row:col"），与主矩形选区并存，复制/批量设值一并生效
  const [extraCells, setExtraCells] = useState<Set<string>>(new Set())
  const extraCellsRef = useRef(extraCells)
  extraCellsRef.current = extraCells
  // 最后一次单击/ctrl+点击的格 -- shift 连续选择的锚点
  const lastClickRef = useRef<{ row: number; col: number } | null>(null)
  // 当前 shift 范围已并入的 cells（再次 shift 时先移除旧范围再加新范围，锚点不变）
  const shiftRangeRef = useRef<{ cells: Set<string> } | null>(null)

  const handleCellSelectionStart = useCallback((colIndex: number, rowIndex: number) => {
    setCellSelection({ startRow: rowIndex, endRow: rowIndex, startCol: colIndex, endCol: colIndex })
    setExtraCells(new Set()) // 新选区从零开始
    shiftRangeRef.current = null
    lastClickRef.current = { row: rowIndex, col: colIndex }
  }, [])

  const handleCellSelectionExtend = useCallback((rowIndex: number, colIndex: number) => {
    setCellSelection((prev) => (prev ? { ...prev, endRow: rowIndex, endCol: colIndex } : prev))
  }, [])

  // ctrl+点击：切换该 cell 加入/移出附加选区；无选区时回落为普通单格选择。
  // 锚点同步移动到该格 -- 后续 shift 从这里开始
  const handleCellSelectionToggle = useCallback((colIndex: number, rowIndex: number) => {
    setCellSelection((prev) => (prev ?? { startRow: rowIndex, endRow: rowIndex, startCol: colIndex, endCol: colIndex }))
    setExtraCells((prev) => {
      const key = `${rowIndex}:${colIndex}`
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    lastClickRef.current = { row: rowIndex, col: colIndex }
  }, [])

  // shift+点击/拖拽：以最后一次单击或 ctrl+点击的格为锚点，把锚点到目标的连续矩形并入选区。
  // 同一锚点再次 shift 时替换上一次的 shift 范围（移旧加新），之前的普通选区/ctrl 格保留
  const handleCellSelectionShiftRange = useCallback((rowIndex: number, colIndex: number) => {
    const anchor = lastClickRef.current
      ?? (cellSelectionRef.current
        ? { row: cellSelectionRef.current.startRow, col: cellSelectionRef.current.startCol }
        : null)
    if (!anchor) {
      setCellSelection({ startRow: rowIndex, endRow: rowIndex, startCol: colIndex, endCol: colIndex })
      return
    }
    const cells = new Set<string>()
    const r0 = Math.min(anchor.row, rowIndex)
    const r1 = Math.max(anchor.row, rowIndex)
    const c0 = Math.min(anchor.col, colIndex)
    const c1 = Math.max(anchor.col, colIndex)
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) cells.add(`${r}:${c}`)
    }
    setExtraCells((prev) => {
      const next = new Set(prev)
      if (shiftRangeRef.current) {
        for (const k of shiftRangeRef.current.cells) next.delete(k)
      }
      for (const k of cells) next.add(k)
      return next
    })
    shiftRangeRef.current = { cells }
  }, [])

  const handleHeaderCellClick = useCallback((colIndex: number) => {
    if (data.length === 0) return
    setCellSelection({ startRow: 0, endRow: data.length - 1, startCol: colIndex, endCol: colIndex })
    setExtraCells(new Set())
    shiftRangeRef.current = null
    lastClickRef.current = { row: 0, col: colIndex }
  }, [data.length])

  // 选区动作（批量复制/批量设值）：用 ref 持最新 state/data/columns，回调引用稳定，
  // 点击菜单时动态判断选区，不受渲染时序影响
  const cellSelectionRef = useRef(cellSelection)
  cellSelectionRef.current = cellSelection
  const dataRef = useRef(data)
  dataRef.current = data
  const internalColumnsRef = useRef(internalColumns)
  internalColumnsRef.current = internalColumns

  // ---- 选区粘贴（Ctrl+V / 右键「粘贴到选区」）：形状严格匹配 + 单值填充；格式不兼容整体取消 ----
  const doPasteSelection = useCallback(async (): Promise<boolean> => {
    const sel = cellSelectionRef.current
    if (!sel || !isEditable) return false
    const cols = internalColumnsRef.current
    const rows = dataRef.current
    const minR = Math.min(sel.startRow, sel.endRow)
    const maxR = Math.max(sel.startRow, sel.endRow)
    const minC = Math.min(sel.startCol, sel.endCol)
    const maxC = Math.max(sel.startCol, sel.endCol)
    const selRows = maxR - minR + 1
    const selCols = maxC - minC + 1

    let text = ''
    try {
      // Electron 下优先走主进程 IPC（clipboard 模块）；navigator.clipboard.readText
      // 在渲染层受 clipboard-read 权限限制可能被拒/挂起，仅作无 IPC 环境的兜底
      if (window.ipcRenderer) {
        text = await window.ipcRenderer.invoke('clipboard:readText')
      } else {
        text = await navigator.clipboard.readText()
      }
    } catch {
      messageService.error('读取剪贴板失败')
      return true
    }
    if (!text) {
      messageService.warning('剪贴板为空')
      return true
    }
    const grid = parseClipboardGrid(text)
    const gRows = grid.length
    const gCols = Math.max(...grid.map((r) => r.length))

    // 形状校验：
    //  - 行列完全一致 -> 逐格粘贴
    //  - 剪贴板为单个值、选区多格 -> 单值填充整个选区（Excel 行为）
    //  - 选区为单个单元格、剪贴板多格 -> 全部内容（保留 \t / \n）合成一个值粘入该格
    //  - 剪贴板单行、选区多行且列数一致 -> 该行值重复填充每一行
    const singleCellSel = selRows === 1 && selCols === 1
    const exact = gRows === selRows && gCols === selCols
    const singleFill = !singleCellSel && gRows === 1 && gCols === 1
    const intoSingleCell = singleCellSel && !exact
    const rowFill = selRows > 1 && gRows === 1 && gCols === selCols
    if (!exact && !singleFill && !intoSingleCell && !rowFill) {
      messageService.error(`剪贴板内容为 ${gRows} 行 × ${gCols} 列，与选区 ${selRows} 行 × ${selCols} 列不一致`)
      return true
    }

    // 与复制输出对应："NULL" 字面量粘贴为 null
    const toValue = (s: string) => (s === 'NULL' ? null : s)
    const joinedText = intoSingleCell ? grid.map((r) => r.join('\t')).join('\n') : ''
    const cellAt = (i: number, j: number) => (singleFill ? grid[0][0] : (intoSingleCell ? joinedText : (rowFill ? (grid[0][j] ?? '') : (grid[i][j] ?? ''))))

    // 先整体校验（可编辑性 + 列类型格式），任一非法则取消整个粘贴
    const errors: PasteError[] = []
    for (let i = 0; i < selRows; i++) {
      const row = rows[minR + i]
      if (!row) continue
      const isNewRow = String(row._SOOBOO_INDEX_KEY).startsWith('_NEW_')
      for (let j = 0; j < selCols; j++) {
        const col = cols[minC + j]
        if (!col) continue
        const val = toValue(cellAt(i, j))
        if (!col.editable) {
          errors.push({ rowLabel: `第 ${minR + i + 1} 行`, field: col.field, value: val, reason: '列不可编辑' })
          continue
        }
        const err = validate(col.field, val, isNewRow)
        if (err) errors.push({ rowLabel: `第 ${minR + i + 1} 行`, field: col.field, value: val, reason: err })
      }
    }
    if (errors.length > 0) {
      showPasteErrors(errors)
      return true
    }

    // 全部合法 -- 逐格写入（handleCellSave 会同步记 cellChanges；未变的值在保存时会被过滤）
    for (let i = 0; i < selRows; i++) {
      const row = rows[minR + i]
      if (!row) continue
      for (let j = 0; j < selCols; j++) {
        const col = cols[minC + j]
        if (!col || !col.editable) continue
        handleCellSave(row, col.field, toValue(cellAt(i, j)))
      }
    }
    if (intoSingleCell) {
      messageService.success(`剪贴板 ${gRows} 行 × ${gCols} 列已合并为一个值粘入当前单元格`)
    } else if (rowFill) {
      messageService.success(`剪贴板单行已重复填充 ${selRows} 行 × ${selCols} 列（未保存）`)
    } else {
      messageService.success(`已粘贴 ${selRows} 行 × ${selCols} 列（未保存）`)
    }
    return true
  }, [isEditable, validate, handleCellSave])

  // ---- 单列多行选区批量编辑（直接键入触发，不经剪贴板）----
  // 编辑锚定在开启时的选区快照上：编辑中点到别处选区变化也不影响提交目标
  const [selectionEdit, setSelectionEdit] = useState<{
    minR: number
    maxR: number
    colIndex: number
    value: string
    error: string | null
  } | null>(null)
  const selectionEditRef = useRef(selectionEdit)
  selectionEditRef.current = selectionEdit

  const startSelectionEdit = useCallback((initial: string) => {
    const sel = cellSelectionRef.current
    if (!sel || !isEditable) return
    const colIndex = sel.startCol // 仅单列选区可触发
    const col = internalColumnsRef.current[colIndex]
    if (!col) return
    setSelectionEdit({
      minR: Math.min(sel.startRow, sel.endRow),
      maxR: Math.max(sel.startRow, sel.endRow),
      colIndex,
      value: initial,
      error: validate(col.field, initial, false),
    })
  }, [isEditable, validate])

  // 应用到选区所有行 + 附加 cells（含失焦强制提交：非法值也写入并标红，与单格编辑语义一致）
  const applySelectionEdit = useCallback(() => {
    const ed = selectionEditRef.current
    if (!ed) return
    setSelectionEdit(null)
    const col = internalColumnsRef.current[ed.colIndex]
    if (!col) return
    const rows = dataRef.current
    let count = 0
    for (let i = ed.minR; i <= ed.maxR; i++) {
      const row = rows[i]
      if (row) {
        handleCellSave(row, col.field, ed.value)
        count++
      }
    }
    for (const key of extraCellsRef.current) {
      const [r, c] = key.split(':').map(Number)
      const ec = internalColumnsRef.current[c]
      const row = rows[r]
      if (ec?.editable && row) {
        handleCellSave(row, ec.field, ed.value)
        count++
      }
    }
    messageService.success(`已修改 ${count} 处（未保存）`)
  }, [handleCellSave])

  // Enter 提交：类型校验失败保持编辑态（红色标记），改对再提交。
  // 值需通过主列 + 所有附加 cells 所在列的校验
  const submitSelectionEdit = useCallback(() => {
    const ed = selectionEditRef.current
    if (!ed) return
    const cols = internalColumnsRef.current
    const colIndexes = new Set<number>([ed.colIndex])
    for (const key of extraCellsRef.current) {
      colIndexes.add(Number(key.split(':')[1]))
    }
    for (const ci of colIndexes) {
      const c = cols[ci]
      if (!c) continue
      const err = validate(c.field, ed.value, false)
      if (err) {
        setSelectionEdit({ ...ed, error: err })
        return
      }
    }
    applySelectionEdit()
  }, [validate, applySelectionEdit])

  const handleSelectionEditChange = useCallback((value: string) => {
    setSelectionEdit((prev) => {
      if (!prev) return prev
      const col = internalColumnsRef.current[prev.colIndex]
      return { ...prev, value, error: col ? validate(col.field, value, false) : null }
    })
  }, [validate])

  const cancelSelectionEdit = useCallback(() => setSelectionEdit(null), [])

  // ---- Tab 导航：提交后跳到相邻可编辑 cell 并自动进入编辑态 ----
  // token 递增触发目标 VirtualCell 的 editRequest effect；row/field 定位目标 cell
  const pendingEditTokenRef = useRef(0)
  const [pendingEdit, setPendingEdit] = useState<{ row: number; field: string; token: number } | null>(null)
  // 令牌送达目标 cell 后即清空（宏任务）-- 避免虚拟滚动卸载重挂载时残留令牌
  // 再次触发进入编辑（日期/时间格表现为弹层自动弹出）
  useEffect(() => {
    if (!pendingEdit) return
    const t = setTimeout(() => setPendingEdit(null), 0)
    return () => clearTimeout(t)
  }, [pendingEdit])

  // 移动到相邻可编辑 cell（Tab=next / Shift+Tab=prev），行尾换到下一行行首、行首回上一行行尾，
  // 数据边界外停止；同时把选区切换到目标 cell
  const moveEditTo = useCallback((row: number, colIndex: number, dir: 'next' | 'prev') => {
    const cols = internalColumnsRef.current
    const rows = dataRef.current
    if (cols.length === 0) return
    let r = row
    let c = colIndex
    for (;;) {
      c += dir === 'next' ? 1 : -1
      if (c >= cols.length) { c = 0; r++ }
      else if (c < 0) { c = cols.length - 1; r-- }
      if (r < 0 || r >= rows.length) return
      if (cols[c]?.editable) break
    }
    const field = cols[c]?.field
    if (!field) return
    setCellSelection({ startRow: r, endRow: r, startCol: c, endCol: c })
    setExtraCells(new Set())
    pendingEditTokenRef.current += 1
    setPendingEdit({ row: r, field, token: pendingEditTokenRef.current })
  }, [])

  // VirtualCell 编辑器 Tab：提交后导航
  const handleCellEditNavigate = useCallback((rowIndex: number, field: string, dir: 'next' | 'prev') => {
    const c = internalColumnsRef.current.findIndex((col) => col.field === field)
    if (c < 0) return
    moveEditTo(rowIndex, c, dir)
  }, [moveEditTo])

  // 批量编辑框 Tab：强制提交（与失焦同语义）后从选区首格导航
  const handleSelectionEditNavigate = useCallback((dir: 'next' | 'prev') => {
    const ed = selectionEditRef.current
    if (!ed) return
    applySelectionEdit()
    moveEditTo(ed.minR, ed.colIndex, dir)
  }, [applySelectionEdit, moveEditTo])

  const handleSelectionAction = useCallback((action: 'copy' | 'null' | 'empty' | 'paste', rowIndex: number, field: string): boolean => {
    // paste: always targets the primary selection rect (single cell = paste into it);
    // additional disjoined cells (ctrl+click) block paste for now
    if (action === 'paste') {
      if (extraCellsRef.current.size > 0) {
        messageService.error('选区包含不连续单元格（ctrl+点击），暂不支持粘贴')
        return true
      }
      void doPasteSelection()
      return true
    }
    const sel = cellSelectionRef.current
    const extras = extraCellsRef.current
    const cols = internalColumnsRef.current
    const colIdx = cols.findIndex((c) => c.field === field)
    const primaryMulti = !!sel && (sel.startRow !== sel.endRow || sel.startCol !== sel.endCol)
    // no multi-cell scope (primary rect + extras) -> fall back to single-cell logic
    if (!primaryMulti && extras.size === 0) return false
    // right-click position must be inside the primary rect or be one of the extra cells
    const inPrimary = !!sel && colIdx >= 0
      && rowIndex >= Math.min(sel.startRow, sel.endRow) && rowIndex <= Math.max(sel.startRow, sel.endRow)
      && colIdx >= Math.min(sel.startCol, sel.endCol) && colIdx <= Math.max(sel.startCol, sel.endCol)
    const isExtra = colIdx >= 0 && extras.has(`${rowIndex}:${colIdx}`)
    if (!inPrimary && !isExtra) return false

    // extras sorted by row then col, applied after the primary rect (visual order)
    const extraList = [...extras].map((k) => k.split(':').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]) as [number, number][]
    const rows = dataRef.current

    if (action === 'copy') {
      // 行内 \t、行间 \n -- Excel/剪贴板互操作约定；NULL 出字面 "NULL"。
      // 附加 cells 各自成行，拼接在主矩形之后
      const parts: string[] = []
      if (sel) {
        const minR = Math.min(sel.startRow, sel.endRow)
        const maxR = Math.max(sel.startRow, sel.endRow)
        const minC = Math.min(sel.startCol, sel.endCol)
        const maxC = Math.max(sel.startCol, sel.endCol)
        for (let i = minR; i <= maxR; i++) {
          const row = rows[i]
          if (!row) { parts.push(new Array(maxC - minC + 1).fill('').join('\t')); continue }
          const cells: string[] = []
          for (let c = minC; c <= maxC; c++) {
            const col = cols[c]
            const v = col ? row[col.field] : undefined
            cells.push(v === null || v === undefined ? 'NULL' : formatCellValue(v, col?.columnType))
          }
          parts.push(cells.join('\t'))
        }
      }
      for (const [r, c] of extraList) {
        const col = cols[c]
        const row = rows[r]
        const v = col && row ? row[col.field] : undefined
        parts.push(v === null || v === undefined ? 'NULL' : formatCellValue(v, col?.columnType))
      }
      navigator.clipboard.writeText(parts.join('\n'))
    } else {
      // 批量设 NULL / 空字符：主矩形仅单列时应用其行 + 附加 cells（按各自列）；
      // 多列主选区不批量设值（菜单项已隐藏，此处兜底回落单 cell）
      const value = action === 'null' ? null : ''
      if (sel && sel.startCol === sel.endCol) {
        const minR = Math.min(sel.startRow, sel.endRow)
        const maxR = Math.max(sel.startRow, sel.endRow)
        const col = cols[sel.startCol]
        if (col) {
          for (let i = minR; i <= maxR; i++) {
            const row = rows[i]
            if (row) handleCellSave(row, col.field, value)
          }
        }
      } else if (sel) {
        return false
      }
      for (const [r, c] of extraList) {
        const col = cols[c]
        const row = rows[r]
        if (col && row) handleCellSave(row, col.field, value)
      }
    }
    return true
  }, [handleCellSave, doPasteSelection])
  // 选区是否跨列 -- 多列选区下隐藏「设为NULL/设为空字符」菜单项（批量设值仅支持单列），复制保留。
  // 用布尔派生而非 cellSelection 本身作 renderCell 依赖，避免拖拽中频繁重建 renderCell
  const multiColSelection = useMemo(() => {
    // extras outside the primary single column also count as multi-column
    if (!cellSelection) return false
    if (cellSelection.startCol !== cellSelection.endCol) return true
    const c = cellSelection.startCol
    for (const key of extraCells) {
      if (Number(key.split(':')[1]) !== c) return true
    }
    return false
  }, [cellSelection, extraCells])

  // 附加 cells 转 VirtualGrid 高亮用数组（仅在集合变化时重建）
  const extraCellsArray = useMemo(
    () => [...extraCells].map((k) => {
      const [row, col] = k.split(':').map(Number)
      return { row, col }
    }),
    [extraCells],
  )

  // 键盘交互：
  //  - 可打印字符 -> 单列选区（含单个单元格）进入批量编辑（不经剪贴板）
  //  - Delete/Backspace -> 单列选区批量清空（可空列设 NULL，非空字符串列设空字符）
  //  - Ctrl+C 复制选区 / Ctrl+V 粘贴到选区
  // 前提：表格持有焦点（点击 cell/表头时网格容器自动聚焦），焦点在可编辑元素或表格外时不拦截
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (selectionEditRef.current) return // 批量编辑器已打开（Input 聚焦），其自身 onKeyDown 接管
      // 表格持有焦点判定：焦点元素在表格根节点内（网格容器/编辑器/分页器等）
      const tableFocused = !!tableRootRef.current && !!tableRootRef.current.contains(document.activeElement)
      const sel = cellSelectionRef.current
      const active = document.activeElement
      const inEditableEl = !!active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || (active as HTMLElement).isContentEditable)
      const hasNativeSelection = !!window.getSelection()?.toString()

      // 直接键入 / 批量清空：仅单列选区（含单格）+ 列可编辑 + 表格持有焦点时响应
      if (!e.ctrlKey && !e.metaKey && !e.altKey && tableFocused
        && sel && sel.startCol === sel.endCol && !inEditableEl && !hasNativeSelection) {
        const col = internalColumnsRef.current[sel.startCol]
        if (col?.editable) {
          if (e.key.length === 1) {
            e.preventDefault()
            startSelectionEdit(e.key)
            return
          }
          if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault()
            const minR = Math.min(sel.startRow, sel.endRow)
            const baseType = (col.columnType.match(/^(\w+)/)?.[1] || '').toLowerCase()
            if (col.nullable) {
              handleSelectionAction('null', minR, col.field)
            } else if (STRING_BASE_TYPES.has(baseType)) {
              handleSelectionAction('empty', minR, col.field)
            } else {
              messageService.warning(`列 \`${col.field}\` 不允许为空且非字符串类型，无法清空`)
            }
            // 附加 cells 按各自列清空（可空设 NULL，非空字符串列设空字符，其余跳过）
            for (const key of extraCellsRef.current) {
              const [r, c] = key.split(':').map(Number)
              const ec = internalColumnsRef.current[c]
              const row = dataRef.current[r]
              if (!ec?.editable || !row) continue
              const b = (ec.columnType.match(/^(\w+)/)?.[1] || '').toLowerCase()
              if (ec.nullable) handleCellSave(row, ec.field, null)
              else if (STRING_BASE_TYPES.has(b)) handleCellSave(row, ec.field, '')
            }
            return
          }
        }
      }

      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key !== 'c' && key !== 'v') return
      if (!sel || !tableFocused) return
      if (inEditableEl || hasNativeSelection) return
      e.preventDefault()
      if (key === 'c') {
        // 单格选区也复制（viewer 已禁用文本选择，原生复制拿不到内容）；多格或有附加 cells 走选区批量复制
        const minR = Math.min(sel.startRow, sel.endRow)
        const minC = Math.min(sel.startCol, sel.endCol)
        if (sel.startRow === sel.endRow && sel.startCol === sel.endCol && extraCellsRef.current.size === 0) {
          const row = dataRef.current[minR]
          const col = internalColumnsRef.current[minC]
          if (row && col) {
            const v = row[col.field]
            navigator.clipboard.writeText(v === null || v === undefined ? 'NULL' : formatCellValue(v, col.columnType))
          }
        } else {
          const field = internalColumnsRef.current[minC]?.field
          if (field) handleSelectionAction('copy', minR, field)
        }
      } else {
        void doPasteSelection()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleSelectionAction, doPasteSelection, startSelectionEdit, handleCellSave])

  // ---- Cell 渲染器 ----
  const renderCell = useCallback((record: any, col: InternalColumn, rowIndex: number) => {
    const isNewRow = String(record._SOOBOO_INDEX_KEY).startsWith('_NEW_')
    return (
      <VirtualCell
        record={record}
        dataIndex={col.field}
        columnType={col.columnType}
        nullable={col.nullable}
        autoFillable={col.autoFillable}
        editable={col.editable}
        isNewRow={isNewRow}
        dataRevision={dataRevision}
        onSave={col.editable ? handleCellSave : undefined}
        validate={col.editable ? validate : undefined}
        rowIndex={rowIndex}
        onSelectionAction={handleSelectionAction}
        multiColSelection={multiColSelection}
        editRequest={pendingEdit && pendingEdit.row === rowIndex && pendingEdit.field === col.field ? pendingEdit.token : undefined}
        onEditNavigate={handleCellEditNavigate}
      />
    )
  }, [handleCellSave, validate, dataRevision, handleSelectionAction, multiColSelection, pendingEdit, handleCellEditNavigate])

  // ---- 行 className ----
  const rowClassName = useCallback((record: any, index: number) => {
    const externalCls = externalRowClassName?.(record, index) ?? ''
    const rowKey = record._SOOBOO_INDEX_KEY
    const isAdded = addedRowKeys.has(rowKey)
    const isSelected = selectedRowKeys.has(rowKey)
    const flags: string[] = []
    // 斑马纹：奇数行加灰底；新增/选中行优先级更高，不加
    if (index % 2 === 1 && !isAdded && !isSelected) {
      flags.push('vg-row-stripe')
    }
    if (isAdded) flags.push('vg-row-added')
    if (isSelected) flags.push('vg-row-selected')
    return [externalCls, ...flags].filter(Boolean).join(' ')
  }, [externalRowClassName, addedRowKeys, selectedRowKeys])

  // ---- 行选择 ----
  const allSelected = useMemo(() => {
    return data.length > 0 && data.every((r) => selectedRowKeys.has(r._SOOBOO_INDEX_KEY))
  }, [data, selectedRowKeys])
  const someSelected = useMemo(() => {
    return selectedRowKeys.size > 0 && !allSelected
  }, [selectedRowKeys, allSelected])

  const toggleAll = useCallback(() => {
    if (allSelected) {
      setSelectedRowKeys(new Set())
    } else {
      setSelectedRowKeys(new Set(data.map((r) => r._SOOBOO_INDEX_KEY)))
    }
  }, [allSelected, data, setSelectedRowKeys])

  // shift+点击 范围选中的锚点（上次点击行在 data 中的下标）
  const lastSelectedIndexRef = useRef<number | null>(null)
  // 上次见到的内部编辑版本号 -- 配合 internalEditVersion 区分内部编辑与外部刷新
  const lastInternalVersionRef = useRef(internalEditVersion)

  // data 引用变化（翻页/刷新/排序/筛选）时清空锚点 —— useEditTracker 已同步清空 selectedRowKeys
  useEffect(() => {
    // 内部编辑（改 cell/粘贴/批量设值/加删行）也会换 data 引用，通过 internalEditVersion 区分：
    // 内部编辑保留选区（便于连续批量编辑），外部刷新/翻页才清空
    if (lastInternalVersionRef.current !== internalEditVersion) {
      lastInternalVersionRef.current = internalEditVersion
      return
    }
    lastSelectedIndexRef.current = null
    setCellSelection(null)
    setSelectionEdit(null)
    setExtraCells(new Set())
    setPendingEdit(null)
    shiftRangeRef.current = null
    lastClickRef.current = null
  }, [data, internalEditVersion])

  const toggleRow = useCallback((rowKey: string, index: number, shift: boolean) => {
    const anchor = lastSelectedIndexRef.current
    if (shift && anchor != null && anchor !== index && anchor < data.length) {
      const [a, b] = anchor < index ? [anchor, index] : [index, anchor]
      const rangeKeys = data.slice(a, b + 1).map((r) => r._SOOBOO_INDEX_KEY)
      setSelectedRowKeys((prev) => {
        const next = new Set(prev)
        rangeKeys.forEach((k) => next.add(k))
        return next
      })
      lastSelectedIndexRef.current = index
      return
    }
    setSelectedRowKeys((prev) => {
      const next = new Set(prev)
      if (next.has(rowKey)) {
        next.delete(rowKey)
      } else {
        next.add(rowKey)
      }
      return next
    })
    lastSelectedIndexRef.current = index
  }, [data, setSelectedRowKeys])

  // ---- SQL 预览弹窗 ----
  const [sqlPreview, setSqlPreview] = useState<{ open: boolean; title: string; sql: string }>({
    open: false, title: '', sql: '',
  })
  const closeSqlPreview = useCallback(() => {
    setSqlPreview((p) => ({ ...p, open: false }))
  }, [])

  /** 表头右键菜单 → 生成 SQL：拼出该字段的 ALTER TABLE ... ADD COLUMN ... 语句 */
  const handleGenerateColumnSql = useCallback(async (field: string) => {
    if (!dataSourceId || !databaseName || !tableName) return
    try {
      const createSql = await dbService.getCreateTableSql(dataSourceId, databaseName, tableName)
      if (!createSql) {
        messageService.info('未找到 DDL')
        return
      }
      const sql = extractAddColumnSql(databaseName, tableName, field, createSql)
      setSqlPreview({ open: true, title: `生成 SQL — \`${field}\``, sql })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      messageService.info('生成 SQL 失败: ' + msg)
    }
  }, [dataSourceId, databaseName, tableName])

  /**
   * 序号/checkbox 列右键菜单 → 生成 SQL：拼出 INSERT 语句
   *  - 若右键点击的行本身被选中 → 给所有选中行各生成一条 INSERT,以空行分隔
   *  - 否则只针对当前右键的这一行(不改动选中态)
   */
  const handleGenerateRowSql = useCallback((record: Record<string, unknown>) => {
    if (!databaseName || !tableName) return
    try {
      const clickedKey = record._SOOBOO_INDEX_KEY as string
      const targetRows = selectedRowKeys.has(clickedKey)
        // 保持表格视觉顺序而不是选中顺序,生成的 SQL 跟用户看到的一致
        ? data.filter((r) => selectedRowKeys.has(r._SOOBOO_INDEX_KEY))
        : [record]
      const sql = targetRows
        .map((r) => generateInsertRowSql(databaseName, tableName, r as Record<string, unknown>, columnFields, columnMetaMap))
        .join('\n\n')
      setSqlPreview({ open: true, title: `生成 SQL — ${targetRows.length} 行`, sql })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      messageService.info('生成 SQL 失败: ' + msg)
    }
  }, [databaseName, tableName, columnFields, columnMetaMap, selectedRowKeys, data])

  /**
   * 序号/checkbox 列右键菜单 → 复制值：整行所有列复制为 TSV（与选区复制同格式）。
   *  - 若右键点击的行本身被选中 → 复制所有选中行(保持表格视觉顺序)
   *  - 否则只复制当前右键的这一行
   */
  const handleCopyRowValues = useCallback((record: Record<string, unknown>) => {
    const cols = internalColumnsRef.current
    if (cols.length === 0) return
    const clickedKey = record._SOOBOO_INDEX_KEY as string
    const targetRows = selectedRowKeys.has(clickedKey)
      ? data.filter((r) => selectedRowKeys.has(r._SOOBOO_INDEX_KEY))
      : [record]
    const text = targetRows
      .map((row) => cols.map((c) => {
        const v = row[c.field]
        return v === null || v === undefined ? 'NULL' : formatCellValue(v, c.columnType)
      }).join('\t'))
      .join('\n')
    navigator.clipboard.writeText(text)
    messageService.success(`已复制 ${targetRows.length} 行 × ${cols.length} 列`)
  }, [selectedRowKeys, data])

  const renderLeadingHeader = useCallback(() => {
    if (!isEditable) return null
    return (
      <Checkbox
        checked={allSelected}
        indeterminate={someSelected}
        onChange={toggleAll}
      />
    )
  }, [isEditable, allSelected, someSelected, toggleAll])

  const renderLeadingCell = useCallback((record: any, index: number) => {
    const rowKey = record._SOOBOO_INDEX_KEY
    const cellInner = (
      <div style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 12,
      }}>
        <span>{index + 1}</span>
        {isEditable && (
          <Checkbox
            checked={selectedRowKeys.has(rowKey)}
            onChange={(e) => toggleRow(rowKey, index, (e.nativeEvent as MouseEvent).shiftKey)}
            // 撑满整格、透明、覆盖在 index 上层捕获点击；指针默认箭头
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              opacity: 0,
              margin: 0,
              cursor: 'default',
            }}
          />
        )}
      </div>
    )
    // 仅在已绑定到真实表(tableName 非空)时,提供"生成 SQL"右键菜单
    if (!tableName) {
      return (
        <Dropdown
          trigger={['contextMenu']}
          menu={{
            items: [{ key: 'copy-values', label: '复制值' }],
            onClick: ({ key }) => {
              if (key === 'copy-values') handleCopyRowValues(record)
            },
          }}
        >
          {cellInner}
        </Dropdown>
      )
    }
    return (
      <Dropdown
        trigger={['contextMenu']}
        menu={{
          items: [
            { key: 'copy-values', label: '复制值' },
            { key: 'gen-sql', label: '生成 SQL' },
          ],
          onClick: ({ key }) => {
            if (key === 'copy-values') handleCopyRowValues(record)
            if (key === 'gen-sql') handleGenerateRowSql(record)
          },
        }}
      >
        {cellInner}
      </Dropdown>
    )
  }, [isEditable, selectedRowKeys, toggleRow, tableName, handleGenerateRowSql, handleCopyRowValues])

  // ---- 筛选 / 排序：编辑器状态 ----
  const [addingFilter, setAddingFilter] = useState(false)
  const [editingFilter, setEditingFilter] = useState<{ field: string; operator: string; value: string } | null>(null)

  const unfilteredFields = useMemo(() => {
    const filteredSet = new Set(Object.keys(columnFilters || {}))
    return columnFields.filter((f) => !filteredSet.has(f))
  }, [columnFields, columnFilters])

  const startAddFilter = useCallback((field: string, operator = '=', initialValue = '') => {
    setAddingFilter(true)
    setEditingFilter({ field, operator, value: initialValue })
  }, [])

  // ---- 表头右键菜单 ----
  const [contextMenu, setContextMenu] = useState<HeaderContextMenuState | null>(null)

  // 表头菜单「设为NULL/设为空字符」：整列（当前页所有行）批量设值，走本地修改 + 底部保存
  const handleSetColumnValue = useCallback((field: string, value: null | '') => {
    const col = internalColumnsRef.current.find((c) => c.field === field)
    if (!col?.editable) return
    let count = 0
    for (const row of dataRef.current) {
      if (row) {
        handleCellSave(row, field, value)
        count++
      }
    }
    messageService.success(`已修改 ${count} 处（未保存）`)
  }, [handleCellSave])

  const contextMenuColumn = useMemo(
    () => (contextMenu ? internalColumns.find((c) => c.field === contextMenu.field) : undefined),
    [contextMenu, internalColumns],
  )

  const handleGridContextMenu = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement
    const headerCell = target.closest<HTMLElement>('.vg-header-cell')
    if (!headerCell) return
    const field = headerCell.dataset.field
    if (!field) return
    e.preventDefault()
    setContextMenu({ field, x: e.clientX, y: e.clientY })
  }, [])

  // 查询返回行数（剔除新增行），不满一页视为最后一页（纯数据驱动，不依赖 COUNT）
  const queryRowCount = data.length - addedRowKeys.size
  const isLastPage = pagination ? queryRowCount < pagination.pageSize : true

  // ---- 跳最后一页：先取预估行数，超大表（>200W）弹气泡确认框再精确 COUNT ----
  const [lastPagePopOpen, setLastPagePopOpen] = useState(false)
  const [lastPageEstimating, setLastPageEstimating] = useState(false)
  // 分页栏与表格 loading 同步：表格数据加载 / 末页精确 COUNT / 末页估算任一进行中，分页栏都降置并显示居中 Spin
  const paginationLoading = loading || !!pagination?.countLoading || lastPageEstimating
  const [estimatedRows, setEstimatedRows] = useState<number | null>(null)
  const estimatingRef = useRef(false)
  const handleLastPageOpenChange = useCallback(async (open: boolean) => {
    if (!open) {
      setLastPagePopOpen(false)
      return
    }
    if (!pagination?.onConfirmLastPage || estimatingRef.current) return
    // 跳过预估（SqlEditor 任意查询）或无 tableName：无法用 information_schema 预估，直接弹确认框
    if (skipLastPageEstimate || !tableName) {
      setEstimatedRows(null)
      setLastPagePopOpen(true)
      return
    }
    // 有 tableName 且未跳过预估：走表预估（快速判断是否大表，大表才弹确认）
    estimatingRef.current = true
    setLastPageEstimating(true)
    try {
      const estimated = await dbService.getEstimatedRowCount(dataSourceId, databaseName, tableName)
      if (estimated != null && estimated > ESTIMATED_ROW_THRESHOLD) {
        setEstimatedRows(estimated)
        setLastPagePopOpen(true) // 预估行数较大，弹气泡确认框
      } else {
        pagination.onConfirmLastPage() // 预估行数不大，直接精确 COUNT 并跳转
      }
    } finally {
      estimatingRef.current = false
      setLastPageEstimating(false)
    }
  }, [pagination, dataSourceId, databaseName, tableName, skipLastPageEstimate])

  return (
    <div
      ref={tableRootRef}
      tabIndex={-1}
      style={{ outline: 'none' }}
      className={`flex flex-col h-full ${styles.root} ${className ?? ''}`}
    >
      {/* 排序/筛选 bar */}
      {showFilterSort && (
        <FilterSortBar
          columnFields={columnFields}
          sorts={sorts}
          columnFilters={columnFilters}
          onSortChange={onSortChange}
          onFilterApply={onFilterApply}
          onFilterRemove={onFilterRemove}
          onFilterClear={onFilterClear}
          onFilterToggle={onFilterToggle}
          addingFilter={addingFilter}
          setAddingFilter={setAddingFilter}
          editingFilter={editingFilter}
          setEditingFilter={setEditingFilter}
        />
      )}

      {/* 主网格 */}
      <div className="flex-1 h-0 relative" ref={gridContainerRef}>
        <VirtualGrid
          columns={internalColumns}
          data={data}
          loading={loading}
          rowClassName={rowClassName}
          columnWidthOverrides={columnWidths}
          onColumnWidthChange={handleColumnWidthChange}
          rowHeight={ROW_HEIGHT}
          renderCell={renderCell}
          leadingColumnWidth={isEditable || data.length > 0 ? LEADING_COL_WIDTH : 0}
          renderLeadingHeader={renderLeadingHeader}
          renderLeadingCell={renderLeadingCell}
          onContextMenu={handleGridContextMenu}
          cellSelection={cellSelection}
          onCellSelectionStart={handleCellSelectionStart}
          onCellSelectionExtend={handleCellSelectionExtend}
          onCellSelectionToggle={handleCellSelectionToggle}
          onCellSelectionShiftRange={handleCellSelectionShiftRange}
          extraSelectedCells={extraCellsArray}
          onHeaderCellClick={handleHeaderCellClick}
          selectionEdit={selectionEdit}
          onSelectionEditChange={handleSelectionEditChange}
          onSelectionEditSubmit={submitSelectionEdit}
          onSelectionEditCommit={applySelectionEdit}
          onSelectionEditCancel={cancelSelectionEdit}
          onSelectionEditNavigate={handleSelectionEditNavigate}
          searchMatchCells={searchMatchCells}
          activeSearchCell={activeSearchCell}
        />
        {/* 无数据占位：非加载中且无行时显示，pointer-events-none 不阻挡右键/交互 */}
        {!loading && data.length === 0 && (
          <div className="absolute left-0 right-0 top-[120px] flex justify-center pointer-events-none">
            <Empty description="暂无数据" />
          </div>
        )}
      </div>

      {/* 工具栏 + 分页 */}
      {(pagination || (isEditable && internalColumns.length > 0)) && (
        <div
          className={styles.actionBar}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '1px solid #eaeaea',
            padding: '4px 8px',
            whiteSpace: 'nowrap',
          }}
        >
          {(isEditable || showSearch) && internalColumns.length > 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {isEditable && (
                <>
                  <Tooltip title="保存">
                    <Button
                      className="save_btn"
                      type="text"
                      icon={<CheckOutlined />}
                      onClick={handleSave}
                      disabled={!hasChanges}
                    />
                  </Tooltip>
                  <Tooltip title="增加行">
                    <Button
                      className="add_btn"
                      type="text"
                      icon={<PlusOutlined />}
                      onClick={onAddRow}
                    />
                  </Tooltip>
                  <Tooltip title="删除行">
                    <Button
                      className="delete_btn"
                      type="text"
                      icon={<MinusOutlined />}
                      onClick={handleDeleteRows}
                      disabled={selectedRowKeys.size === 0}
                    />
                  </Tooltip>
                  <Tooltip title="刷新">
                    <Button
                      className="refresh_btn"
                      type="text"
                      icon={<ReloadOutlined />}
                      onClick={handleRefresh}
                    />
                  </Tooltip>
                </>
              )}
              {showSearch && (
                <PageSearchControl search={pageSearch} placeholder="搜索当前页数据" />
              )}
              {isEditable && selectedRowKeys.size > 0 && (
                <span className="text-sm text-gray-500">已选择 {selectedRowKeys.size} 行</span>
              )}
            </div>
          ) : <div />}

          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
            <AddFilterButton
              unfilteredFields={unfilteredFields}
              visible={showFilterSort && internalColumns.length > 0 && !addingFilter}
              onAdd={(f) => startAddFilter(f, '=', '')}
            />
            {pagination && (pagination.total !== undefined ? (
              // 有总条数：antd Pagination（SqlEditor 查询结果分页）
              // loading 时 Spin 以 absolute 居中覆盖，不占布局空间，避免分页组件抖动
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <div style={{
                  opacity: paginationLoading ? 0.5 : 1,
                  pointerEvents: paginationLoading ? 'none' : 'auto',
                }}>
                  <Pagination
                    current={pagination.current}
                    pageSize={pagination.pageSize}
                    total={pagination.total + addedRowKeys.size - deletedRowKeys.size}
                    showTotal={(t) => `共 ${t.toLocaleString()} 条`}
                    showSizeChanger={{showSearch: false}}
                    showQuickJumper
                    pageSizeOptions={['100', '200', '500', '1000']}
                    disabled={paginationLoading}
                    onChange={(c, p) => pagination.onChange?.(c, p)}
                  />
                </div>
                {paginationLoading && (
                  <div style={{
                    position: 'absolute', inset: 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    pointerEvents: 'none',
                  }}>
                    <Spin size="small" />
                  </div>
                )}
              </div>
            ) : (
              // 无总条数：自定义分页（TableDataViewer 表数据浏览，不发 COUNT）
              // loading 时 Spin 以 absolute 居中覆盖，不占布局空间，避免分页组件抖动
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center', marginLeft: 8 }}>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 4,
                  opacity: paginationLoading ? 0.5 : 1,
                  pointerEvents: paginationLoading ? 'none' : 'auto',
                }}>
                <Tooltip title="第一页">
                  <Button type="text" size="small" icon={<VerticalAlignTopOutlined />}
                    disabled={pagination.current === 1}
                    onClick={() => pagination.onChange?.(1, pagination.pageSize)} />
                </Tooltip>
                <Tooltip title="上一页">
                  <Button type="text" size="small" icon={<LeftOutlined />}
                    disabled={pagination.current === 1}
                    onClick={() => pagination.onChange?.(pagination.current - 1, pagination.pageSize)} />
                </Tooltip>
                <span style={{ margin: '0 6px', whiteSpace: 'nowrap' }}>第 {pagination.current} 页</span>
                <Tooltip title="下一页">
                  <Button type="text" size="small" icon={<RightOutlined />}
                    disabled={isLastPage}
                    onClick={() => pagination.onChange?.(pagination.current + 1, pagination.pageSize)} />
                </Tooltip>
                <Popconfirm
                  open={lastPagePopOpen}
                  onOpenChange={handleLastPageOpenChange}
                  title="跳转到最后一页"
                  description={estimatedRows != null
                    ? `当前表预估约 ${Math.floor(estimatedRows / 10000)}W+ 行，跳转到最后一页需要精确统计总行数，可能较慢。是否继续？`
                    : '跳转到最后一页需要精确统计总行数，可能较慢。是否继续？'}
                  okText="继续"
                  cancelText="取消"
                  placement="top"
                  onConfirm={() => {
                    setLastPagePopOpen(false)
                    pagination.onConfirmLastPage?.()
                  }}
                  onCancel={() => setLastPagePopOpen(false)}
                >
                  <Tooltip title="最后一页">
                    <Button type="text" size="small" icon={<VerticalAlignBottomOutlined />}
                      disabled={isLastPage || lastPageEstimating} />
                  </Tooltip>
                </Popconfirm>
                <span style={{ margin: '0 4px 0 8px', whiteSpace: 'nowrap' }}>跳至</span>
                <Input
                  size="small"
                  style={{ width: 62 }}
                  placeholder="页码"
                  onPressEnter={(e) => {
                    const input = e.target as HTMLInputElement
                    const n = parseInt(input.value, 10)
                    if (Number.isFinite(n) && n > 0) pagination.onChange?.(n, pagination.pageSize)
                    input.value = ''
                  }}
                />
                <Select
                  size="small"
                  style={{ width: 102 }}
                  value={pagination.pageSize}
                  options={[
                    { value: 100, label: '100 条/页' },
                    { value: 200, label: '200 条/页' },
                    { value: 500, label: '500 条/页' },
                    { value: 1000, label: '1000 条/页' },
                  ]}
                  onChange={(ps) => pagination.onChange?.(1, ps)}
                />
                <span style={{ marginLeft: 8, whiteSpace: 'nowrap' }}>本页 {queryRowCount} 条</span>
                </div>
                {paginationLoading && (
                  <div style={{
                    position: 'absolute', inset: 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    pointerEvents: 'none',
                  }}>
                    <Spin size="small" />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 表头右键菜单 */}
      <HeaderContextMenu
        state={contextMenu}
        onClose={() => setContextMenu(null)}
        showFilterSort={showFilterSort}
        sorts={sorts}
        columnFilters={columnFilters}
        onSortChange={onSortChange}
        onFilterApply={onFilterApply}
        onFilterRemove={onFilterRemove}
        onFilterToggle={onFilterToggle}
        onStartFilter={(field, operator, initialValue) => startAddFilter(field, operator, initialValue)}
        onGenerateColumnSql={tableName ? handleGenerateColumnSql : undefined}
        columnSetNullAvailable={!!contextMenuColumn?.editable && contextMenuColumn.nullable}
        columnSetEmptyAvailable={!!contextMenuColumn?.editable
          && STRING_BASE_TYPES.has((contextMenuColumn.columnType.match(/^(\w+)/)?.[1] || '').toLowerCase())}
        onSetColumnValue={handleSetColumnValue}
      />

      {/* 生成 SQL 预览弹窗 */}
      <SqlPreviewModal
        open={sqlPreview.open}
        title={sqlPreview.title}
        sql={sqlPreview.sql}
        onClose={closeSqlPreview}
      />
    </div>
  )
}

export default React.memo(VirtualEditableTable)
