import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Tabs, Button, Spin, Input, Progress, Tree, Checkbox, Select } from 'antd'
import type { TreeProps } from 'antd'
import ResizableModal from '../ResizableModal/ResizableModal'
import backupService, { BackupObjectSelection, LogMessage } from '@/services/backupService'
import { notify } from '@/services/NotifyService'
import dayjs from 'dayjs'
import {
  TableOutlined,
  EyeOutlined,
  FunctionOutlined,
  ClockCircleOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { createStyles } from 'antd-style'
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
interface NewBackupModalProps {
  visible: boolean
  dataSourceId: string
  databaseName: string
  onComplete: () => void
  onCancel: () => void
}

const EMPTY_OBJECTS: BackupObjectSelection = { tables: [], views: [], routines: [], triggers: [], events: [] }

const NewBackupModal: React.FC<NewBackupModalProps> = ({
  visible,
  dataSourceId,
  databaseName,
  onComplete,
  onCancel,
}) => {
  const [activeTab, setActiveTab] = useState('objects')
  const [objects, setObjects] = useState<BackupObjectSelection>({ ...EMPTY_OBJECTS })
  const [availableObjects, setAvailableObjects] = useState<BackupObjectSelection>({ ...EMPTY_OBJECTS })
  const [loadingObjects, setLoadingObjects] = useState(false)
  const [includeViews, setIncludeViews] = useState(false)
  const [includeRoutines, setIncludeRoutines] = useState(false)
  const [includeTriggers, setIncludeTriggers] = useState(false)
  const [includeEvents, setIncludeEvents] = useState(false)
  const [disableForeignKeyChecks, setDisableForeignKeyChecks] = useState(true)
  const [extendedInsert, setExtendedInsert] = useState(true)
  const [compress, setCompress] = useState(false)
  const [setGtidPurged, setSetGtidPurged] = useState<'OFF' | 'AUTO' | 'ON'>('OFF')
  const [fileName, setFileName] = useState('')
  const [comment, setComment] = useState('')
  const [creating, setCreating] = useState(false)
  const [logs, setLogs] = useState<LogMessage[]>([])
  const [progress, setProgress] = useState(0)
  const [isMaximized, setIsMaximized] = useState(false)
  const inBackgroundRef = useRef(false)
  const abortedRef = useRef(false)
  const {styles} = useStyle()

  const fetchObjects = useCallback(async () => {
    setLoadingObjects(true)
    try {
      const result = await backupService.getDatabaseObjects(dataSourceId, databaseName)
      setAvailableObjects(result)
      setObjects({
        tables: [...result.tables],
        views: [],
        routines: [],
        triggers: [],
        events: [],
      })
    } catch {
      // ignore
    } finally {
      setLoadingObjects(false)
    }
  }, [dataSourceId, databaseName])

  useEffect(() => {
    if (visible) {
      setActiveTab('objects')
      setLogs([])
      setProgress(0)
      setIncludeViews(false)
      setIncludeRoutines(false)
      setIncludeTriggers(false)
      setIncludeEvents(false)
      setDisableForeignKeyChecks(true)
      setExtendedInsert(true)
      setCompress(false)
      setSetGtidPurged('OFF')
      setFileName(`${databaseName}_${dayjs().format('YYMMDDHHmmss')}`)
      setComment('')
      inBackgroundRef.current = false
      abortedRef.current = false
      fetchObjects()
    }
  }, [visible, databaseName, fetchObjects])

  const addLog = (type: LogMessage['type'], message: string) => {
    setLogs(prev => [...prev, { timestamp: Date.now(), type, message }])
  }

  const handleCreate = async () => {
    if (!fileName.trim()) {
      addLog('error', '请输入文件名称')
      setActiveTab('logs')
      return
    }

    setCreating(true)
    setProgress(0)
    setActiveTab('logs')
    addLog('info', '开始创建备份...')
    abortedRef.current = false

    const ctxFileName = `${fileName.trim()}.sql`

    try {
      addLog('info', `数据库: ${databaseName}`)
      addLog('info', `文件名: ${ctxFileName}`)
      setProgress(20)

      // 构建实际传给后端的 objects
      const backupObjects: BackupObjectSelection = {
        tables: objects.tables,
        views: includeViews ? availableObjects.views : [],
        routines: includeRoutines ? availableObjects.routines : [],
        triggers: includeTriggers ? availableObjects.triggers : [],
        events: includeEvents ? availableObjects.events : [],
      }

      addLog('info', `备份表: ${backupObjects.tables.length > 0 ? backupObjects.tables.join(', ') : '无'}`)
      addLog('info', `包含视图: ${includeViews ? '是' : '否'}`)
      addLog('info', `包含函数/存储过程: ${includeRoutines ? '是' : '否'}`)
      addLog('info', `包含触发器: ${includeTriggers ? '是' : '否'}`)
      addLog('info', `包含事件: ${includeEvents ? '是' : '否'}`)
      setProgress(40)

      await backupService.createBackup({
        dataSourceId,
        databaseName,
        fileName: fileName.trim(),
        comment,
        objects: backupObjects,
        disableForeignKeyChecks,
        extendedInsert,
        compress,
        setGtidPurged,
      })

      if (abortedRef.current) return

      setProgress(100)
      addLog('success', '备份创建完成！')

      if (inBackgroundRef.current) {
        notify.success({
          message: '备份创建完成',
          description: `${ctxFileName} 创建成功`,
          duration: 0,
        })
        return
      }

      setTimeout(() => {
        onComplete()
      }, 1500)
    } catch (error: any) {
      if (abortedRef.current) return
      if (inBackgroundRef.current) {
        notify.error({ message: '备份创建失败', description: `${ctxFileName}：${error.message}`, duration: 0 })
        return
      }
      addLog('error', `创建失败: ${error.message}`)
    } finally {
      if (!inBackgroundRef.current) setCreating(false)
    }
  }

  const handleRunInBackground = () => {
    inBackgroundRef.current = true
    onCancel()
  }

  const handleAbort = () => {
    abortedRef.current = true
    try { window.ipcRenderer.send('backup:abortCreate') } catch {}
    setCreating(false)
    addLog('error', '已停止备份')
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

  // 计算选中的 keys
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
      title="新建备份"
      open={visible}
      onCancel={onCancel}
      width={700}
      closable={!creating}
      mask={{ closable: !creating }}
      keyboard={!creating}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {creating && <Button danger onClick={handleAbort}>停止</Button>}
          <Button onClick={creating ? handleRunInBackground : onCancel}>
            {creating ? '后台运行' : '取消'}
          </Button>
          <Button type="primary" onClick={handleCreate} loading={creating} disabled={creating}>
            创建
          </Button>
        </div>
      }
    >
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'objects',
            label: '对象选择',
            children:
            <div style={{minHeight: 250, maxHeight: isMaximized ? '100%' : 600, display: 'flex', flexDirection: 'column', overflow: 'hidden'}}>
              <div style={{flex: 1, minHeight: 0, overflowY: 'auto'}}>
              {
                loadingObjects ? (
                <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
              ) : (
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
              )
              }
              </div>
              {!loadingObjects && (
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', padding: '12px 24px 4px', borderTop: '1px solid #f0f0f0', background: '#fff', flexShrink: 0 }}>
                  <Checkbox checked={includeViews} onChange={e => setIncludeViews(e.target.checked)}>
                    <EyeOutlined /> 包含视图
                  </Checkbox>
                  <Checkbox checked={includeTriggers} onChange={e => setIncludeTriggers(e.target.checked)}>
                    <ThunderboltOutlined /> 包含触发器
                  </Checkbox>
                  <Checkbox checked={includeRoutines} onChange={e => setIncludeRoutines(e.target.checked)}>
                    <FunctionOutlined /> 包含函数/存储过程
                  </Checkbox>
                  <Checkbox checked={includeEvents} onChange={e => setIncludeEvents(e.target.checked)}>
                    <ClockCircleOutlined /> 包含事件
                  </Checkbox>
                </div>
              )}
            </div>
          },
          {
            key: 'advanced',
            label: '高级',
            children: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
                  <Checkbox checked={disableForeignKeyChecks} onChange={e => setDisableForeignKeyChecks(e.target.checked)}>
                    关闭外键检查
                  </Checkbox>
                  <Checkbox checked={extendedInsert} onChange={e => setExtendedInsert(e.target.checked)}>
                    合并 INSERT
                  </Checkbox>
                  <Checkbox checked={compress} onChange={e => setCompress(e.target.checked)}>
                    开启传输压缩
                  </Checkbox>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 16, paddingLeft: 24 }}>
                    <span style={{ whiteSpace: 'nowrap', color: '#666' }}>GTID:</span>
                    <Select
                      value={setGtidPurged}
                      onChange={setSetGtidPurged}
                      style={{ width: 120 }}
                      options={[
                        { label: 'OFF', value: 'OFF' },
                        { label: 'AUTO', value: 'AUTO' },
                        { label: 'ON', value: 'ON' },
                      ]}
                    />
                  </div>
                </div>
                
                <div style={{ marginTop: 8 }}>
                  <div style={{ marginBottom: 4 }}>文件名称</div>
                  <Input
                    value={fileName}
                    onChange={e => setFileName(e.target.value)}
                    placeholder="输入备份文件名称"
                    suffix=".sql"
                  />
                </div>
                <div>
                  <div style={{ marginBottom: 4 }}>备注</div>
                  <Input.TextArea
                    value={comment}
                    onChange={e => setComment(e.target.value)}
                    placeholder="输入备份备注信息"
                    rows={3}
                  />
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
                }}>
                  {logs.length === 0 ? (
                    <div style={{ color: '#999' }}>等待操作开始...</div>
                  ) : (
                    logs.map((log, i) => (
                      <div key={i} style={{ color: logColorMap[log.type], marginBottom: 2 }}>
                        <span style={{ color: '#999', marginRight: 8 }}>
                          {new Date(log.timestamp).toLocaleTimeString()}
                        </span>
                        {log.message}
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

export default NewBackupModal
