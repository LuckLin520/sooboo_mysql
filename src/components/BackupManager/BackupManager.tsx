import React, { useState, useEffect, useCallback } from 'react'
import { Table, Button, Spin, Popconfirm, Empty } from 'antd'
import { UndoOutlined, PlusOutlined, DeleteOutlined, FileTextOutlined, FolderOpenOutlined } from '@ant-design/icons'
import type { TableColumnsType } from 'antd'
import backupService, { BackupItem } from '@/services/backupService'
import messageService from '@/services/messageService'
import RestoreBackupModal from './RestoreBackupModal'
import NewBackupModal from './NewBackupModal'
import ExtractSqlModal from './ExtractSqlModal'
import { formatTime } from '@/utils/util'

interface BackupManagerProps {
  dataSourceId: string
  databaseName: string
}

const BackupManager: React.FC<BackupManagerProps> = ({ dataSourceId, databaseName }) => {
  const [backups, setBackups] = useState<BackupItem[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedBackupIds, setSelectedBackupIds] = useState<string[]>([])

  const [restoreModalVisible, setRestoreModalVisible] = useState(false)
  const [newBackupModalVisible, setNewBackupModalVisible] = useState(false)
  const [extractSqlModalVisible, setExtractSqlModalVisible] = useState(false)
  const [selectedBackup, setSelectedBackup] = useState<BackupItem | null>(null)

  const fetchBackups = useCallback(async () => {
    if (!dataSourceId || !databaseName) return
    setLoading(true)
    try {
      const list = await backupService.getBackupList(dataSourceId, databaseName)
      setBackups(list)
    } catch (error: any) {
      messageService.error(`获取备份列表失败: ${error.message}`)
    } finally {
      setLoading(false)
    }
  }, [dataSourceId, databaseName])

  useEffect(() => {
    fetchBackups()
  }, [fetchBackups])

  const handleRestore = () => {
    if (selectedBackupIds.length !== 1) {
      messageService.warning('请选择一个备份进行还原')
      return
    }
    const backup = backups.find(b => b.id === selectedBackupIds[0])
    if (backup) {
      setSelectedBackup(backup)
      setRestoreModalVisible(true)
    }
  }

  const handleDelete = async () => {
    if (selectedBackupIds.length === 0) return
    try {
      for (const id of selectedBackupIds) {
        await backupService.deleteBackup(id)
      }
      messageService.success(`已删除 ${selectedBackupIds.length} 个备份`)
      setSelectedBackupIds([])
      fetchBackups()
    } catch (error: any) {
      messageService.error(`删除备份失败: ${error.message}`)
    }
  }

  const handleExtractSql = () => {
    if (selectedBackupIds.length !== 1) {
      messageService.warning('请选择一个备份进行提取')
      return
    }
    const backup = backups.find(b => b.id === selectedBackupIds[0])
    if (backup) {
      setSelectedBackup(backup)
      setExtractSqlModalVisible(true)
    }
  }

  const handleOpenInDirectory = async () => {
    if (selectedBackupIds.length !== 1) {
      messageService.warning('请选择一个备份')
      return
    }
    try {
      await backupService.openInDirectory(selectedBackupIds[0])
    } catch (error: any) {
      messageService.error(`打开目录失败: ${error.message}`)
    }
  }

  const handleRestoreComplete = () => {
    setRestoreModalVisible(false)
    setSelectedBackup(null)
    fetchBackups()
  }

  const handleCreateComplete = () => {
    setNewBackupModalVisible(false)
    fetchBackups()
  }

  const columns: TableColumnsType<BackupItem> = [
    {
      title: '备份名称',
      dataIndex: 'name',
      key: 'name',
    },
    {
      title: '修改日期',
      dataIndex: 'modifiedAt',
      key: 'modifiedAt',
      width: 180,
      render: (val: string) => formatTime(val),
    },
    {
      title: '文件大小',
      dataIndex: 'fileSize',
      key: 'fileSize',
      width: 100,
    },
    {
      title: '注释',
      dataIndex: 'comment',
      key: 'comment',
      ellipsis: true,
    },
  ]

  return (
    <div style={{ padding: 12 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <Button
          icon={<UndoOutlined />}
          onClick={handleRestore}
          disabled={selectedBackupIds.length !== 1}
        >
          还原备份
        </Button>
        <Button
          icon={<PlusOutlined />}
          type="primary"
          onClick={() => setNewBackupModalVisible(true)}
        >
          新建备份
        </Button>
        <Popconfirm
          title={`确定删除选中的 ${selectedBackupIds.length} 个备份吗？`}
          onConfirm={handleDelete}
          okText="确定"
          cancelText="取消"
        >
          <Button
            icon={<DeleteOutlined />}
            danger
            disabled={selectedBackupIds.length === 0}
          >
            删除备份
          </Button>
        </Popconfirm>
        <Button
          icon={<FileTextOutlined />}
          onClick={handleExtractSql}
          disabled={selectedBackupIds.length !== 1}
        >
          提取SQL
        </Button>
        <Button
          icon={<FolderOpenOutlined />}
          onClick={handleOpenInDirectory}
          disabled={selectedBackupIds.length !== 1}
        >
          在目录打开
        </Button>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
      ) : backups.length > 0 ? (
        <Table
          dataSource={backups}
          columns={columns}
          rowKey="id"
          pagination={false}
          scroll={{ y: 'calc(100vh - 250px)' }}
          size="small"
          rowSelection={{
            type: 'checkbox',
            selectedRowKeys: selectedBackupIds,
            onChange: (keys) => setSelectedBackupIds(keys as string[]),
          }}
        />
      ) : (
        <Empty description="暂无备份记录" />
      )}

      {selectedBackup && (
        <RestoreBackupModal
          visible={restoreModalVisible}
          backup={selectedBackup}
          dataSourceId={dataSourceId}
          databaseName={databaseName}
          onComplete={handleRestoreComplete}
          onCancel={() => { setRestoreModalVisible(false); setSelectedBackup(null) }}
        />
      )}

      <NewBackupModal
        visible={newBackupModalVisible}
        dataSourceId={dataSourceId}
        databaseName={databaseName}
        onComplete={handleCreateComplete}
        onCancel={() => setNewBackupModalVisible(false)}
      />

      {selectedBackup && (
        <ExtractSqlModal
          visible={extractSqlModalVisible}
          backup={selectedBackup}
          dataSourceId={dataSourceId}
          databaseName={databaseName}
          onCancel={() => { setExtractSqlModalVisible(false); setSelectedBackup(null) }}
        />
      )}
    </div>
  )
}

export default BackupManager
