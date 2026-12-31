import React, { useEffect, useState } from 'react'
import { Button, Empty, Input, Modal, Space, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { EditOutlined, FolderOpenOutlined } from '@ant-design/icons'
import ResizableModal from '@/components/ResizableModal/ResizableModal'
import messageService from '@/services/messageService'
import modalService from '@/services/ModalService'
import modelService from '@/services/modelService'
import { ModelDoc } from '@/types/model'
import { formatTime } from '@/utils/util'

export interface ModelListModalProps {
  open: boolean
  onCancel: () => void
  /** 打开模型（在当前 Tab 加载或新开 Tab，由调用方决定） */
  onOpenModel: (model: ModelDoc) => void
}

const ModelListModal: React.FC<ModelListModalProps> = ({ open, onCancel, onOpenModel }) => {
  const [models, setModels] = useState<ModelDoc[]>([])
  const [renaming, setRenaming] = useState<ModelDoc | null>(null)
  const [renamingValue, setRenamingValue] = useState('')

  const refresh = () => setModels(modelService.getAll())

  useEffect(() => {
    if (open) refresh()
  }, [open])

  const handleDelete = (model: ModelDoc) => {
    modalService.confirm({
      title: '确认删除',
      content: `确定删除模型「${model.name}」吗？该操作不可恢复。`,
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: () => {
        modelService.delete(model.id)
        refresh()
        messageService.success('已删除')
      },
    })
  }

  const handleOpen = (model: ModelDoc) => {
    onOpenModel(model)
    onCancel()
  }

  const handleRenameConfirm = () => {
    if (!renaming) return
    const name = renamingValue.trim()
    if (!name) {
      messageService.warning('模型名称不能为空')
      return
    }
    if (name === renaming.name) {
      setRenaming(null)
      return
    }
    if (modelService.isNameExists(name, renaming.id)) {
      messageService.warning('已存在同名模型')
      return
    }
    modelService.update(renaming.id, { name })
    refresh()
    setRenaming(null)
    messageService.success('已重命名')
  }

  // 列宽全部按百分比分配（合计 100%）：弹窗正常/最大化时各列比例保持一致；
  // 时间精确到分钟，保证小宽度下各列内容不溢出
  const columns: ColumnsType<ModelDoc> = [
    {
      title: '模型名称',
      dataIndex: 'name',
      key: 'name',
      width: '22%',
      // 不换行、溢出省略
      ellipsis: true,
      render: (name: string, model) => (
        <a onClick={() => handleOpen(model)} style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={name}>{name}</a>
      ),
    },
    {
      title: '规模',
      key: 'size',
      width: '19%',
      render: (_, model) => (
        <Space size={4} className="whitespace-nowrap">
          <Tag color="green">{model.tables?.length || 0} 表</Tag>
        </Space>
      ),
    },
    { title: '创建时间', dataIndex: 'createdAt', key: 'createdAt', width: '17%', render: (v: string) => <span style={{ fontSize: 12, color: '#999' }} className="whitespace-nowrap">{formatTime(v, 'YYYY-MM-DD HH:mm')}</span> },
    { title: '修改时间', dataIndex: 'updatedAt', key: 'updatedAt', width: '17%', render: (v: string) => <span style={{ fontSize: 12, color: '#999' }} className="whitespace-nowrap">{formatTime(v, 'YYYY-MM-DD HH:mm')}</span> },
    {
      title: '',
      key: 'action',
      width: '25%',
      render: (_, model) => (
        <Space size={4} className="whitespace-nowrap">
          <Button type="link" size="small" icon={<FolderOpenOutlined />} onClick={() => handleOpen(model)}>打开</Button>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => { setRenaming(model); setRenamingValue(model.name) }}>重命名</Button>
          <Typography.Link type="danger" onClick={() => handleDelete(model)}>删除</Typography.Link>
        </Space>
      ),
    },
  ]

  return (
    <>
      <ResizableModal
        title={`模型列表 (${models.length})`}
        open={open}
        onCancel={onCancel}
        width={820}
        footer={
          <Button type="primary" onClick={onCancel}>关闭</Button>
        }
      >
        {models.length > 0 ? (
          <Table
            size="small"
            rowKey="id"
            dataSource={models}
            columns={columns}
            pagination={false}
            tableLayout="fixed"
            scroll={{ y: 400 }}
          />
        ) : (
          <Empty description="暂无已保存的模型" style={{ padding: '40px 0' }} />
        )}
      </ResizableModal>

      <Modal
        title="重命名模型"
        open={!!renaming}
        onOk={handleRenameConfirm}
        onCancel={() => setRenaming(null)}
        okText="确定"
        cancelText="取消"
        destroyOnHidden
      >
        <Input
          value={renamingValue}
          onChange={e => setRenamingValue(e.target.value)}
          placeholder="请输入模型名称"
          autoFocus
          onPressEnter={handleRenameConfirm}
        />
      </Modal>
    </>
  )
}

export default ModelListModal
