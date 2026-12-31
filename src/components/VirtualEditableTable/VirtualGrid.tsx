import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Input, Spin } from 'antd'
import { useVirtualizer } from '@tanstack/react-virtual'
import { CellSelection, InternalColumn } from './types'
import { formatCellValue } from '@/utils/cellEditUtils'

export interface VirtualGridProps {
  columns: InternalColumn[]
  data: any[]
  loading?: boolean
  rowClassName?: (record: any, index: number) => string
  /** 行高，默认 32 */
  rowHeight?: number
  /** 表头高度，默认 36 */
  headerHeight?: number
  className?: string
  /** 列宽 override —— 用户拖拽产生的宽度，优先于 column.width */
  columnWidthOverrides?: Record<string, number>
  /** 列宽变化回调（拖拽结束触发） */
  onColumnWidthChange?: (field: string, width: number) => void
  /** 自定义 cell 渲染。返回的元素会被外层定位 div 包裹，自身不需要处理 absolute/left/width */
  renderCell?: (record: any, col: InternalColumn, rowIndex: number) => React.ReactNode
  /** 左侧固定列宽度（如选择列）。0 表示没有固定列 */
  leadingColumnWidth?: number
  /** 左侧固定列表头渲染 */
  renderLeadingHeader?: () => React.ReactNode
  /** 左侧固定列行渲染 */
  renderLeadingCell?: (record: any, rowIndex: number) => React.ReactNode
  /** 表格右键菜单（主体区域） */
  onContextMenu?: (e: React.MouseEvent) => void
  /** 单元格矩形选区（跨行跨列，起终点未归一化） */
  cellSelection?: CellSelection | null
  /** cell mousedown 开始选择 */
  onCellSelectionStart?: (colIndex: number, rowIndex: number) => void
  /** 拖拽中扩展选区终点（行/列） */
  onCellSelectionExtend?: (rowIndex: number, colIndex: number) => void
  /** shift+点击/拖拽：以最后一次单击或 ctrl+点击的格为锚点，把连续矩形范围并入选区 */
  onCellSelectionShiftRange?: (rowIndex: number, colIndex: number) => void
  /** ctrl+点击切换某 cell 是否加入不连续选区（附加 cell，与主矩形选区并存） */
  onCellSelectionToggle?: (colIndex: number, rowIndex: number) => void
  /** 附加（不连续）选中的 cell 列表，主选区矩形之外单独高亮 */
  extraSelectedCells?: { row: number; col: number }[]
  /** 点击表头列名 -> 选中整列 */
  onHeaderCellClick?: (colIndex: number) => void
  /** 单列多行选区批量编辑器（直接键入触发）：定位到选区首格，值提交/取消由父组件编排 */
  selectionEdit?: {
    /** 编辑器定位行（选区顶行） */
    minR: number
    maxR: number
    colIndex: number
    value: string
    error: string | null
  } | null
  /** 编辑框输入变化 */
  onSelectionEditChange?: (value: string) => void
  /** Enter 提交（校验失败时父组件保持编辑态） */
  onSelectionEditSubmit?: () => void
  /** 失焦提交（无论校验结果写入，非法值标红） */
  onSelectionEditCommit?: () => void
  /** Esc 取消 */
  onSelectionEditCancel?: () => void
  /** 编辑框内 Tab/Shift+Tab：提交并导航到相邻单元格编辑 */
  onSelectionEditNavigate?: (dir: 'next' | 'prev') => void
  /** 页内搜索命中的单元格（浅蓝高亮） */
  searchMatchCells?: { row: number; col: number }[]
  /** 页内搜索当前结果单元格（深蓝高亮，并自动滚动到可视区） */
  activeSearchCell?: { row: number; col: number } | null
  /** 表头高度变化回调，可用于父组件挂载额外的浮层 */
}

const DEFAULT_ROW_HEIGHT = 26
const DEFAULT_HEADER_HEIGHT = 30
const ROW_OVERSCAN = 8
const COL_OVERSCAN = 3
const MIN_COL_WIDTH = 50
const RESIZE_HANDLE_WIDTH = 6

/**
 * 虚拟网格。
 * 行列双向虚拟、div-based、不依赖 table 元素。
 * 支持左侧固定列（sticky-left，水平滚动时不动）。
 */
const VirtualGrid: React.FC<VirtualGridProps> = ({
  columns,
  data,
  loading = false,
  rowClassName,
  rowHeight = DEFAULT_ROW_HEIGHT,
  headerHeight = DEFAULT_HEADER_HEIGHT,
  className,
  columnWidthOverrides,
  onColumnWidthChange,
  renderCell,
  leadingColumnWidth = 0,
  renderLeadingHeader,
  renderLeadingCell,
  onContextMenu,
  cellSelection,
  onCellSelectionStart,
  onCellSelectionExtend,
  onCellSelectionShiftRange,
  onCellSelectionToggle,
  extraSelectedCells,
  onHeaderCellClick,
  selectionEdit,
  onSelectionEditChange,
  onSelectionEditSubmit,
  onSelectionEditCommit,
  onSelectionEditCancel,
  onSelectionEditNavigate,
  searchMatchCells,
  activeSearchCell,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null)
  // 左侧固定列容器 ref —— 通过 transform 同步 scrollLeft 实现 sticky-left
  const leadingHeaderRef = useRef<HTMLDivElement>(null)
  const leadingBodyRef = useRef<HTMLDivElement>(null)

  // 实际生效的列宽（拖拽 override 优先于 column.width）—— 自然宽度，未做均摊
  const effectiveColumns: InternalColumn[] = useMemo(() => {
    if (!columnWidthOverrides) return columns
    return columns.map((col) => {
      const override = columnWidthOverrides[col.field]
      return override != null ? { ...col, width: override } : col
    })
  }, [columns, columnWidthOverrides])

  // ---- 容器宽度跟踪：列宽不足时均摊到各列填满容器 ----
  const [containerWidth, setContainerWidth] = useState(0)
  // 列数从 0→非 0 时，scrollRef 才会挂载；effect 必须依赖这个 boolean 才能在那一刻
  // 重新拿到 scrollRef.current 并建立 ResizeObserver
  const hasColumns = effectiveColumns.length > 0
  useEffect(() => {
    if (!hasColumns) return
    const el = scrollRef.current
    if (!el) return
    const update = () => setContainerWidth(el.clientWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hasColumns])

  // ---- 列宽拖拽 ----
  const [draggingField, setDraggingField] = useState<string | null>(null)
  const dragStateRef = useRef<{ field: string; startX: number; startWidth: number } | null>(null)
  const [dragLiveWidth, setDragLiveWidth] = useState<number | null>(null)
  // 拖拽快照：起始时冻结的「他列显示宽度」+ 选定的「吸收者列」。
  // 拖拽中其他列锁到 frozen 不动，吸收者吞吐 delta；
  // 松手时把所有列当前显示宽度都 commit 为 override，自此走 absorber 模式 —— 与拖拽公式一致，零抖动。
  const dragSnapshotRef = useRef<{
    frozen: Map<string, number>
    absorberField: string | null
  } | null>(null)

  // 实际渲染用的列宽：
  //  - 拖拽态：被拖列 = dragLive；frozen 列 = 锁定值；absorber 列吞吐 delta；其他列保持 effective.width
  //  - 非拖拽态：
  //    · 全部列都有 override（用户已拖过 → 在 onUp 中一次性 commit）→ absorber 模式：最后一列吞剩余空间
  //    · 否则 → 均分模式：所有无 override 列均分剩余空间（初始撑满）
  const stretchedColumns: InternalColumn[] = useMemo(() => {
    if (effectiveColumns.length === 0) return effectiveColumns
    const dragField = draggingField && dragLiveWidth != null ? draggingField : null
    const overrides = columnWidthOverrides ?? {}
    const available = containerWidth - leadingColumnWidth

    if (dragField) {
      const snap = dragSnapshotRef.current
      let baseTotal = 0
      for (const c of effectiveColumns) {
        if (c.field === dragField) baseTotal += dragLiveWidth!
        else baseTotal += snap?.frozen.get(c.field) ?? c.width
      }
      const extra = containerWidth > 0 ? available - baseTotal : 0
      return effectiveColumns.map((c) => {
        if (c.field === dragField) return { ...c, width: dragLiveWidth! }
        const frozenW = snap?.frozen.get(c.field)
        if (frozenW != null) return { ...c, width: frozenW }
        if (c.field === snap?.absorberField && extra > 0) {
          return { ...c, width: Math.max(MIN_COL_WIDTH, c.width + extra) }
        }
        return c
      })
    }

    // 非拖拽态
    let baseTotal = 0
    let elasticCount = 0
    for (const c of effectiveColumns) {
      baseTotal += c.width
      if (overrides[c.field] == null) elasticCount++
    }
    if (containerWidth === 0 || baseTotal >= available) return effectiveColumns

    if (elasticCount === 0) {
      // absorber 模式：最后一列吞剩余空间，其他不动 —— 与拖拽公式一致
      const extra = available - baseTotal
      return effectiveColumns.map((c, i) =>
        i === effectiveColumns.length - 1 ? { ...c, width: c.width + extra } : c,
      )
    }
    // 均分模式：仅初始（无人拖过）使用
    const perCol = (available - baseTotal) / elasticCount
    return effectiveColumns.map((c) =>
      overrides[c.field] != null ? c : { ...c, width: c.width + perCol },
    )
  }, [effectiveColumns, columnWidthOverrides, containerWidth, leadingColumnWidth, draggingField, dragLiveWidth])

  // 行虚拟化
  const rowVirtualizer = useVirtualizer({
    count: data.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: ROW_OVERSCAN,
  })

  // 列虚拟化（水平方向）—— 只用于决定哪些列可见，不依赖其 estimateSize 作布局计算
  const colVirtualizer = useVirtualizer({
    horizontal: true,
    count: stretchedColumns.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => stretchedColumns[i]?.width ?? 150,
    overscan: COL_OVERSCAN,
  })

  // 列宽（自然/拖拽/容器尺寸）变化时刷新 virtualizer 的 size cache
  useEffect(() => {
    colVirtualizer.measure()
  }, [stretchedColumns, colVirtualizer])

  // 用 ref 在 onUp 中读取最新的 stretchedColumns，避免 effect 闭包陷阱
  const stretchedColumnsRef = useRef(stretchedColumns)
  stretchedColumnsRef.current = stretchedColumns

  // ---- 直接从 stretchedColumns 计算总宽 + 列偏移（不依赖 virtualizer 缓存） ----
  const totalWidth = useMemo(() => {
    let sum = 0
    for (const c of stretchedColumns) sum += c.width
    return sum
  }, [stretchedColumns])

  const stretchedColumnPositions = useMemo(() => {
    let current = 0
    return stretchedColumns.map((col) => {
      const left = current
      current += col.width
      return { col, left, width: col.width }
    })
  }, [stretchedColumns])

  // 页内搜索命中单元格（O(1) 判定）
  const searchMatchKeySet = useMemo(
    () => new Set((searchMatchCells ?? []).map((c) => `${c.row}:${c.col}`)),
    [searchMatchCells],
  )

  // 当前搜索结果滚动到可视区：纵向避开 sticky 表头，横向避开左侧固定列
  useEffect(() => {
    if (!activeSearchCell) return
    const el = scrollRef.current
    const pos = stretchedColumnPositions[activeSearchCell.col]
    if (!el || !pos) return

    const rowTop = headerHeight + activeSearchCell.row * rowHeight
    const rowBottom = rowTop + rowHeight
    const cellLeft = pos.left + leadingColumnWidth
    const cellRight = cellLeft + pos.width

    const viewTop = el.scrollTop + headerHeight
    const viewBottom = el.scrollTop + el.clientHeight
    const viewLeft = el.scrollLeft + leadingColumnWidth
    const viewRight = el.scrollLeft + el.clientWidth

    let nextTop = el.scrollTop
    let nextLeft = el.scrollLeft
    if (rowTop < viewTop) nextTop = Math.max(0, rowTop - headerHeight - rowHeight)
    else if (rowBottom > viewBottom) nextTop = rowBottom - el.clientHeight + rowHeight
    if (cellLeft < viewLeft) nextLeft = Math.max(0, cellLeft - leadingColumnWidth - 8)
    else if (cellRight > viewRight) nextLeft = cellRight - el.clientWidth + 8

    if (nextTop !== el.scrollTop || nextLeft !== el.scrollLeft) {
      el.scrollTo({ top: nextTop, left: nextLeft, behavior: 'smooth' })
    }
  }, [activeSearchCell, headerHeight, rowHeight, leadingColumnWidth, stretchedColumnPositions])

  const totalHeight = rowVirtualizer.getTotalSize()
  const virtualRows = rowVirtualizer.getVirtualItems()
  const virtualCols = colVirtualizer.getVirtualItems()

  const handleResizeStart = useCallback((e: React.MouseEvent, col: InternalColumn) => {
    e.preventDefault()
    e.stopPropagation()
    // 起始宽度用「当前显示宽度（含均摊）」—— 与光标右侧对齐。
    // 同时建立 frozen 快照：除了被拖列和「最后一根非被拖列」（absorber），
    // 其他列锁到当前显示宽度。这样：
    //  · 拖窄被拖列 → absorber 加宽，其他列纹丝不动，无白屏
    //  · 拖宽被拖列 → absorber 缩小，其他列纹丝不动
    //  · 松手时 onUp 把所有列当前显示宽度 commit 成 override，自此走 absorber 模式
    let startWidth = col.width
    let absorberIdx = -1
    stretchedColumns.forEach((c, i) => {
      if (c.field === col.field) startWidth = c.width
      else absorberIdx = i // 取最后一根非被拖列
    })
    const frozen = new Map<string, number>()
    stretchedColumns.forEach((c, i) => {
      if (c.field === col.field) return
      if (i === absorberIdx) return // absorber 不进 frozen
      frozen.set(c.field, c.width)
    })
    dragStateRef.current = {
      field: col.field,
      startX: e.clientX,
      startWidth,
    }
    dragSnapshotRef.current = {
      frozen,
      absorberField: absorberIdx >= 0 ? stretchedColumns[absorberIdx].field : null,
    }
    setDraggingField(col.field)
    setDragLiveWidth(startWidth)
  }, [stretchedColumns])

  useEffect(() => {
    if (!draggingField) return
    const onMove = (e: MouseEvent) => {
      const s = dragStateRef.current
      if (!s) return
      const next = Math.max(MIN_COL_WIDTH, s.startWidth + (e.clientX - s.startX))
      setDragLiveWidth(next)
    }
    const onUp = () => {
      const s = dragStateRef.current
      if (s && dragLiveWidth != null && onColumnWidthChange) {
        // 一次性把所有列当前显示宽度 commit 成 override，自此走 absorber 模式 —— 与拖拽公式一致，零抖动
        // React 18 自动批处理这些 setState 为单次渲染
        // 通过 ref 读取最新的 stretchedColumns —— 它正是拖拽末态的显示宽度
        const finalCols = stretchedColumnsRef.current
        for (const c of finalCols) {
          onColumnWidthChange(c.field, c.width)
        }
      }
      dragStateRef.current = null
      dragSnapshotRef.current = null
      setDraggingField(null)
      setDragLiveWidth(null)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
  }, [draggingField, dragLiveWidth, onColumnWidthChange])

  // ---- 单元格选择拖拽 ----
  // mousedown 在 cell 开始选择 -> mousemove(>4px) 扩展 endRow -> mouseup 收尾
  // 双击进编辑与拖拽手势解耦，不会误触；拖拽中设 userSelect:none 防文字选中
  const selectingRef = useRef<{
    startRow: number
    startCol: number
    endRow: number
    endCol: number
    startX: number
    startY: number
    dragged: boolean
    /** 按下落在多行选区内：暂不塌缩选区，等拖拽真启动或 mouseup 后宏任务确认才塌缩（防右键伪 mousedown） */
    pendingCollapse: boolean
    /** shift 拖拽：以锚点（父组件记录的最后一次单击/ctrl+点击格）并入选区，不扩展主矩形 */
    shiftRange?: boolean
  } | null>(null)
  const cellSelectionRef = useRef(cellSelection)
  cellSelectionRef.current = cellSelection

  // 延迟塌缩：部分鼠标/触控板驱动右键时会先派发一次 button=0 的 mousedown，若立即塌缩区内多行选区，
  // 右键菜单动作（复制/批量设值）就只能作用于被塌缩后的单 cell。
  // 方案：左键按下落在多行选区内时【不立即塌缩】，等拖拽真正启动（onMove）或 mouseup 后宏任务确认
  // 才塌缩；contextmenu 紧随 mouseup 同步派发，右键时会先取消定时器 -- 右键选区完好，真单击/拖拽行为不变
  const pendingCollapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handleCellMouseDown = useCallback((e: React.MouseEvent, colIndex: number, rowIndex: number) => {
    if (e.button !== 0) return // 仅左键
    // 忽略来自 antd 浮层（右键菜单等）内的事件，防止菜单项点击被误当作 cell 选择
    if ((e.target as HTMLElement).closest?.('.ant-dropdown, .ant-popover, .ant-select-dropdown, .ant-picker-dropdown')) return
    // 表格接管焦点：父组件的键盘交互（Ctrl+C/V、直接键入等）以「表格持有焦点」为前提
    scrollRef.current?.focus({ preventScroll: true })
    // 未接入单元格选区的宿主（如数据同步对比表）：不接管按下。否则拖拽会把容器置 userSelect:none，
    // 既没有选区高亮，又连带禁掉了浏览器原生的文字拖选
    if (!onCellSelectionStart) return
    // ctrl+点击：切换该 cell 加入/移出不连续选区（无选区时父组件回落为普通单格选择）。
    // 不进入拖拽选择流程
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
      onCellSelectionToggle?.(colIndex, rowIndex)
      selectingRef.current = null
      return
    }
    // shift+点击：以最后一次单击/ctrl+点击的格为锚点，把锚点到目标的连续矩形并入选区（叠加，不替换）
    if (e.shiftKey) {
      onCellSelectionShiftRange?.(rowIndex, colIndex)
      selectingRef.current = {
        startRow: rowIndex,
        startCol: colIndex,
        endRow: rowIndex,
        endCol: colIndex,
        startX: e.clientX,
        startY: e.clientY,
        dragged: false,
        pendingCollapse: false,
        shiftRange: true,
      }
      return
    }
    const sel = cellSelectionRef.current
    // 按下是否落在既有高亮内（主矩形多格，或恰好是某个附加 cell）-- 是则暂不塌缩
    const inPrimary = !!sel && (sel.startRow !== sel.endRow || sel.startCol !== sel.endCol)
      && rowIndex >= Math.min(sel.startRow, sel.endRow) && rowIndex <= Math.max(sel.startRow, sel.endRow)
      && colIndex >= Math.min(sel.startCol, sel.endCol) && colIndex <= Math.max(sel.startCol, sel.endCol)
    const inExtra = !!extraSelectedCells?.some((c) => c.row === rowIndex && c.col === colIndex)
    if (!inPrimary && !inExtra) {
      // 区外/无选区：立即设为单 cell 选区（父组件会同步清空附加选区）
      onCellSelectionStart?.(colIndex, rowIndex)
    }
    // 区内按下：暂不塌缩（pendingCollapse），由拖拽启动或 mouseup 后宏任务触发
    selectingRef.current = {
      startRow: rowIndex,
      startCol: colIndex,
      endRow: rowIndex,
      endCol: colIndex,
      startX: e.clientX,
      startY: e.clientY,
      dragged: false,
      pendingCollapse: inPrimary || inExtra,
    }
  }, [onCellSelectionStart, onCellSelectionToggle, onCellSelectionShiftRange, extraSelectedCells])

  // 右键：取消 pending 塌缩（contextmenu 紧随伪 mousedown 到来），保住区内多行选区供菜单动作使用
  const handleCellContextMenu = useCallback(() => {
    selectingRef.current = null // 终止伪 mousedown 可能遗留的悬空拖拽
    if (pendingCollapseTimerRef.current != null) {
      clearTimeout(pendingCollapseTimerRef.current)
      pendingCollapseTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    // 拖选自动滚动：指针贴近视口边缘（上下左右）时 rAF 循环滚动容器，
    // 让拖拽选区可以延伸到视口外看不见的行/列；指针位置由 lastPointerRef 持续跟踪
    const EDGE = 24
    const STEP = 12
    const lastPointerRef = { x: 0, y: 0, has: false }
    let autoScrollId: number | null = null

    // 由最近指针位置 + 当前 scroll 偏移反算行/列索引并扩展选区
    const extendFromPointer = () => {
      const s = selectingRef.current
      const el = scrollRef.current
      if (!s || !el || !s.dragged || !lastPointerRef.has) return
      const rect = el.getBoundingClientRect()
      const y = lastPointerRef.y - rect.top - headerHeight + el.scrollTop
      let rowIdx = Math.floor(y / rowHeight)
      rowIdx = Math.max(0, Math.min(data.length - 1, rowIdx))
      const x = lastPointerRef.x - rect.left + el.scrollLeft - leadingColumnWidth
      let colIdx = 0
      for (let i = 0; i < stretchedColumnPositions.length; i++) {
        const p = stretchedColumnPositions[i]
        colIdx = i
        if (x < p.left + p.width) break
      }
      if (rowIdx !== s.endRow || colIdx !== s.endCol) {
        s.endRow = rowIdx
        s.endCol = colIdx
        if (s.shiftRange) {
          onCellSelectionShiftRange?.(rowIdx, colIdx)
        } else {
          onCellSelectionExtend?.(rowIdx, colIdx)
        }
      }
    }

    const nearEdge = (el: HTMLElement) => {
      const rect = el.getBoundingClientRect()
      const nearX = lastPointerRef.x > rect.right - EDGE
        || lastPointerRef.x < rect.left + EDGE + leadingColumnWidth
      const nearY = lastPointerRef.y > rect.bottom - EDGE
        || lastPointerRef.y < rect.top + headerHeight + EDGE
      return nearX || nearY
    }

    const tick = () => {
      const s = selectingRef.current
      const el = scrollRef.current
      if (!s || !el || !s.dragged) {
        autoScrollId = null
        return
      }
      const rect = el.getBoundingClientRect()
      let dx = 0
      let dy = 0
      if (lastPointerRef.x > rect.right - EDGE) dx = STEP
      else if (lastPointerRef.x < rect.left + EDGE + leadingColumnWidth) dx = -STEP
      if (lastPointerRef.y > rect.bottom - EDGE) dy = STEP
      else if (lastPointerRef.y < rect.top + headerHeight + EDGE) dy = -STEP
      if (dx === 0 && dy === 0) {
        autoScrollId = null
        return
      }
      el.scrollLeft += dx
      el.scrollTop += dy
      extendFromPointer()
      autoScrollId = requestAnimationFrame(tick)
    }

    const stopAutoScroll = () => {
      if (autoScrollId != null) {
        cancelAnimationFrame(autoScrollId)
        autoScrollId = null
      }
    }

    const onMove = (e: MouseEvent) => {
      const s = selectingRef.current
      if (!s) return
      lastPointerRef.x = e.clientX
      lastPointerRef.y = e.clientY
      lastPointerRef.has = true
      if (!s.dragged) {
        if (Math.abs(e.clientX - s.startX) < 4 && Math.abs(e.clientY - s.startY) < 4) return
        s.dragged = true
        if (s.pendingCollapse) {
          // 拖拽真启动：此刻才把选区重置到拖拽起点
          onCellSelectionStart?.(s.startCol, s.startRow)
          s.pendingCollapse = false
        }
        const el0 = scrollRef.current
        if (el0) el0.style.userSelect = 'none'
      }
      const el = scrollRef.current
      if (!el) return
      extendFromPointer()
      // 指针贴近边缘 -> 启动自动滚动循环（已在滚动中则不重复启动）
      if (nearEdge(el) && autoScrollId == null) {
        autoScrollId = requestAnimationFrame(tick)
      }
    }
    const onUp = () => {
      const s = selectingRef.current
      if (s && s.dragged) {
        const el = scrollRef.current
        if (el) el.style.userSelect = ''
      }
      selectingRef.current = null
      lastPointerRef.has = false
      stopAutoScroll()
      // 区内单击且未拖拽：延迟到宏任务塌缩；若紧随的 contextmenu（右键）先到则会被取消 -- 保住选区。
      // 驱动可能派发多对伪 mousedown/mouseup：排新 timer 前必须先清旧，否则旧 timer 泄漏导致选区被塌缩
      if (s && !s.dragged && s.pendingCollapse) {
        const { startCol, startRow } = s
        if (pendingCollapseTimerRef.current != null) clearTimeout(pendingCollapseTimerRef.current)
        pendingCollapseTimerRef.current = setTimeout(() => {
          pendingCollapseTimerRef.current = null
          onCellSelectionStart?.(startCol, startRow)
        }, 0)
      }
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      stopAutoScroll()
    }
  }, [headerHeight, rowHeight, data.length, onCellSelectionExtend, onCellSelectionStart, onCellSelectionShiftRange, stretchedColumnPositions, leadingColumnWidth])

  // ---- 同步水平滚动到 leading 列 ----
  // 用 ref + 直接改 transform，避免 React 渲染参与，性能最优
  useEffect(() => {
    const el = scrollRef.current
    if (!el || leadingColumnWidth <= 0) return
    const sync = () => {
      const sl = el.scrollLeft
      if (leadingHeaderRef.current) {
        leadingHeaderRef.current.style.transform = `translate3d(${sl}px, 0, 0)`
      }
      if (leadingBodyRef.current) {
        leadingBodyRef.current.style.transform = `translate3d(${sl}px, 0, 0)`
      }
    }
    sync()
    el.addEventListener('scroll', sync, { passive: true })
    return () => el.removeEventListener('scroll', sync)
  }, [leadingColumnWidth, totalWidth])

  // ---- header cell ----
  const renderHeaderCell = useCallback((col: InternalColumn, left: number, width: number, colIndex: number) => (
    <div
      key={col.key}
      className="vg-header-cell"
      data-field={col.field}
      onClick={() => {
        scrollRef.current?.focus({ preventScroll: true })
        onHeaderCellClick?.(colIndex)
      }}
      style={{
        position: 'absolute',
        left,
        top: 0,
        width,
        height: headerHeight,
        padding: '0 6px',
        display: 'flex',
        alignItems: 'center',
        background: '#fafafa',
        borderRight: '1px solid #f0f0f0',
        borderBottom: '1px solid #f0f0f0',
        fontWeight: 500,
        fontSize: 12,
        // overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        userSelect: 'none',
        boxSizing: 'border-box',
      }}
      title={col.title}
    >
      <span style={{
        flex: 1,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 2,
      }}>
        {col.titleNode ?? col.title}
      </span>
      <div
        onMouseDown={(e) => handleResizeStart(e, col)}
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          right: -(RESIZE_HANDLE_WIDTH / 2),
          top: 0,
          width: RESIZE_HANDLE_WIDTH,
          height: '100%',
          cursor: 'col-resize',
          zIndex: 1,
          background: draggingField === col.field ? 'var(--ant-color-primary)' : 'transparent',
        }}
        className="vg-resize-handle"
      />
    </div>
  ), [headerHeight, handleResizeStart, draggingField, onHeaderCellClick])

  // ---- body cell ----
  const renderBodyCell = useCallback((row: any, col: InternalColumn, left: number, width: number, rowIndex: number, colIndex: number) => {
    // 页内搜索高亮：命中浅蓝，当前结果深蓝
    const isSearchActive = !!activeSearchCell
      && activeSearchCell.row === rowIndex
      && activeSearchCell.col === colIndex
    const isSearchHit = searchMatchKeySet.has(`${rowIndex}:${colIndex}`)
    const baseStyle: React.CSSProperties = {
      position: 'absolute',
      left,
      width,
      height: rowHeight,
      borderRight: '1px solid #f0f0f0',
      borderBottom: '1px solid #f0f0f0',
      fontSize: 12,
      boxSizing: 'border-box',
      backgroundColor: isSearchActive ? '#69b1ff' : (isSearchHit ? '#c9e4ff' : undefined),
      color: isSearchActive ? '#003eb3' : undefined,
      boxShadow: isSearchActive ? 'inset 0 0 0 1px #1677ff' : undefined,
    }

    if (renderCell) {
      // 自定义渲染路径：让 cell 自己处理 overflow / 编辑态溢出，
      // 这里只负责定位 + 边框
      return (
        <div
          key={col.key}
          className="vg-body-cell"
          data-field={col.field}
          data-row={rowIndex}
          style={baseStyle}
          onMouseDown={(e) => handleCellMouseDown(e, colIndex, rowIndex)}
          onContextMenu={handleCellContextMenu}
        >
          {renderCell(row, col, rowIndex)}
        </div>
      )
    }

    const value = row?.[col.field]
    const isNull = value === null
    return (
      <div
        key={col.key}
        className="vg-body-cell"
        data-field={col.field}
        data-row={rowIndex}
        onMouseDown={(e) => handleCellMouseDown(e, colIndex, rowIndex)}
        onContextMenu={handleCellContextMenu}
        style={{
          ...baseStyle,
          padding: '0 4px',
          display: 'flex',
          alignItems: 'center',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        <span
          style={{
            display: 'block',
            width: '100%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            color: isNull ? '#999' : undefined,
            fontSize: isNull ? 11 : 12,
          }}
        >
          {isNull ? 'NULL' : (value === undefined ? '' : formatCellValue(value, col.columnType))}
        </span>
      </div>
    )
  }, [rowHeight, renderCell, handleCellMouseDown, handleCellContextMenu, searchMatchKeySet, activeSearchCell])

  if (effectiveColumns.length === 0) {
    return (
      <div className={`flex justify-center items-center h-full ${className ?? ''}`}>
        <Spin spinning={loading} />
      </div>
    )
  }

  // 主区域偏移量 —— 给 leading column 留出空间
  const mainLeftOffset = leadingColumnWidth

  return (
    // 外层定位容器：loading 遮罩挂在这里，始终相对可视区居中，
    // 不随内部超长内容滚动（之前 Spin 包在内容层内，长表时居中点落在可视区外）
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: '#fff',
      }}
      className={className ?? ''}
    >
    <div
      ref={scrollRef}
      className="vg-scroll"
      tabIndex={-1}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'auto',
        background: '#fff',
        outline: 'none',
        userSelect: draggingField ? 'none' : undefined,
      }}
      onContextMenu={onContextMenu}
    >
        <div
          style={{
            width: totalWidth + mainLeftOffset,
            height: totalHeight + headerHeight,
            position: 'relative',
          }}
        >
          {/* 表头：sticky top, overflow:clip 防止最后一列 resize 手柄溢出产生滚动条 */}
          <div
            style={{
              position: 'sticky',
              top: 0,
              left: 0,
              height: headerHeight,
              width: totalWidth + mainLeftOffset,
              overflowX: 'clip',
              zIndex: 3,
              background: '#fafafa',
            }}
          >
            {/* 表头-leading：translate3d 同步水平滚动模拟 sticky-left */}
            {leadingColumnWidth > 0 && (
              <div
                ref={leadingHeaderRef}
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: leadingColumnWidth,
                  height: headerHeight,
                  zIndex: 2,
                  background: '#fafafa',
                  borderRight: '1px solid #d9d9d9',
                  borderBottom: '1px solid #f0f0f0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  willChange: 'transform',
                }}
              >
                {renderLeadingHeader?.()}
              </div>
            )}
            {/* 表头-main */}
            {virtualCols.map((vc) => {
              const pos = stretchedColumnPositions[vc.index]
              if (!pos) return null
              return renderHeaderCell(pos.col, pos.left + mainLeftOffset, pos.width, vc.index)
            })}
          </div>

          {/* 主体行 */}
          {virtualRows.map((vr) => {
            const row = data[vr.index]
            if (!row) return null
            const rowCls = rowClassName?.(row, vr.index)
            return (
              <div
                key={vr.key}
                className={rowCls ? `vg-row ${rowCls}` : 'vg-row'}
                style={{
                  position: 'absolute',
                  top: vr.start + headerHeight,
                  left: 0,
                  width: totalWidth + mainLeftOffset,
                  height: rowHeight,
                }}
              >
                {virtualCols.map((vc) => {
                  const pos = stretchedColumnPositions[vc.index]
                  if (!pos) return null
                  return renderBodyCell(row, pos.col, pos.left + mainLeftOffset, pos.width, vr.index, vc.index)
                })}
              </div>
            )
          })}

          {/* cell selection highlight overlay: primary rect + ctrl+click extras.
              Highlighted cells are collected per column, deduplicated (shift+click may
              re-cover ctrl+click extras), vertically consecutive rows merged into runs,
              then horizontally adjacent runs (consecutive columns with identical span)
              merged into one rect -- pure rectangle drags render as a single rect with
              no doubled borders anywhere. Scrolls with the content layer naturally. */}
          {(() => {
            // per-column deduped row sets
            const byCol = new Map<number, Set<number>>()
            if (cellSelection) {
              const minR = Math.min(cellSelection.startRow, cellSelection.endRow)
              const maxR = Math.max(cellSelection.startRow, cellSelection.endRow)
              const minC = Math.min(cellSelection.startCol, cellSelection.endCol)
              const maxC = Math.max(cellSelection.startCol, cellSelection.endCol)
              const clampedMax = Math.min(maxR, data.length - 1)
              if (minR <= data.length - 1) {
                for (let c = minC; c <= maxC; c++) {
                  let set = byCol.get(c)
                  if (!set) { set = new Set(); byCol.set(c, set) }
                  for (let r = minR; r <= clampedMax; r++) set.add(r)
                }
              }
            }
            if (extraSelectedCells) {
              for (const { row, col } of extraSelectedCells) {
                let set = byCol.get(col)
                if (!set) { set = new Set(); byCol.set(col, set) }
                set.add(row)
              }
            }
            // vertical runs per column, then horizontal merge of identical runs
            const rects: { colStart: number; colEnd: number; startRow: number; rowCount: number }[] = []
            const sortedCols = [...byCol.keys()].sort((a, b) => a - b)
            for (const col of sortedCols) {
              const rowList = [...byCol.get(col)!].sort((a, b) => a - b)
              let start = rowList[0]
              let count = 1
              const flush = () => {
                // try extending a rect in the previous column with identical span
                const prev = rects.find((rc) =>
                  rc.colEnd === col - 1 && rc.startRow === start && rc.rowCount === count)
                if (prev) prev.colEnd = col
                else rects.push({ colStart: col, colEnd: col, startRow: start, rowCount: count })
              }
              for (let i = 1; i < rowList.length; i++) {
                if (rowList[i] === rowList[i - 1] + 1) {
                  count++
                } else {
                  flush()
                  start = rowList[i]
                  count = 1
                }
              }
              flush()
            }
            return rects.map(({ colStart, colEnd, startRow, rowCount }) => {
              const posStart = stretchedColumnPositions[colStart]
              const posEnd = stretchedColumnPositions[colEnd]
              if (!posStart || !posEnd || startRow > data.length - 1) return null
              return (
                <div
                  key={`s:${colStart}:${colEnd}:${startRow}:${rowCount}`}
                  style={{
                    position: 'absolute',
                    left: posStart.left + mainLeftOffset,
                    top: headerHeight + startRow * rowHeight,
                    width: posEnd.left + posEnd.width - posStart.left,
                    height: rowCount * rowHeight,
                    border: '2px solid var(--ant-color-primary)',
                    background: 'color-mix(in srgb, var(--ant-color-primary) 10%, transparent)',
                    pointerEvents: 'none',
                    zIndex: 2,
                    boxSizing: 'border-box',
                  }}
                />
              )
            })
          })()}

          {/* selection batch editor: anchored at selection top-left cell. Enter=submit / Esc=cancel / blur=commit */}
          {selectionEdit && (() => {
            const pos = stretchedColumnPositions[selectionEdit.colIndex]
            if (!pos) return null
            return (
              <div
                onMouseDown={(e) => e.stopPropagation()}
                style={{
                  position: 'absolute',
                  left: pos.left + mainLeftOffset,
                  top: headerHeight + selectionEdit.minR * rowHeight,
                  width: pos.width,
                  height: rowHeight,
                  zIndex: 4,
                }}
              >
                <Input
                  autoFocus
                  value={selectionEdit.value}
                  status={selectionEdit.error ? 'error' : undefined}
                  size="small"
                  style={{ position: 'absolute', inset: 0, padding: '0 4px', fontSize: 12, borderRadius: 0 }}
                  onChange={(e) => onSelectionEditChange?.(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      onSelectionEditCancel?.()
                    } else if (e.key === 'Enter') {
                      e.preventDefault()
                      onSelectionEditSubmit?.()
                    } else if (e.key === 'Tab') {
                      e.preventDefault()
                      onSelectionEditNavigate?.(e.shiftKey ? 'prev' : 'next')
                    }
                  }}
                  onBlur={() => onSelectionEditCommit?.()}
                />
              </div>
            )
          })()}

          {/* leading 列（行体）—— 单独叠加层，跟随 scrollLeft 同步移动 */}
          {leadingColumnWidth > 0 && (
            <div
              ref={leadingBodyRef}
              style={{
                position: 'absolute',
                top: headerHeight,
                left: 0,
                width: leadingColumnWidth,
                height: totalHeight,
                zIndex: 2,
                pointerEvents: 'none',
                willChange: 'transform',
                // 不透明底色 —— 防止 cell 的半透明状态色（hover/selected/added/deleted）
                // 透出后面被水平滚动遮挡的主体单元格
                background: '#fff',
              }}
            >
              {virtualRows.map((vr) => {
                const row = data[vr.index]
                if (!row) return null
                const rowCls = rowClassName?.(row, vr.index)
                return (
                  <div
                    key={vr.key}
                    className={rowCls ? `vg-leading-cell ${rowCls}` : 'vg-leading-cell'}
                    style={{
                      position: 'absolute',
                      top: vr.start,
                      left: 0,
                      width: leadingColumnWidth,
                      height: rowHeight,
                      borderRight: '1px solid #d9d9d9',
                      borderBottom: '1px solid #f0f0f0',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 12,
                      color: 'var(--ant-color-text-secondary)',
                      pointerEvents: 'auto',
                      userSelect: 'none',
                      boxSizing: 'border-box',
                    }}
                  >
                    {renderLeadingCell?.(row, vr.index)}
                  </div>
                )
              })}
            </div>
          )}
        </div>
    </div>
      {/* loading 遮罩：相对外层容器居中，不随内容滚动 */}
      {loading && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(255, 255, 255, 0.55)',
            zIndex: 10,
          }}
        >
          <Spin spinning />
        </div>
      )}
    </div>
  )
}

export default React.memo(VirtualGrid)
