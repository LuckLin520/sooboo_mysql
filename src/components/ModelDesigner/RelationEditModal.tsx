import React, { useEffect, useMemo, useState } from 'react'
import { Input, Select, Form } from 'antd'
import ResizableModal from '@/components/ResizableModal/ResizableModal'
import messageService from '@/services/messageService'
import { FkAction, ModelDoc, ModelRelation } from '@/types/model'

const FK_ACTIONS: FkAction[] = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT']

export interface RelationEditModalProps {
  open: boolean
  doc: ModelDoc
  /** 待编辑的外键；新增时为 null 且需给 defaultFromTableId */
  relation: ModelRelation | null
  /** 新增时默认子表 */
  defaultFromTableId?: string
  onCancel: () => void
  onOk: (relation: ModelRelation) => void
}

const RelationEditModal: React.FC<RelationEditModalProps> = ({
  open, doc, relation, defaultFromTableId, onCancel, onOk,
}) => {
  const [draft, setDraft] = useState<ModelRelation | null>(null)

  useEffect(() => {
    if (!open) return
    if (relation) {
      setDraft(JSON.parse(JSON.stringify(relation)))
    } else {
      setDraft({
        id: `rel_${Date.now()}`,
        name: '',
        fromTableId: defaultFromTableId || '',
        fromColumns: [],
        toTableId: '',
        toColumns: [],
        onDelete: undefined,
        onUpdate: undefined,
      })
    }
  }, [open, relation, defaultFromTableId])

  const fromTable = useMemo(
    () => doc.tables.find(t => t.id === draft?.fromTableId),
    [doc.tables, draft?.fromTableId],
  )
  const toTable = useMemo(
    () => doc.tables.find(t => t.id === draft?.toTableId),
    [doc.tables, draft?.toTableId],
  )

  if (!draft) return null

  const update = (patch: Partial<ModelRelation>) => setDraft(prev => (prev ? { ...prev, ...patch } : prev))

  const tableOptions = doc.tables.map(t => ({ value: t.id, label: t.name }))
  const fromColumnOptions = (fromTable?.columns || []).map(c => ({ value: c.name, label: c.name }))
  const toColumnOptions = (toTable?.columns || []).map(c => ({ value: c.name, label: c.name }))

  const handleOk = () => {
    if (!draft.fromTableId) {
      messageService.warning('请选择子表（外键所在表）')
      return
    }
    if (draft.fromColumns.length === 0) {
      messageService.warning('请选择子表字段')
      return
    }
    if (!draft.toTableId) {
      messageService.warning('请选择父表（被引用表）')
      return
    }
    if (draft.toColumns.length !== draft.fromColumns.length) {
      messageService.warning('父表字段数量需与子表字段一致')
      return
    }
    if (!draft.fromColumns.every(cn => fromTable?.columns.some(c => c.name === cn))) {
      messageService.warning('子表字段已被删除，请重新选择')
      return
    }
    if (!draft.toColumns.every(cn => toTable?.columns.some(c => c.name === cn))) {
      messageService.warning('父表字段已被删除，请重新选择')
      return
    }
    // 完全相同的外键组合（子表+子表字段+父表+父表字段）视为重复
    const pairKey = (rel: ModelRelation) => JSON.stringify([
      rel.fromTableId,
      [...rel.fromColumns].sort(),
      rel.toTableId,
      [...rel.toColumns].sort(),
    ])
    if (doc.relations.some(r => r.id !== draft.id && pairKey(r) === pairKey(draft))) {
      messageService.warning(`外键「${draft.fromColumns.join(',')} → ${toTable?.name}(${draft.toColumns.join(',')})」已存在，不能重复添加`)
      return
    }
    onOk(draft)
  }

  return (
    <ResizableModal
      title={relation ? '编辑外键' : '添加外键'}
      open={open}
      onCancel={onCancel}
      width={520}
      onOk={handleOk}
      okText="确定"
      cancelText="取消"
      destroyOnHidden
    >
      <Form labelCol={{ span: 7 }} wrapperCol={{ span: 16 }} size="small">
        <Form.Item label="约束名" extra="留空则导出 SQL 时自动生成">
          <Input
            value={draft.name || ''}
            placeholder="fk_xxx"
            onChange={e => update({ name: e.target.value })}
          />
        </Form.Item>
        <Form.Item label="子表（外键所在表）" required>
          <Select
            value={draft.fromTableId || undefined}
            options={tableOptions}
            placeholder="选择表"
            showSearch
            optionFilterProp="label"
            onChange={v => update({ fromTableId: v, fromColumns: [] })}
          />
        </Form.Item>
        <Form.Item label="子表字段" required>
          <Select
            mode="multiple"
            value={draft.fromColumns}
            options={fromColumnOptions}
            placeholder="选择字段"
            onChange={v => update({ fromColumns: v })}
          />
        </Form.Item>
        <Form.Item label="父表（被引用表）" required>
          <Select
            value={draft.toTableId || undefined}
            options={tableOptions}
            placeholder="选择表"
            showSearch
            optionFilterProp="label"
            onChange={v => update({ toTableId: v, toColumns: [] })}
          />
        </Form.Item>
        <Form.Item label="父表字段" required>
          <Select
            mode="multiple"
            value={draft.toColumns}
            options={toColumnOptions}
            placeholder="选择字段（数量需与子表一致）"
            onChange={v => update({ toColumns: v })}
          />
        </Form.Item>
        <Form.Item label="删除时 (ON DELETE)">
          <Select
            value={draft.onDelete}
            options={FK_ACTIONS.map(a => ({ value: a, label: a }))}
            placeholder="NO ACTION"
            allowClear
            onChange={v => update({ onDelete: v })}
          />
        </Form.Item>
        <Form.Item label="更新时 (ON UPDATE)">
          <Select
            value={draft.onUpdate}
            options={FK_ACTIONS.map(a => ({ value: a, label: a }))}
            placeholder="NO ACTION"
            allowClear
            onChange={v => update({ onUpdate: v })}
          />
        </Form.Item>
      </Form>
    </ResizableModal>
  )
}

export default RelationEditModal
