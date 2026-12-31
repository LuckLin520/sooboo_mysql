import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Input, Tooltip, Dropdown, DatePicker, TimePicker } from 'antd'
import type { MenuProps } from 'antd'
import dayjs from 'dayjs'
import { formatCellValue } from '@/utils/cellEditUtils'
import { showOverflowTitle } from '@/utils/overflowTitle'

const DATE_TYPE = 'date'
const DATETIME_TYPES = ['datetime', 'timestamp']
const TIME_TYPE = 'time'

const STRING_BASE_TYPES = new Set([
  'char', 'varchar',
  'tinytext', 'text', 'mediumtext', 'longtext',
  'binary', 'varbinary',
  'tinyblob', 'blob', 'mediumblob', 'longblob',
  'enum', 'set', 'json',
])

function getBaseType(columnType: string): string {
  if (!columnType) return ''
  return columnType.match(/^(\w+)/)?.[1]?.toLowerCase() || ''
}

function getDateMode(columnType: string): 'date' | 'datetime' | 'time' | null {
  const baseType = getBaseType(columnType)
  if (baseType === DATE_TYPE) return 'date'
  if (DATETIME_TYPES.includes(baseType)) return 'datetime'
  if (baseType === TIME_TYPE) return 'time'
  return null
}

function isStringType(columnType: string): boolean {
  return STRING_BASE_TYPES.has(getBaseType(columnType))
}

export interface VirtualCellProps {
  /** 当前行对象 */
  record: any
  /** 列字段名 */
  dataIndex: string
  /** 列 SQL 类型，用于决定编辑器形态 */
  columnType: string
  /** 列是否允许 NULL —— 控制右键「设为 NULL」是否可用 */
  nullable?: boolean
  /** 列是否能由 DB 自动填充（auto_increment 或有显式默认值）—— 新增行允许设为 NULL，
   *  即使 nullable=false，因为 INSERT 时会省略此字段让 DB 自动生成 */
  autoFillable?: boolean
  /** 是否可编辑 */
  editable: boolean
  /** 是否为新增行（用于初始校验） */
  isNewRow: boolean
  /** 单元格高度（保留 prop 以备未来用，目前编辑器/viewer 都填满父级） */
  height?: number
  /** 数据版本号 —— 外部刷新时递增，cell 监听此值变化以强制清空内部编辑/校验态 */
  dataRevision?: number
  /** 保存回调 */
  onSave?: (record: any, dataIndex: string, value: any) => void
  /** 校验函数：返回错误字符串或 null。第三个参数告知校验是否运行在新增行上下文 */
  validate?: (dataIndex: string, value: any, isNewRow: boolean) => string | null
  /** 行索引 -- 供选区动作判断该 cell 是否在多选区内 */
  rowIndex?: number
  /** 选区动作：多 cell 选区存在且包含该 cell 时执行批量操作（copy/null/empty）并返回 true；
   *  paste 面向整个选区（单 cell 选区 = 粘到当前格），不看右击位置；
   *  否则返回 false，由 cell 自行走单值逻辑 */
  onSelectionAction?: (action: 'copy' | 'null' | 'empty' | 'paste', rowIndex: number, field: string) => boolean
  /** 当前选区是否跨列 -- 多列选区下隐藏「设为NULL/设为空字符」（批量设值仅支持单列），复制保留 */
  multiColSelection?: boolean
  /** 编辑请求令牌：变化时立即进入编辑态（Tab 从相邻单元格导航过来时使用） */
  editRequest?: number
  /** 编辑器内 Tab/Shift+Tab：提交当前值并导航到相邻单元格 */
  onEditNavigate?: (rowIndex: number, field: string, dir: 'next' | 'prev') => void
}

/**
 * 虚拟表格单元格 —— viewer/editor 双态。
 * 默认渲染纯 div 文本，点击/聚焦后才挂载真实编辑器，失焦销毁。
 * 这是性能关键：1 万行 × 30 列也不会挂载 30 万个编辑器实例。
 */
const VirtualCell: React.FC<VirtualCellProps> = ({
  record,
  dataIndex,
  columnType,
  nullable = true,
  autoFillable = false,
  editable,
  isNewRow,
  dataRevision,
  onSave,
  validate,
  rowIndex,
  onSelectionAction,
  multiColSelection,
  editRequest,
  onEditNavigate,
}) => {
  const [editing, setEditing] = useState(false)
  const [editValue, setEditValue] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  // 日期/时间选择弹层开关：双击进入编辑时自动展开；Tab 导航进入时关闭（避免弹层突兀弹出），
  // 用户仍可点日历图标展开
  const [pickerOpen, setPickerOpen] = useState(true)
  const inputRef = useRef<any>(null)

  const currentValue = record?.[dataIndex]
  const isNullValue = currentValue === null

  const dateMode = getDateMode(columnType)
  const allowSetEmpty = isStringType(columnType)
  // 「设为 NULL」可见性：
  //  - 列本身允许 NULL → 一直可用
  //  - 列不允许 NULL，但新增行 + 列可由 DB 自动填充（auto_increment / DEFAULT）→ 也允许，
  //    保存时该字段会从 INSERT 中省略，由 DB 生成
  const allowSetNull = nullable || (isNewRow && autoFillable)

  // 新增行：初始就执行一次校验，让必填空字段立即标红
  useEffect(() => {
    if (isNewRow && validate) {
      const err = validate(dataIndex, currentValue, isNewRow)
      setError(err)
    }
    // 仅 isNewRow / dataIndex 变化时触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNewRow, dataIndex])

  // record 引用变化时的处理：
  //  - 仅当本列的值（record[dataIndex]）真的变了，才重置编辑/校验态
  //    （这意味着外部刷新或本列被保存：合法值清错误，非法值保留错误）
  //  - 否则只是同行其它 cell 被编辑导致的引用变化，保留本 cell 的错误/输入状态
  const lastValueRef = useRef<any>(currentValue)
  useEffect(() => {
    if (lastValueRef.current === currentValue) return
    lastValueRef.current = currentValue
    setEditing(false)
    setEditValue(undefined)
    setFocused(false)
    // 不论新旧行，都跑一次校验 —— commit 把非法值写回 data 后，
    // 这里能基于新 currentValue 维持错误标记
    if (validate) {
      setError(validate(dataIndex, currentValue, isNewRow))
    } else {
      setError(null)
    }
    // 只关心 currentValue 变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentValue])

  // dataRevision 变化（外部刷新/分页/筛选/排序）→ 强制清空所有内部编辑态
  // 即使本列值碰巧未变，也要丢弃用户先前输入的非法值
  useEffect(() => {
    if (dataRevision === undefined) return
    setEditing(false)
    setEditValue(undefined)
    setFocused(false)
    lastValueRef.current = currentValue
    if (isNewRow && validate) {
      setError(validate(dataIndex, currentValue, isNewRow))
    } else {
      setError(null)
    }
    // 只在 dataRevision 变化时触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataRevision])

  // 进入编辑模式后聚焦并全选内容 -- 双击编辑时便于直接覆盖输入
  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus?.()
      inputRef.current.select?.()
    }
  }, [editing])

  // 外部编辑请求（Tab 从相邻 cell 导航过来）：令牌变化即进入编辑态。
  // 不自动弹日期/时间选择弹层（openPicker=false），避免滚动虚拟卸载重挂载时弹层自动弹出
  useEffect(() => {
    if (editRequest !== undefined) {
      enterEdit(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editRequest])

  const doValidate = useCallback((val: any): string | null => {
    if (!validate) return null
    return validate(dataIndex, val, isNewRow)
  }, [validate, dataIndex, isNewRow])

  // openPicker：双击进入时自动展开日期/时间弹层；Tab 导航进入时仅聚焦输入框不弹层
  const enterEdit = useCallback((openPicker = true) => {
    if (!editable) return
    setEditValue(undefined)
    setFocused(true)
    setEditing(true)
    setPickerOpen(openPicker)
  }, [editable])

  const commit = useCallback((val: string) => {
    const err = doValidate(val)
    const original = record?.[dataIndex]
    const isChanged = original === null || val !== formatCellValue(original, columnType)
    // 即使校验失败也保存到 data —— 这样：
    //  1. cell 显示的就是用户真正输入的值（含错误值）
    //  2. handleSave 时能集中查到所有非法字段
    //  3. cell 保留红色错误标记直到值被改正或刷新
    if (isChanged) {
      onSave?.(record, dataIndex, val)
    }
    if (err) {
      setError(err)
      setEditValue(val)
      // 保持 editing 态，让用户可以继续修正
      return false
    }
    setError(null)
    setEditValue(undefined)
    setFocused(false)
    setEditing(false)
    return true
  }, [doValidate, record, dataIndex, onSave, columnType])

  const cancel = useCallback(() => {
    setEditValue(undefined)
    const err = isNewRow ? doValidate(record?.[dataIndex]) : null
    setError(err)
    setFocused(false)
    setEditing(false)
  }, [doValidate, isNewRow, record, dataIndex])

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setEditValue(e.target.value)
    const err = doValidate(e.target.value)
    setError(err)
  }, [doValidate])

  const handleInputFocus = useCallback(() => {
    setFocused(true)
  }, [])

  const handleInputBlur = useCallback(() => {
    setFocused(false)
    if (editValue === undefined) {
      // 没改过，直接退出
      setEditing(false)
      return
    }
    commit(editValue)
  }, [editValue, commit])

  const handleInputKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      cancel()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (editValue !== undefined) {
        commit(editValue)
      } else {
        setEditing(false)
      }
    } else if (e.key === 'Tab') {
      e.preventDefault()
      // Tab：强制提交（与失焦同语义 -- 非法值也写入并保留红色标记）后导航到相邻 cell
      if (editValue !== undefined) {
        const original = record?.[dataIndex]
        const isChanged = original === null || editValue !== formatCellValue(original, columnType)
        if (isChanged) onSave?.(record, dataIndex, editValue)
        setError(doValidate(editValue))
      }
      setEditValue(undefined)
      setFocused(false)
      setEditing(false)
      if (rowIndex != null) onEditNavigate?.(rowIndex, dataIndex, e.shiftKey ? 'prev' : 'next')
    }
  }, [editValue, commit, cancel, record, dataIndex, onSave, columnType, doValidate, onEditNavigate, rowIndex])

  const handleSetNull = useCallback(() => {
    if (!editable) return
    const err = doValidate(null)
    if (err) {
      setError(err)
      return
    }
    onSave?.(record, dataIndex, null)
    setError(null)
    setEditValue(undefined)
    setEditing(false)
  }, [editable, doValidate, onSave, record, dataIndex])

  const handleSetEmpty = useCallback(() => {
    if (!editable) return
    const err = doValidate('')
    if (err) {
      setError(err)
      return
    }
    onSave?.(record, dataIndex, '')
    setError(null)
    setEditValue(undefined)
    setEditing(false)
  }, [editable, doValidate, onSave, record, dataIndex])

  const handleCopyValue = useCallback(() => {
    const val = record?.[dataIndex]
    if (val !== null && val !== undefined) {
      navigator.clipboard.writeText(formatCellValue(val, columnType))
    }
  }, [record, dataIndex, columnType])

  // 选区动作路由：多 cell 选区包含本 cell 时批量执行，否则回落单 cell 逻辑。
  // 点击菜单时动态判断（父组件读最新 selection），不受渲染时序/antd 菜单快照影响
  const runSelectionAction = (action: 'copy' | 'null' | 'empty' | 'paste'): boolean => {
    if (rowIndex == null || !onSelectionAction) return false
    return onSelectionAction(action, rowIndex, dataIndex)
  }
  const contextMenuItems: MenuProps['items'] = (() => {
    const items: NonNullable<MenuProps['items']> = [
      { key: 'copyValue', label: '复制值', onClick: () => { if (!runSelectionAction('copy')) handleCopyValue() } },
    ]
    if (editable) {
      // 粘贴目标 = 整个选区；单 cell 选区即粘贴到当前格。父组件内部做形状/格式校验
      items.push({ key: 'pasteSelection', label: '粘贴到选区', onClick: () => { runSelectionAction('paste') } })
    }
    if (editable && allowSetNull && !multiColSelection) {
      items.push({ key: 'setNull', label: '设为NULL', onClick: () => { if (!runSelectionAction('null')) handleSetNull() } })
    }
    if (editable && allowSetEmpty && !multiColSelection) {
      items.push({ key: 'setEmpty', label: '设为空字符', onClick: () => { if (!runSelectionAction('empty')) handleSetEmpty() } })
    }
    return items
  })()

  const handleDateChange = useCallback((date: dayjs.Dayjs | null) => {
    if (!date) return
    let formatted: string
    if (dateMode === 'date') {
      formatted = date.format('YYYY-MM-DD')
    } else if (dateMode === 'datetime') {
      formatted = date.format('YYYY-MM-DD HH:mm:ss')
    } else {
      formatted = date.format('HH:mm:ss')
    }
    commit(formatted)
  }, [dateMode, commit])

  const handleDateOpenChange = useCallback((open: boolean) => {
    if (open) {
      setPickerOpen(true)
      return
    }
    setPickerOpen(false)
    setEditValue(undefined)
    setError(null)
    setFocused(false)
    setEditing(false)
  }, [])

  // 日期/时间 picker 编辑器 Tab：退出编辑并导航到相邻 cell。
  // 日期选择通过 onChange 已即时提交，这里无需再提交输入框残留文本
  const handlePickerKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault()
      setEditValue(undefined)
      setError(null)
      setFocused(false)
      setEditing(false)
      setPickerOpen(false)
      if (rowIndex != null) onEditNavigate?.(rowIndex, dataIndex, e.shiftKey ? 'prev' : 'next')
    }
  }, [rowIndex, dataIndex, onEditNavigate])

  // ---- viewer 渲染 ----
  // 注意：editing 模式 + 错误展示不互斥。即使没在编辑，新增行也可能展示错误高亮。
  if (!editing) {
    const showValue = currentValue
    const isShowNull = showValue === null || showValue === undefined
    const viewer = (
      <div
        onDoubleClick={editable ? () => enterEdit() : undefined}
        style={{
          height: '100%',
          width: '100%',
          padding: '0 4px',
          display: 'flex',
          alignItems: 'center',
          // viewer 态统一默认箭头光标（文字上不显示 I 形文本光标，编辑态由 Input 自身接管）
          cursor: 'default',
          // viewer 态禁止选中文本（复制走右键菜单/Ctrl+C 选区语义，避免与拖拽选择冲突）
          userSelect: 'none',
          background: error ? '#ffbcbc' : undefined,
          boxSizing: 'border-box',
          overflow: 'hidden',
        }}
      >
        <span
          onMouseEnter={showOverflowTitle}
          style={{
            display: 'block',
            width: '100%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            color: isShowNull ? '#999' : undefined,
            fontSize: isShowNull ? 11 : 12,
          }}
        >
          {isShowNull ? 'NULL' : formatCellValue(showValue, columnType)}
        </span>
      </div>
    )

    // 不可编辑也允许复制值
    // 注意：Dropdown 必须在最外层 —— antd v6 的 Dropdown 不是 forwardRef，
    // 若让 Tooltip 包 Dropdown，Tooltip 会尝试给 Dropdown 加 ref 触发 warning。
    // 校验失败原因仅在编辑态（focus）显示，viewer 态只保留红色背景作为视觉标记。
    return (
      <Dropdown menu={{ items: contextMenuItems }} trigger={['contextMenu']}>
        {viewer}
      </Dropdown>
    )
  }

  // ---- editor 渲染 ----
  const displayInputValue = editValue !== undefined ? editValue : (isNullValue ? '' : formatCellValue(currentValue, columnType))
  const dayjsVal = (() => {
    if (!dateMode) return null
    const raw = displayInputValue
    if (!raw) return null
    const fmt = dateMode === 'time' ? 'HH:mm:ss' : (dateMode === 'date' ? 'YYYY-MM-DD' : 'YYYY-MM-DD HH:mm:ss')
    const d = dayjs(raw, fmt, true)
    return d.isValid() ? d : null
  })()

  const editorContent = dateMode ? (
    dateMode === 'time' ? (
      <TimePicker
        ref={inputRef}
        value={dayjsVal}
        onChange={handleDateChange}
        onOpenChange={handleDateOpenChange}
        onKeyDown={handlePickerKeyDown}
        format="HH:mm:ss"
        size="small"
        style={{ position: 'absolute', inset: 0, width: '100%' }}
        status={error ? 'error' : undefined}
        placeholder="HH:mm:ss"
        open={pickerOpen}
      />
    ) : (
      <DatePicker
        ref={inputRef}
        value={dayjsVal}
        onChange={handleDateChange}
        onOpenChange={handleDateOpenChange}
        onKeyDown={handlePickerKeyDown}
        showTime={dateMode === 'datetime' ? { defaultValue: dayjs('00:00:00', 'HH:mm:ss') } : false}
        format={dateMode === 'datetime' ? 'YYYY-MM-DD HH:mm:ss' : 'YYYY-MM-DD'}
        size="small"
        style={{ position: 'absolute', inset: 0, width: '100%' }}
        status={error ? 'error' : undefined}
        placeholder={dateMode === 'datetime' ? 'YYYY-MM-DD HH:mm:ss' : 'YYYY-MM-DD'}
        open={pickerOpen}
      />
    )
  ) : (
    <Input
      ref={inputRef}
      value={displayInputValue}
      status={error ? 'error' : undefined}
      size="small"
      style={{ position: 'absolute', inset: 0, padding: '0 4px', fontSize: 12, borderRadius: 0 }}
      onChange={handleInputChange}
      onFocus={handleInputFocus}
      onBlur={handleInputBlur}
      onKeyDown={handleInputKeyDown}
    />
  )

  return (
    <Dropdown menu={{ items: contextMenuItems }} trigger={['contextMenu']}>
      <Tooltip title={error || ''} color="#ff4d4f" open={focused && !!error}>
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 3,
            boxSizing: 'border-box',
          }}
        >
          {editorContent}
        </div>
      </Tooltip>
    </Dropdown>
  )
}

// 浅比较 props，避免无关行的重渲染
export default React.memo(VirtualCell, (prev, next) => {
  return (
    prev.record === next.record &&
    prev.record?.[prev.dataIndex] === next.record?.[next.dataIndex] &&
    prev.dataIndex === next.dataIndex &&
    prev.columnType === next.columnType &&
    prev.nullable === next.nullable &&
    prev.autoFillable === next.autoFillable &&
    prev.editable === next.editable &&
    prev.isNewRow === next.isNewRow &&
    prev.dataRevision === next.dataRevision &&
    prev.onSave === next.onSave &&
    prev.validate === next.validate &&
    prev.rowIndex === next.rowIndex &&
    prev.onSelectionAction === next.onSelectionAction &&
    prev.multiColSelection === next.multiColSelection &&
    prev.editRequest === next.editRequest &&
    prev.onEditNavigate === next.onEditNavigate
  )
})
