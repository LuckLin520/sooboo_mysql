import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Tabs, Descriptions, Button, Alert, Progress, Tree, Checkbox, Select, Spin } from 'antd'
import type { TreeProps } from 'antd'
import ResizableModal from '../ResizableModal/ResizableModal'
import backupService, { BackupItem, BackupObjectSelection, LogMessage } from '@/services/backupService'
import dbConnectionService from '@/services/dbConnectionService'
import dbService from '@/services/MysqlService'
import { metadataService } from '@/services/metadataService'
import useCommonStore from '@/store/common'
import { notify } from '@/services/NotifyService'
import {
  TableOutlined,
  EyeOutlined,
  FunctionOutlined,
  ClockCircleOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { createStyles } from 'antd-style'
import { formatTime } from '@/utils/util'

const useStyle = createStyles(({ css }) => ({
  modal: css`
    .ant-modal-body {
      .ant-tabs {
        height: 100%;
        display: flex;
        flex-direction: column;
        .ant-tabs-content-holder{
          flex: 1;
        }
      }
    }
  `,
}))

interface RestoreBackupModalProps {
  visible: boolean
  backup: BackupItem
  dataSourceId: string
  databaseName: string
  onComplete: () => void
  onCancel: () => void
}

const EMPTY_OBJECTS: BackupObjectSelection = { tables: [], views: [], routines: [], triggers: [], events: [] }

const RestoreBackupModal: React.FC<RestoreBackupModalProps> = ({
  visible,
  backup,
  dataSourceId,
  databaseName,
  onComplete,
  onCancel,
}) => {
  const [activeTab, setActiveTab] = useState('general')
  const [objects, setObjects] = useState<BackupObjectSelection>({ ...EMPTY_OBJECTS })
  const [availableObjects, setAvailableObjects] = useState<BackupObjectSelection>({ ...EMPTY_OBJECTS })
  const [includeViews, setIncludeViews] = useState(false)
  const [includeRoutines, setIncludeRoutines] = useState(false)
  const [includeTriggers, setIncludeTriggers] = useState(false)
  const [includeEvents, setIncludeEvents] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [logs, setLogs] = useState<LogMessage[]>([])
  const [progress, setProgress] = useState(0)
  const [isMaximized, setIsMaximized] = useState(false)
  const [targetDatabase, setTargetDatabase] = useState<string>(databaseName)
  const [dbOptions, setDbOptions] = useState<string[]>([])
  const [dbLoading, setDbLoading] = useState(false)
  const inBackgroundRef = useRef(false)
  const {styles} = useStyle()

  const connections = useCommonStore(state => state.connections)

  const loadDbOptions = useCallback(async () => {
    if (!dataSourceId) return
    setDbLoading(true)
    try {
      const conn = connections.find(c => c.id === dataSourceId)
      if (conn) {
        await dbService.initDataSource(dataSourceId, conn)
        await metadataService.load(dataSourceId)
        const dbNames = metadataService.getDbNames(dataSourceId)
        setDbOptions(dbNames)
      }
    } catch {
      setDbOptions([])
    } finally {
      setDbLoading(false)
    }
  }, [dataSourceId, connections])

  const connectionName = dbConnectionService.getById(dataSourceId)?.name || dataSourceId

  const initObjects = useCallback(() => {
    const backupObjects = backup.objects || { ...EMPTY_OBJECTS }
    setAvailableObjects(backupObjects)
    setObjects({
      tables: [...backupObjects.tables],
      views: [],
      routines: [],
      triggers: [],
      events: [],
    })
    // 根据备份中是否有这些对象来设置初始状态
    setIncludeViews(backupObjects.views.length > 0)
    setIncludeRoutines(backupObjects.routines.length > 0)
    setIncludeTriggers(backupObjects.triggers.length > 0)
    setIncludeEvents(backupObjects.events.length > 0)
  }, [backup])

  useEffect(() => {
    if (visible) {
      setActiveTab('general')
      setLogs([])
      setProgress(0)
      setTargetDatabase(databaseName)
      setDbOptions([])
      inBackgroundRef.current = false
      initObjects()
      loadDbOptions()
    }
  }, [visible, initObjects, databaseName, loadDbOptions])

  const addLog = (type: LogMessage['type'], message: string) => {
    setLogs(prev => [...prev, { timestamp: Date.now(), type, message }])
  }

  const handleRestore = async () => {
    setRestoring(true)
    setProgress(0)
    setActiveTab('logs')
    addLog('info', '开始还原备份...')

    const ctxFileName = backup.fileName
    const ctxTargetDb = targetDatabase

    try {
      addLog('info', `数据源: ${connectionName}`)
      addLog('info', `目标数据库: ${targetDatabase}`)
      addLog('info', `备份文件: ${backup.fileName}`)
      setProgress(30)

      // 构建实际还原的对象
      const restoreObjects: BackupObjectSelection = {
        tables: objects.tables,
        views: includeViews ? availableObjects.views : [],
        routines: includeRoutines ? availableObjects.routines : [],
        triggers: includeTriggers ? availableObjects.triggers : [],
        events: includeEvents ? availableObjects.events : [],
      }

      const result = await backupService.restoreBackup({
        dataSourceId,
        databaseName: targetDatabase,
        backupId: backup.id,
        objects: restoreObjects,
      })

      setProgress(100)

      if (inBackgroundRef.current) {
        if (result.success) {
          notify.success({
            message: '备份还原完成',
            description: `${ctxFileName} 已还原到 ${ctxTargetDb}`,
            duration: 0,
          })
        } else {
          notify.error({
            message: '备份还原完成（部分失败）',
            description: `${ctxFileName} → ${ctxTargetDb}：${result.errors.length} 条语句执行失败`,
            duration: 0,
          })
        }
        return
      }

      if (result.success) {
        addLog('success', '备份还原完成！')
        setTimeout(() => {
          onComplete()
        }, 1500)
      } else {
        addLog('warning', `备份还原完成，但有 ${result.errors.length} 条语句执行失败：`)
        for (const err of result.errors) {
          addLog('error', `SQL: ${err.sql}`)
          addLog('error', `  ↳ ERROR: ${err.error}`)
        }
      }
    } catch (error: any) {
      if (inBackgroundRef.current) {
        notify.error({ message: '备份还原失败', description: `${ctxFileName} → ${ctxTargetDb}：${error.message}`, duration: 0 })
        return
      }
      addLog('error', `还原失败: ${error.message}`)
    } finally {
      if (!inBackgroundRef.current) setRestoring(false)
    }
  }

  const handleRunInBackground = () => {
    inBackgroundRef.current = true
    onCancel()
  }

  // 构建 Tree 数据 - 只有表可选具体项
  const treeData: TreeProps['treeData'] = useMemo(() => {
    const items = availableObjects.tables
    return [{
      key: 'tables',
      title: <span><TableOutlined /> 表 ({objects.tables.length}/{items.length})</span>,
      children: items.map(name => ({
        key: `tables:${name}`,
        title: name,
      })),
    }]
  }, [availableObjects, objects])

  const checkedKeys = useMemo(() => {
    return objects.tables.map(name => `tables:${name}`)
  }, [objects])

  const handleCheck: TreeProps['onCheck'] = (checked) => {
    const checkedArr = checked as string[]
    setObjects(prev => ({
      ...prev,
      tables: checkedArr.filter(k => k.startsWith('tables:')).map(k => k.substring('tables:'.length)),
    }))
  }

  // 点击表名（title）切换勾选；点击根节点全选/反选
  const handleSelect: TreeProps['onSelect'] = (_, info) => {
    const key = info.node.key as string
    if (key === 'tables') {
      const allTables = availableObjects.tables
      setObjects(prev => ({
        ...prev,
        tables: prev.tables.length === allTables.length ? [] : [...allTables],
      }))
    } else if (key.startsWith('tables:')) {
      const name = key.substring('tables:'.length)
      setObjects(prev => ({
        ...prev,
        tables: prev.tables.includes(name)
          ? prev.tables.filter(n => n !== name)
          : [...prev.tables, name],
      }))
    }
  }

  const logColorMap: Record<LogMessage['type'], string> = {
    info: '#666',
    success: '#52c41a',
    error: '#ff4d4f',
    warning: '#faad14',
  }

  return (
    <ResizableModal
      className={styles.modal}
      onMaximizeChange={(isMaximized) => setIsMaximized(isMaximized)}
      title="还原备份"
      open={visible}
      onCancel={onCancel}
      width={900}
      closable={!restoring}
      mask={{ closable: !restoring }}
      keyboard={!restoring}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={restoring ? handleRunInBackground : onCancel}>
            {restoring ? '后台运行' : '取消'}
          </Button>
          <Button type="primary" onClick={handleRestore} loading={restoring} disabled={restoring}>
            还原
          </Button>
        </div>
      }
    >
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'general',
            label: '常规',
            children: (
              <div>
                <Descriptions column={1} bordered size="small">
                  <Descriptions.Item label="数据源">{connectionName}</Descriptions.Item>
                  <Descriptions.Item label="目标数据库">
                    <Select
                      style={{ width: '100%' }}
                      value={targetDatabase}
                      onChange={setTargetDatabase}
                      options={dbOptions.map(db => ({ label: db, value: db }))}
                      placeholder="选择目标数据库"
                      loading={dbLoading}
                      showSearch
                      suffixIcon={dbLoading ? <Spin size="small" /> : undefined}
                    />
                  </Descriptions.Item>
                  <Descriptions.Item label="原数据库">{databaseName}</Descriptions.Item>
                  <Descriptions.Item label="备份文件">{backup.fileName}</Descriptions.Item>
                  <Descriptions.Item label="文件大小">{backup.fileSize}</Descriptions.Item>
                  <Descriptions.Item label="备份时间">{formatTime(backup.modifiedAt)}</Descriptions.Item>
                </Descriptions>
                <Alert
                  style={{ marginTop: 16 }}
                  type="warning"
                  showIcon
                  message="注意：还原操作将覆盖目标数据库中的同名对象"
                />
              </div>
            ),
          },
          {
            key: 'objects',
            label: '对象选择',
            children: (
              <div style={{minHeight: 250, maxHeight: isMaximized ? '100%' : 600, display: 'flex', flexDirection: 'column', overflow: 'hidden'}}>
                <div style={{flex: 1, minHeight: 0, overflowY: 'auto'}}>
                <Tree
                  checkable
                  defaultExpandAll
                  selectedKeys={[]}
                  checkedKeys={checkedKeys}
                  onCheck={handleCheck}
                  onSelect={handleSelect}
                  treeData={treeData}
                  style={{ fontSize: 13, overflow: 'hidden' }}
                />
                </div>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', padding: '12px 24px 4px', borderTop: '1px solid #f0f0f0', background: '#fff', flexShrink: 0 }}>
                  <Checkbox checked={includeViews} onChange={e => setIncludeViews(e.target.checked)}
                    disabled>
                    <EyeOutlined /> 包含视图
                  </Checkbox>
                  <Checkbox checked={includeTriggers} onChange={e => setIncludeTriggers(e.target.checked)}
                    disabled>
                    <ThunderboltOutlined /> 包含触发器
                  </Checkbox>
                  <Checkbox checked={includeRoutines} onChange={e => setIncludeRoutines(e.target.checked)}
                    disabled>
                    <FunctionOutlined /> 包含函数/存储过程
                  </Checkbox>
                  <Checkbox checked={includeEvents} onChange={e => setIncludeEvents(e.target.checked)}
                    disabled>
                    <ClockCircleOutlined /> 包含事件
                  </Checkbox>
                </div>
              </div>
            ),
          },
          {
            key: 'logs',
            label: '消息日志',
            children: (
              <div>
                {progress > 0 && progress < 100 && (
                  <Progress percent={progress} style={{ marginBottom: 12 }} />
                )}
                <div style={{
                  maxHeight: isMaximized ? '100%' : 600,
                  overflowY: 'auto',
                  backgroundColor: '#fafafa',
                  border: '1px solid #f0f0f0',
                  borderRadius: 4,
                  padding: 8,
                  fontFamily: 'monospace',
                  fontSize: 12,
                  wordBreak: 'break-all',
                }}>
                  {logs.length === 0 ? (
                    <div style={{ color: '#999' }}>等待操作开始...</div>
                  ) : (
                    logs.map((log, i) => (
                      <div key={i} style={{ color: logColorMap[log.type], marginBottom: 2 }}>
                        {log.message.startsWith('  ↳') ? (
                          <span style={{ fontWeight: 'bold' }}>{log.message}</span>
                        ) : (
                          <>
                            <span style={{ color: '#999', marginRight: 8 }}>
                              {new Date(log.timestamp).toLocaleTimeString()}
                            </span>
                            {log.message}
                          </>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            ),
          },
        ]}
      />
    </ResizableModal>
  )
}

export default RestoreBackupModal
