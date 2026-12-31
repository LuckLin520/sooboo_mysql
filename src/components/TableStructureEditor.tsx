import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Input, Select, Table, Tabs } from 'antd'
import type { TableColumnsType } from 'antd'
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  KeyOutlined,
  PlusOutlined,
} from '@ant-design/icons'
import MonacoEditor from '@/components/MonacoEditor'
import { Field, ForeignKeyTableOption, TableForeignKey, TableIndex } from '@/types/tableField'
import { applyFieldTypeChange, createEmptyField, genFieldId } from '@/utils/tableFieldUtils'
import { getTypeConfig, getSupportedTypes, getDefaultValueOptions } from '@/utils/TypeConfig'

/** 表级字符集与其常用排序规则（字段级排序规则也按此映射过滤） */
const CHARSET_COLLATIONS: Record<string, string[]> = {
  utf8mb4: ['utf8mb4_unicode_ci', 'utf8mb4_general_ci', 'utf8mb4_0900_ai_ci', 'utf8mb4_bin'],
  utf8: ['utf8_general_ci', 'utf8_unicode_ci', 'utf8_bin'],
  gbk: ['gbk_chinese_ci', 'gbk_bin'],
  latin1: ['latin1_swedish_ci', 'latin1_bin'],
  binary: ['binary'],
}

const ENGINES = ['InnoDB', 'MyISAM', 'MEMORY', 'ARCHIVE', 'CSV', 'BLACKHOLE']

const GROUP_LABELS: { key: string; label: string }[] = [
  { key: 'number', label: '数字类型' },
  { key: 'string', label: '字符串类型' },
  { key: 'date', label: '时间类型' },
  { key: 'binary', label: '二进制类型' },
  { key: 'other', label: '其他类型' },
]

const fieldTypes = getSupportedTypes()

export interface TableStructureEditorProps {
  /** 字段列表（受控） */
  fields: Field[]
  onFieldsChange: (fields: Field[]) => void
  /** 索引列表（受控） */
  indexes: TableIndex[]
  onIndexesChange: (indexes: TableIndex[]) => void
  tableName: string
  onTableNameChange?: (name: string) => void
  tableComment: string
  onTableCommentChange: (comment: string) => void
  engine: string
  onEngineChange: (engine: string) => void
  /** 表字符集/排序规则 */
  charset: string
  onCharsetChange: (charset: string) => void
  collation: string
  onCollationChange: (collation: string) => void
  loading?: boolean
  /** 字段表纵向滚动高度（Tab 全屏与弹窗内高度不同） */
  scrollY?: string
  /** 提供则显示 SQL 预览 Tab（由宿主按自身规则生成） */
  sqlPreview?: string
  /** 提供则显示外键 Tab（宿主持久化外键定义；本表其余列以 fields 为候选） */
  foreignKeys?: TableForeignKey[]
  onForeignKeysChange?: (fks: TableForeignKey[]) => void
  /** 外键可引用的表（含本表之外的其他表；宿主更新表名/列后需同步传入） */
  fkTableOptions?: ForeignKeyTableOption[]
  /** 本表名（外键 Tab 中显示为"本表"） */
  selfTableName?: string
}

/**
 * 表结构编辑器（字段 + 索引 + 表级设置）。
 * 新建表/修改表 Tab 与模型-编辑表弹窗共用的交互组件：
 * 字段表格行内编辑 + 选中行属性面板 + 箭头键导航 + 索引编辑 + 表名/注释/引擎/字符集设置。
 */
const TableStructureEditor: React.FC<TableStructureEditorProps> = ({
  fields,
  onFieldsChange,
  indexes,
  onIndexesChange,
  tableName,
  onTableNameChange,
  tableComment,
  onTableCommentChange,
  engine,
  onEngineChange,
  charset,
  onCharsetChange,
  collation,
  onCollationChange,
  loading,
  scrollY,
  sqlPreview,
  foreignKeys,
  onForeignKeysChange,
  fkTableOptions,
}) => {
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState('fields')

  // 字段表格容器 ref —— 用于通过 data-row-id/data-col 定位跨行的同列单元格
  const fieldsTableRef = useRef<HTMLDivElement>(null)
  // 新增字段后待聚焦的单元格（下一帧 DOM 更新完成后再 focus + select）
  const pendingFocusRef = useRef<{ rowId: string; colKey: string } | null>(null)

  // 选中行被删除后清空选中
  useEffect(() => {
    if (selectedFieldId && !fields.some(f => f.id === selectedFieldId)) {
      setSelectedFieldId(null)
    }
  }, [fields, selectedFieldId])

  // 默认选中第一个字段（新建表打开即选中、修改表结构加载完成后选中首行）
  useEffect(() => {
    if (!selectedFieldId && fields.length > 0) {
      setSelectedFieldId(fields[0].id)
    }
  }, [fields, selectedFieldId])

  // ------------------------------------------------------------------
  // 字段编辑
  // ------------------------------------------------------------------
  const handleFieldChange = useCallback((id: string, field: keyof Field, value: unknown) => {
    onFieldsChange(fields.map(f => {
      if (f.id !== id) return f
      // 勾选主键：追加复合主键顺序并自动置为非空（取消走 handlePrimaryKeyUncheck 整体重排）
      if (field === 'primaryKey') {
        if (value) {
          const maxOrder = Math.max(...fields.map(x => x.primaryKeyOrder || 0))
          return { ...f, primaryKey: true, primaryKeyOrder: maxOrder + 1, notNull: true }
        }
        return { ...f, primaryKey: false, primaryKeyOrder: undefined }
      }
      if (field === 'type') {
        return applyFieldTypeChange(f, value as string)
      }
      return { ...f, [field]: value }
    }))
  }, [fields, onFieldsChange])

  // 取消主键勾选时，重排其余主键的顺序（需整体处理）
  const handlePrimaryKeyUncheck = useCallback((id: string) => {
    const target = fields.find(f => f.id === id)
    const removedOrder = target?.primaryKeyOrder
    if (!removedOrder) {
      handleFieldChange(id, 'primaryKey', false)
      return
    }
    onFieldsChange(fields.map(f => {
      if (f.id === id) return { ...f, primaryKey: false, primaryKeyOrder: undefined }
      if (f.primaryKey && f.primaryKeyOrder && f.primaryKeyOrder > removedOrder) {
        return { ...f, primaryKeyOrder: f.primaryKeyOrder - 1 }
      }
      return f
    }))
  }, [fields, onFieldsChange, handleFieldChange])

  const handlePrimaryKeyChange = useCallback((id: string, checked: boolean) => {
    if (checked) {
      handleFieldChange(id, 'primaryKey', true)
    } else {
      handlePrimaryKeyUncheck(id)
    }
  }, [handleFieldChange, handlePrimaryKeyUncheck])

  const handleSelectedFieldChange = useCallback((field: keyof Field, value: unknown) => {
    if (!selectedFieldId) return
    if (field === 'primaryKey') {
      handlePrimaryKeyChange(selectedFieldId, value as boolean)
      return
    }
    handleFieldChange(selectedFieldId, field, value)
    // charset 变化时，清掉不再匹配的 collation
    if (field === 'charset') {
      handleFieldChange(selectedFieldId, 'collation', undefined)
    }
  }, [selectedFieldId, handleFieldChange, handlePrimaryKeyChange])

  // 添加字段（返回新行 id 供键盘导航聚焦）
  const handleAddField = useCallback((): string => {
    const newField = createEmptyField(fields.length + 1)
    onFieldsChange([...fields, newField])
    setSelectedFieldId(newField.id)
    return newField.id
  }, [fields, onFieldsChange])

  // 聚焦指定行/列的可编辑单元格并全选文字
  const focusCell = useCallback((rowId: string, colKey: string) => {
    const el = fieldsTableRef.current?.querySelector<HTMLInputElement>(
      `input[data-row-id="${rowId}"][data-col="${colKey}"]`,
    )
    if (el) {
      el.focus()
      el.select()
      return true
    }
    return false
  }, [])

  // 字段表格可编辑单元格的上下方向键导航：
  //  - 上/下：移动到同列上一行/下一行单元格并全选文字
  //  - 最后一行按"下"：等同于点击"添加字段"，新增后聚焦新行同列
  const handleCellKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>, record: Field, colKey: string) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    const currentIndex = fields.findIndex(f => f.id === record.id)
    if (currentIndex === -1) return

    if (e.key === 'ArrowDown' && currentIndex === fields.length - 1) {
      e.preventDefault()
      const newId = handleAddField()
      pendingFocusRef.current = { rowId: newId, colKey }
      return
    }

    const nextIndex = e.key === 'ArrowUp' ? currentIndex - 1 : currentIndex + 1
    if (nextIndex < 0 || nextIndex >= fields.length) return
    e.preventDefault()
    focusCell(fields[nextIndex].id, colKey)
  }, [fields, handleAddField, focusCell])

  // 新增字段后 DOM 重渲染完成，再执行待聚焦
  useEffect(() => {
    if (!pendingFocusRef.current) return
    const { rowId, colKey } = pendingFocusRef.current
    pendingFocusRef.current = null
    // rAF 兜底：确保 antd Table 行已挂载
    requestAnimationFrame(() => focusCell(rowId, colKey))
  }, [fields, focusCell])

  const handleDeleteField = useCallback((id: string) => {
    const removed = fields.find(f => f.id === id)
    onFieldsChange(fields.filter(f => f.id !== id))
    if (selectedFieldId === id) {
      setSelectedFieldId(null)
    }
    // 同步清理引用该列的索引与外键（避免悬空引用，提交校验也会拦截）
    if (removed && foreignKeys) {
      const affected = foreignKeys.filter(fk => fk.columns.includes(removed.name))
      if (affected.length > 0) {
        onForeignKeysChange?.(foreignKeys.map(fk => (
          fk.columns.includes(removed.name)
            ? { ...fk, columns: fk.columns.filter(cn => cn !== removed.name) }
            : fk
        )))
      }
    }
  }, [fields, onFieldsChange, selectedFieldId, foreignKeys, onForeignKeysChange])

  const moveField = useCallback((dragIndex: number, hoverIndex: number) => {
    if (dragIndex === hoverIndex) return
    const result = [...fields]
    const [removed] = result.splice(dragIndex, 1)
    result.splice(hoverIndex, 0, removed)
    onFieldsChange(result)
  }, [fields, onFieldsChange])

  // ------------------------------------------------------------------
  // 索引编辑
  // ------------------------------------------------------------------
  const handleAddIndex = useCallback(() => {
    onIndexesChange([...indexes, {
      id: genFieldId(),
      name: `idx_${fields.length > 0 ? fields[0].name : '1'}`,
      columns: [],
      unique: false,
    }])
  }, [indexes, fields, onIndexesChange])

  const updateIndex = useCallback((idxId: string, patch: Partial<TableIndex>) => {
    onIndexesChange(indexes.map(ix => (ix.id === idxId ? { ...ix, ...patch } : ix)))
  }, [indexes, onIndexesChange])

  // ------------------------------------------------------------------
  // 字段表格列
  // ------------------------------------------------------------------
  const columns: TableColumnsType<Field> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (text: string, record: Field) => (
        <Input
          value={text}
          data-row-id={record.id}
          data-col="name"
          onChange={(e) => handleFieldChange(record.id, 'name', e.target.value)}
          onKeyDown={(e) => handleCellKeyDown(e, record, 'name')}
        />
      )
    },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      render: (text: string, record: Field) => (
        <Select
          value={text}
          onChange={(value) => handleFieldChange(record.id, 'type', value)}
          style={{ width: '100%' }}
          showSearch
          // 同时按 type key 与 label（大写显示名）匹配，大小写不敏感
          filterOption={(input, option: { value?: string; label?: string } | undefined) => {
            if (!input) return true
            const keyword = input.toLowerCase()
            const value = String(option?.value ?? '').toLowerCase()
            const label = String(option?.label ?? '').toLowerCase()
            return value.includes(keyword) || label.includes(keyword)
          }}
        >
          {GROUP_LABELS.map(group => (
            <Select.OptGroup key={group.key} label={group.label}>
              {fieldTypes.filter(t => t.group === group.key).map(type => (
                <Select.Option key={type.value} value={type.value} label={type.label}>{type.label}</Select.Option>
              ))}
            </Select.OptGroup>
          ))}
        </Select>
      )
    },
    {
      title: '长度',
      dataIndex: 'length',
      key: 'length',
      width: 70,
      render: (text: string, record: Field) => (
        <Input
          value={text}
          data-row-id={record.id}
          data-col="length"
          onChange={(e) => handleFieldChange(record.id, 'length', e.target.value)}
          onKeyDown={(e) => handleCellKeyDown(e, record, 'length')}
        />
      )
    },
    {
      title: '小数点',
      dataIndex: 'decimal',
      key: 'decimal',
      width: 70,
      render: (text: string, record: Field) => (
        <Input
          value={text}
          data-row-id={record.id}
          data-col="decimal"
          onChange={(e) => handleFieldChange(record.id, 'decimal', e.target.value)}
          onKeyDown={(e) => handleCellKeyDown(e, record, 'decimal')}
        />
      )
    },
    {
      title: '不是 null',
      dataIndex: 'notNull',
      key: 'notNull',
      width: 70,
      render: (text: boolean, record: Field) => (
        <Checkbox
          checked={text}
          onChange={(e) => handleFieldChange(record.id, 'notNull', e.target.checked)}
        />
      ),
      align: 'center'
    },
    {
      title: '主键',
      dataIndex: 'primaryKey',
      key: 'primaryKey',
      width: 90,
      render: (text: boolean, record: Field) => (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Checkbox
            checked={text}
            onChange={(e) => handlePrimaryKeyChange(record.id, e.target.checked)}
          />
          {text && record.primaryKeyOrder && (
            <span style={{ marginLeft: '8px', display: 'flex', alignItems: 'center' }}>
              <KeyOutlined style={{ marginRight: '4px', color: '#ddb500ff' }} />
              {record.primaryKeyOrder}
            </span>
          )}
        </div>
      ),
      align: 'center'
    },
    {
      title: '注释',
      dataIndex: 'comment',
      key: 'comment',
      render: (text: string, record: Field) => (
        <Input
          value={text}
          data-row-id={record.id}
          data-col="comment"
          onChange={(e) => handleFieldChange(record.id, 'comment', e.target.value)}
          onKeyDown={(e) => handleCellKeyDown(e, record, 'comment')}
        />
      )
    },
    {
      title: '操作',
      key: 'action',
      width: 110,
      render: (_: unknown, record: Field, index: number) => (
        <div className="flex items-center gap-0.5">
          <Button
            type="text"
            size="small"
            icon={<ArrowUpOutlined />}
            disabled={index === 0}
            onClick={() => index > 0 && moveField(index, index - 1)}
          />
          <Button
            type="text"
            size="small"
            icon={<ArrowDownOutlined />}
            disabled={index === fields.length - 1}
            onClick={() => index < fields.length - 1 && moveField(index, index + 1)}
          />
          <Button
            type="text"
            size="small"
            danger
            icon={<DeleteOutlined />}
            onClick={() => handleDeleteField(record.id)}
          />
        </div>
      )
    }
  ]

  const selectedField = fields.find(field => field.id === selectedFieldId)
  const columnOptions = fields.map(f => ({ value: f.name, label: f.name }))

  // ------------------------------------------------------------------
  // 外键编辑（提供 foreignKeys/onForeignKeysChange 时启用）
  // ------------------------------------------------------------------
  const updateForeignKey = useCallback((fkId: string, patch: Partial<TableForeignKey>) => {
    onForeignKeysChange?.((foreignKeys || []).map(fk => (fk.id === fkId ? { ...fk, ...patch } : fk)))
  }, [foreignKeys, onForeignKeysChange])

  const handleAddForeignKey = useCallback(() => {
    onForeignKeysChange?.([
      ...(foreignKeys || []),
      {
        id: genFieldId(),
        name: '',
        columns: fields.length > 0 ? [fields[0].name] : [],
        refTable: fkTableOptions?.length ? fkTableOptions[0].name : '',
        refColumns: [],
      },
    ])
  }, [foreignKeys, fields, fkTableOptions, onForeignKeysChange])

  const indexColumns: TableColumnsType<TableIndex> = [
    {
      title: '索引名',
      dataIndex: 'name',
      width: 220,
      render: (_: unknown, idx: TableIndex) => (
        <Input
          size="small"
          value={idx.name}
          onChange={e => updateIndex(idx.id, { name: e.target.value })}
        />
      )
    },
    {
      title: '字段',
      dataIndex: 'columns',
      render: (_: unknown, idx: TableIndex) => (
        <Select
          size="small"
          mode="multiple"
          style={{ width: '100%' }}
          placeholder="选择索引字段"
          value={idx.columns}
          options={columnOptions}
          onChange={cols => updateIndex(idx.id, { columns: cols })}
        />
      )
    },
    {
      title: '唯一',
      dataIndex: 'unique',
      width: 60,
      render: (_: unknown, idx: TableIndex) => (
        <Checkbox
          checked={idx.unique}
          onChange={e => updateIndex(idx.id, { unique: e.target.checked })}
        />
      ),
      align: 'center'
    },
    {
      title: '操作',
      key: 'action',
      width: 50,
      render: (_: unknown, idx: TableIndex) => (
        <Button
          type="text"
          size="small"
          danger
          icon={<DeleteOutlined />}
          onClick={() => onIndexesChange(indexes.filter(ix => ix.id !== idx.id))}
        />
      )
    }
  ]

  const FK_ACTIONS = ['CASCADE', 'SET NULL', 'NO ACTION', 'RESTRICT', 'SET DEFAULT']

  /**
   * 判断某个外键若使用给定组合是否会与其他外键重复（用于下拉禁用已占用选项）：
   * 子表字段 + 引用表 + 引用字段完全相同即视为重复（忽略行自身）。
   */
  const isFkCombinationTaken = (self: TableForeignKey, refColumns: string[], refTable?: string, columns?: string[]): boolean => {
    const fks = foreignKeys || []
    const targetTable = refTable ?? self.refTable
    const targetCols = columns ?? self.columns
    return fks.some(other => {
      if (other.id === self.id) return false
      return JSON.stringify([...other.columns].sort()) === JSON.stringify([...targetCols].sort()) &&
        other.refTable === targetTable &&
        JSON.stringify([...other.refColumns].sort()) === JSON.stringify([...refColumns].sort())
    })
  }

  const fkColumns: TableColumnsType<TableForeignKey> = [
    {
      title: '约束名',
      dataIndex: 'name',
      width: 160,
      render: (_: unknown, fk: TableForeignKey) => (
        <Input
          size="small"
          value={fk.name || ''}
          placeholder="自动生成"
          onChange={e => updateForeignKey(fk.id, { name: e.target.value })}
        />
      )
    },
    {
      title: '本表字段',
      dataIndex: 'columns',
      width: 170,
      render: (_: unknown, fk: TableForeignKey) => (
        <Select
          size="small"
          mode="multiple"
          style={{ width: '100%' }}
          placeholder="选择字段"
          value={fk.columns}
          options={columnOptions.map(o => {
            // 模拟选中该字段后的组合，若与已有其他外键重复则禁用
            const next = fk.columns.includes(o.value) ? fk.columns : [...fk.columns, o.value]
            const taken = !!fk.refTable && fk.refColumns.length > 0 && next.length === fk.refColumns.length && isFkCombinationTaken(fk, fk.refColumns, fk.refTable, next)
            return { ...o, disabled: taken }
          })}
          onChange={cols => updateForeignKey(fk.id, { columns: cols })}
        />
      )
    },
    {
      title: '引用表',
      dataIndex: 'refTable',
      width: 150,
      render: (_: unknown, fk: TableForeignKey) => (
        <Select
          size="small"
          value={fk.refTable || undefined}
          placeholder="选择表"
          showSearch
          optionFilterProp="label"
          options={(fkTableOptions || []).map(t => ({ value: t.name, label: t.name }))}
          onChange={v => updateForeignKey(fk.id, { refTable: v, refColumns: [] })}
        />
      )
    },
    {
      title: '引用字段',
      dataIndex: 'refColumns',
      width: 170,
      render: (_: unknown, fk: TableForeignKey) => {
        const refTableCols = (fkTableOptions || []).find(t => t.name === fk.refTable)?.columns || []
        return (
          <Select
            size="small"
            mode="multiple"
            style={{ width: '100%' }}
            placeholder="选择字段"
            value={fk.refColumns}
            options={refTableCols.map(c => {
              // 模拟选中该字段后的组合，若与已有其他外键重复则禁用
              const next = fk.refColumns.includes(c) ? fk.refColumns : [...fk.refColumns, c]
              const taken = next.length > 0 && next.length === fk.columns.length && isFkCombinationTaken(fk, next)
              return { value: c, label: c, disabled: taken }
            })}
            onChange={cols => updateForeignKey(fk.id, { refColumns: cols })}
          />
        )
      }
    },
    {
      title: 'ON DELETE',
      dataIndex: 'onDelete',
      width: 130,
      render: (_: unknown, fk: TableForeignKey) => (
        <Select
          size="small"
          value={fk.onDelete}
          allowClear
          placeholder="NO ACTION"
          options={FK_ACTIONS.map(a => ({ value: a, label: a }))}
          onChange={v => updateForeignKey(fk.id, { onDelete: v })}
        />
      )
    },
    {
      title: 'ON UPDATE',
      dataIndex: 'onUpdate',
      width: 130,
      render: (_: unknown, fk: TableForeignKey) => (
        <Select
          size="small"
          value={fk.onUpdate}
          allowClear
          placeholder="NO ACTION"
          options={FK_ACTIONS.map(a => ({ value: a, label: a }))}
          onChange={v => updateForeignKey(fk.id, { onUpdate: v })}
        />
      )
    },
    {
      title: '操作',
      key: 'action',
      width: 50,
      render: (_: unknown, fk: TableForeignKey) => (
        <Button
          type="text"
          size="small"
          danger
          icon={<DeleteOutlined />}
          onClick={() => onForeignKeysChange?.((foreignKeys || []).filter(x => x.id !== fk.id))}
        />
      )
    }
  ]

  return (
    <div className="flex h-full flex-col gap-3">
      {/* 表级设置 */}
      <div className="flex flex-wrap items-center gap-2">
        {(onTableNameChange || tableName) && (
          <>
            <span className="w-14 shrink-0 text-right text-xs text-[#595959]">表名</span>
            {onTableNameChange ? (
              <Input
                className="flex-1"
                style={{ maxWidth: 220 }}
                size="small"
                value={tableName}
                onChange={e => onTableNameChange(e.target.value)}
              />
            ) : (
              <span className="text-sm font-medium">{tableName}</span>
            )}
          </>
        )}
        <span className="w-14 shrink-0 text-right text-xs text-[#595959]">注释</span>
        <Input
          className="flex-1"
          style={{ maxWidth: 260 }}
          size="small"
          value={tableComment}
          placeholder="表注释"
          onChange={e => onTableCommentChange(e.target.value)}
        />
        <span className="w-14 shrink-0 text-right text-xs text-[#595959]">引擎</span>
        <Select
          size="small"
          style={{ width: 110 }}
          value={engine || 'InnoDB'}
          options={ENGINES.map(e => ({ value: e, label: e }))}
          onChange={onEngineChange}
        />
        <span className="w-14 shrink-0 text-right text-xs text-[#595959]">字符集</span>
        <Select
          size="small"
          style={{ width: 110 }}
          value={charset || 'utf8mb4'}
          options={Object.keys(CHARSET_COLLATIONS).map(c => ({ value: c, label: c }))}
          onChange={v => {
            onCharsetChange(v)
            onCollationChange(CHARSET_COLLATIONS[v]?.[0] || '')
          }}
        />
        <span className="w-14 shrink-0 text-right text-xs text-[#595959]">排序</span>
        <Select
          size="small"
          style={{ width: 190 }}
          value={collation || CHARSET_COLLATIONS[charset]?.[0] || ''}
          options={(CHARSET_COLLATIONS[charset] || []).map(c => ({ value: c, label: c }))}
          onChange={onCollationChange}
        />
      </div>

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        className="min-h-0 flex-1"
        items={[
          {
            key: 'fields',
            label: `字段 (${fields.length})`,
            children: (
              <div className="flex flex-col gap-2">
                <div ref={fieldsTableRef}>
                  <Table
                    dataSource={fields}
                    columns={columns}
                    rowKey="id"
                    loading={loading}
                    scroll={{ x: 'max-content', y: scrollY || 'calc(100vh - 420px)' }}
                    rowSelection={{
                      type: 'radio',
                      selectedRowKeys: selectedFieldId ? [selectedFieldId] : [],
                      onChange: (selectedRowKeys) => {
                        if (selectedRowKeys.length > 0) {
                          setSelectedFieldId(selectedRowKeys[0] as string)
                        } else {
                          setSelectedFieldId(null)
                        }
                      }
                    }}
                    pagination={false}
                  />
                </div>
                <Button className="self-start" size="small" icon={<PlusOutlined />} onClick={() => handleAddField()}>
                  添加字段
                </Button>

                {/* 字段属性配置：仅当该类型存在表格列以外的属性时才显示 */}
                {selectedField && (() => {
                  const cfg = getTypeConfig(selectedField.type)
                  return cfg && cfg.props.some(p => !['length', 'decimals', 'null', 'comment'].includes(p))
                })() && (
                  <div style={{ padding: '16px', border: '1px solid #e8e8e8', borderRadius: '2px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px' }}>
                      {(() => {
                        const typeConfig = getTypeConfig(selectedField.type)!
                        // 过滤掉已在表格列表中显示的属性
                        const visibleProps = typeConfig.props.filter(prop => !['length', 'decimals', 'null', 'comment'].includes(prop))
                        return visibleProps.map(prop => {
                          switch (prop) {
                            case 'enumValues':
                              return (
                                <div key="enumValues" style={{ minWidth: '320px', flex: 1 }}>
                                  <label style={{ display: 'block', marginBottom: '8px' }}>枚举值（回车确认每一项）</label>
                                  <Select
                                    mode="tags"
                                    value={selectedField.enumValues}
                                    onChange={(values) => handleSelectedFieldChange('enumValues', values)}
                                    style={{ width: '100%' }}
                                    tokenSeparators={[',']}
                                    placeholder="例如：a, b, c"
                                  />
                                </div>
                              )
                            case 'unsigned':
                              return (
                                <div key="unsigned" style={{ minWidth: '150px' }}>
                                  <label style={{ display: 'block', marginBottom: '8px' }}>无符号</label>
                                  <Checkbox
                                    checked={selectedField.unsigned}
                                    onChange={(e) => handleSelectedFieldChange('unsigned', e.target.checked)}
                                  />
                                </div>
                              )
                            case 'zerofill':
                              return (
                                <div key="zerofill" style={{ minWidth: '150px' }}>
                                  <label style={{ display: 'block', marginBottom: '8px' }}>填充零</label>
                                  <Checkbox
                                    checked={selectedField.zeroFill}
                                    onChange={(e) => handleSelectedFieldChange('zeroFill', e.target.checked)}
                                  />
                                </div>
                              )
                            case 'ai':
                              return (
                                <div key="ai" style={{ minWidth: '150px' }}>
                                  <label style={{ display: 'block', marginBottom: '8px' }}>自动递增</label>
                                  <Checkbox
                                    checked={selectedField.autoIncrement}
                                    onChange={(e) => handleSelectedFieldChange('autoIncrement', e.target.checked)}
                                  />
                                </div>
                              )
                            case 'default':
                              return (
                                <div key="default" style={{ minWidth: '200px' }}>
                                  <label style={{ display: 'block', marginBottom: '8px' }}>默认值</label>
                                  <Select
                                    value={selectedField.defaultValue || undefined}
                                    onChange={(value) => handleSelectedFieldChange('defaultValue', value)}
                                    style={{ width: '100%' }}
                                    showSearch
                                    filterOption={() => true}
                                    onSearch={(value) => {
                                      // 当用户输入时，直接设置为默认值
                                      if (value) {
                                        handleSelectedFieldChange('defaultValue', value)
                                      }
                                    }}
                                    optionFilterProp="children"
                                  >
                                    <Select.Option value={undefined} label="未选择">
                                      <span style={{ color: '#999' }}>未选择</span>
                                    </Select.Option>
                                    {getDefaultValueOptions(selectedField.type).map(option => (
                                      <Select.Option key={option.value} value={option.value}>{option.label}</Select.Option>
                                    ))}
                                  </Select>
                                </div>
                              )
                            case 'onUpdateCurrentTimestamp':
                              return (
                                <div key="onUpdateCurrentTimestamp" style={{ minWidth: '150px' }}>
                                  <label style={{ display: 'block', marginBottom: '8px' }}>根据当前时间戳更新</label>
                                  <Checkbox
                                    checked={selectedField.onUpdateCurrentTimestamp || false}
                                    onChange={(e) => handleSelectedFieldChange('onUpdateCurrentTimestamp', e.target.checked)}
                                  />
                                </div>
                              )
                            case 'charset':
                              return (
                                <div key="charset" style={{ minWidth: '150px' }}>
                                  <label style={{ display: 'block', marginBottom: '8px' }}>字符集</label>
                                  <Select
                                    value={selectedField.charset}
                                    onChange={(value) => handleSelectedFieldChange('charset', value ?? undefined)}
                                    style={{ width: '100%' }}
                                    allowClear
                                    placeholder={`继承表 (${charset})`}
                                  >
                                    {Object.keys(CHARSET_COLLATIONS).filter(c => c !== 'binary').map(c => (
                                      <Select.Option key={c} value={c}>{c}</Select.Option>
                                    ))}
                                  </Select>
                                </div>
                              )
                            case 'collation':
                              return (
                                <div key="collation" style={{ minWidth: '190px' }}>
                                  <label style={{ display: 'block', marginBottom: '8px' }}>排序规则</label>
                                  <Select
                                    value={selectedField.collation}
                                    onChange={(value) => handleSelectedFieldChange('collation', value ?? undefined)}
                                    style={{ width: '100%' }}
                                    allowClear
                                    placeholder={`继承表 (${collation})`}
                                  >
                                    {(CHARSET_COLLATIONS[selectedField.charset || charset] || []).map(c => (
                                      <Select.Option key={c} value={c}>{c}</Select.Option>
                                    ))}
                                  </Select>
                                </div>
                              )
                            default:
                              return null
                          }
                        })
                      })()}
                    </div>
                  </div>
                )}
              </div>
            ),
          },
          {
            key: 'indexes',
            label: `索引 (${indexes.length})`,
            children: (
              <div className="flex flex-col gap-2">
                <Table
                  size="small"
                  rowKey="id"
                  dataSource={indexes}
                  columns={indexColumns}
                  pagination={false}
                  locale={{ emptyText: '暂无索引（主键在「字段」页勾选）' }}
                  scroll={{ y: scrollY || 'calc(100vh - 420px)' }}
                />
                <Button className="self-start" size="small" icon={<PlusOutlined />} onClick={handleAddIndex}>
                  添加索引
                </Button>
              </div>
            ),
          },
          ...(foreignKeys && onForeignKeysChange
            ? [{
                key: 'foreignKeys',
                label: `外键 (${foreignKeys.length})`,
                children: (
                  <div className="flex flex-col gap-2">
                    <Table
                      size="small"
                      rowKey="id"
                      dataSource={foreignKeys}
                      columns={fkColumns}
                      pagination={false}
                      locale={{ emptyText: '暂无外键' }}
                      scroll={{ x: 'max-content', y: scrollY || 'calc(100vh - 420px)' }}
                    />
                    <Button className="self-start" size="small" icon={<PlusOutlined />} onClick={handleAddForeignKey} disabled={!fkTableOptions?.length}>
                      添加外键
                    </Button>
                  </div>
                ),
              }]
            : []),
          ...(sqlPreview !== undefined
            ? [{
                key: 'sql',
                label: 'SQL 预览',
                children: (
                  <div className="border border-[#e8e8e8]" style={{ height: scrollY || 'calc(100vh - 420px)' }}>
                    <MonacoEditor
                      language="mysql"
                      value={sqlPreview}
                      options={{
                        readOnly: true,
                        automaticLayout: true,
                        minimap: { enabled: false },
                        folding: false,
                        scrollBeyondLastLine: false,
                        contextmenu: false,
                        fontSize: 12,
                      }}
                    />
                  </div>
                ),
              }]
            : []),
        ]}
      />
    </div>
  )
}

export default TableStructureEditor
