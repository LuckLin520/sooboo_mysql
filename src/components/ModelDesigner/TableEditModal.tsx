import React, { useEffect, useState } from 'react'
import { Button, Space } from 'antd'
import ResizableModal from '@/components/ResizableModal/ResizableModal'
import TableStructureEditor from '@/components/TableStructureEditor'
import messageService from '@/services/messageService'
import { ModelDoc, ModelTable } from '@/types/model'
import { Field, ForeignKeyTableOption, TableForeignKey, TableIndex } from '@/types/tableField'
import {
  fieldToModelColumn,
  modelColumnToField,
  modelIndexToTableIndex,
  tableIndexToModelIndex,
  validateTableStructure,
} from '@/utils/tableFieldUtils'
import { generateCreateTableSql } from '@/utils/modelSqlUtils'

export interface TableEditModalProps {
  open: boolean
  table: ModelTable | null
  /** 新建表草稿入口（与编辑已有表共用同一弹窗，仅标题措辞不同） */
  isNew?: boolean
  /** 提供则启用外键 Tab：编辑 doc.relations 中本表作为子表的外键 */
  doc?: ModelDoc | null
  onCancel: () => void
  /** 确认保存（Modal 内已完成基础校验）；返回错误信息则保持弹窗打开。提供 doc 时 foreignKeys 一并返回 */
  onOk: (table: ModelTable, foreignKeys?: TableForeignKey[]) => string | void
}

/** 由编辑器状态拼出模型表（SQL 预览与提交共用；保留原表 id 与画布坐标） */
const buildModelTable = (base: ModelTable, fields: Field[], indexes: TableIndex[], name: string, comment: string, engine: string, charset: string, collation: string): ModelTable => ({
  ...base,
  name,
  comment,
  engine,
  charset,
  collation,
  columns: fields.map(fieldToModelColumn),
  indexes: indexes.map(tableIndexToModelIndex),
})

const TableEditModal: React.FC<TableEditModalProps> = ({ open, table, isNew, doc, onCancel, onOk }) => {
  const [base, setBase] = useState<ModelTable | null>(null)
  const [fields, setFields] = useState<Field[]>([])
  const [indexes, setIndexes] = useState<TableIndex[]>([])
  const [foreignKeys, setForeignKeys] = useState<TableForeignKey[]>([])
  const [tableName, setTableName] = useState('')
  const [tableComment, setTableComment] = useState('')
  const [engine, setEngine] = useState('InnoDB')
  const [charset, setCharset] = useState('utf8mb4')
  const [collation, setCollation] = useState('utf8mb4_general_ci')

  useEffect(() => {
    if (!open || !table) return
    // 深拷贝编辑，取消不落盘
    const draft = JSON.parse(JSON.stringify(table)) as ModelTable
    setBase(draft)
    setFields(draft.columns.map(modelColumnToField))
    setIndexes(draft.indexes.map(modelIndexToTableIndex))
    setTableName(draft.name)
    setTableComment(draft.comment)
    setEngine(draft.engine || 'InnoDB')
    setCharset(draft.charset || 'utf8mb4')
    setCollation(draft.collation || 'utf8mb4_general_ci')
    // 外键：取文档中本表作为子表（fromTableId）的关系
    if (doc) {
      const selfFks: TableForeignKey[] = doc.relations
        .filter(rel => rel.fromTableId === draft.id)
        .map(rel => {
          const toTable = doc.tables.find(t => t.id === rel.toTableId)
          return {
            id: rel.id,
            name: rel.name || '',
            columns: rel.fromColumns,
            refTable: toTable?.name || '',
            refColumns: rel.toColumns,
            onDelete: rel.onDelete,
            onUpdate: rel.onUpdate,
          }
        })
      setForeignKeys(selfFks)
    } else {
      setForeignKeys([])
    }
  }, [open, table, doc])

  if (!base) return null

  // 外键可引用表：文档中除本表外的其他表（列取最新名）+ 本表自身（显示当前输入中的表名，自引用场景）
  const fkTableOptions: ForeignKeyTableOption[] = doc
    ? (doc.tables
        .filter(t => t.id !== base.id)
        .map(t => ({ name: t.name, columns: t.columns.map(c => c.name) }))
        .concat([{ name: tableName.trim() || base.name, columns: fields.map(f => f.name) }]))
    : []

  const handleConfirm = () => {
    if (!tableName.trim()) {
      messageService.warning('表名不能为空')
      return
    }
    const err = validateTableStructure(fields, indexes, doc ? foreignKeys : undefined, doc ? fkTableOptions : undefined)
    if (err) {
      messageService.warning(err)
      return
    }
    const commitErr = onOk(buildModelTable(base, fields, indexes, tableName.trim(), tableComment, engine, charset, collation), foreignKeys)
    if (commitErr) {
      messageService.warning(commitErr)
    }
  }

  return (
    <ResizableModal
      title={`${isNew ? '新建表' : '编辑表'} - ${tableName || '未命名'}`}
      open={open}
      onCancel={onCancel}
      width={1120}
      footer={
        <Space>
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" onClick={handleConfirm}>确定</Button>
        </Space>
      }
    >
      <div className="h-full">
        <TableStructureEditor
          fields={fields}
          onFieldsChange={setFields}
          indexes={indexes}
          onIndexesChange={setIndexes}
          tableName={tableName}
          onTableNameChange={setTableName}
          tableComment={tableComment}
          onTableCommentChange={setTableComment}
          engine={engine}
          onEngineChange={setEngine}
          charset={charset}
          onCharsetChange={setCharset}
          collation={collation}
          onCollationChange={setCollation}
          scrollY="calc(100vh - 560px)"
          sqlPreview={generateCreateTableSql(buildModelTable(base, fields, indexes, tableName || 'NewTable', tableComment, engine, charset, collation))}
          foreignKeys={foreignKeys}
          onForeignKeysChange={doc ? setForeignKeys : undefined}
          fkTableOptions={fkTableOptions}
        />
      </div>
    </ResizableModal>
  )
}

export default TableEditModal

