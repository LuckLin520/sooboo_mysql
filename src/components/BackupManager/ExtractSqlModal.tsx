import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Tabs, Button, Tree, Progress, Spin, Checkbox } from 'antd'
import type { TreeProps } from 'antd'
import ResizableModal from '../ResizableModal/ResizableModal'
import backupService, { BackupItem, BackupObjectSelection, LogMessage } from '@/services/backupService'
import { notify } from '@/services/NotifyService'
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

interface ExtractSqlModalProps {
  visible: boolean
  backup: BackupItem
  dataSourceId: string
  databaseName: string
  onCancel: () => void
}

const EMPTY_OBJECTS: BackupObjectSelection = { tables: [], views: [], routines: [], triggers: [], events: [] }

const ExtractSqlModal: React.FC<ExtractSqlModalProps> = ({
  visible,
  backup,
  dataSourceId,
  databaseName,
  onCancel,
}) => {
  const [activeTab, setActiveTab] = useState('objects')
  const [objects, setObjects] = useState<BackupObjectSelection>({ ...EMPTY_OBJECTS })
  const [availableObjects, setAvailableObjects] = useState<BackupObjectSelection>({ ...EMPTY_OBJECTS })
  const [includeViews, setIncludeViews] = useState(false)
  const [includeRoutines, setIncludeRoutines] = useState(false)
  const [includeTriggers, setIncludeTriggers] = useState(false)
  const [includeEvents, setIncludeEvents] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [logs, setLogs] = useState<LogMessage[]>([])
  const [progress, setProgress] = useState(0)
  const [isMaximized, setIsMaximized] = useState(false)
  const {styles} = useStyle()
  const [loading, setLoading] = useState(true)
  const inBackgroundRef = useRef(false)
  const abortedRef = useRef(false)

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
    setIncludeViews(backupObjects.views.length > 0)
    setIncludeRoutines(backupObjects.routines.length > 0)
    setIncludeTriggers(backupObjects.triggers.length > 0)
    setIncludeEvents(backupObjects.events.length > 0)
    setLoading(false)
  }, [backup])

  useEffect(() => {
    if (visible) {
      setActiveTab('objects')
      setLogs([])
      setProgress(0)
      inBackgroundRef.current = false
      abortedRef.current = false
      initObjects()
    }
  }, [visible, initObjects])

  const addLog = (type: LogMessage['type'], message: string) => {
    setLogs(prev => [...prev, { timestamp: Date.now(), type, message }])
  }

  const handleExtract = async () => {
    setExtracting(true)
    setProgress(0)
    setActiveTab('logs')
    addLog('info', '开始提取SQL...')
    abortedRef.current = false

    let ctxOutputPath = ''
    let ctxFileName = ''

    try {
      const defaultFileName = `${backup.name}_extract.sql`
      const outputPath = await backupService.selectSaveFilePath(defaultFileName)

      if (!outputPath) {
        addLog('info', '用户取消了保存路径选择')
        setExtracting(false)
        return
      }
      ctxOutputPath = outputPath
      ctxFileName = outputPath.split(/[\\/]/).pop() || outputPath

      addLog('info', `输出路径: ${outputPath}`)
      setProgress(30)

      const extractObjects: BackupObjectSelection = {
        tables: objects.tables,
        views: includeViews ? availableObjects.views : [],
        routines: includeRoutines ? availableObjects.routines : [],
        triggers: includeTriggers ? availableObjects.triggers : [],
        events: includeEvents ? availableObjects.events : [],
      }

      await backupService.extractSql({
        dataSourceId,
        databaseName,
        backupId: backup.id,
        objects: extractObjects,
        outputFilePath: outputPath,
      })

      if (abortedRef.current) return

      setProgress(100)
      addLog('success', 'SQL提取完成！')

      if (inBackgroundRef.current) {
        notify.success({
          message: '提取完成',
          description: `${ctxFileName} 提取成功`,
          btn: (
            <Button size="small" type="link"
              onClick={() => window.ipcRenderer.invoke('exportImport:openDirectory', ctxOutputPath.replace(/[\\/][^\\/]+$/, ''))}
            >打开目录</Button>
          ),
          duration: 0,
        })
      }
    } catch (error: any) {
      if (abortedRef.current) return
      if (inBackgroundRef.current) {
        notify.error({ message: '提取失败', description: `${ctxFileName || '提取'}：${error.message}`, duration: 0 })
        return
      }
      addLog('error', `提取失败: ${error.message}`)
    } finally {
      if (!inBackgroundRef.current) setExtracting(false)
    }
  }

  const handleRunInBackground = () => {
    inBackgroundRef.current = true
    onCancel()
  }

  const handleAbort = () => {
    abortedRef.current = true
    try { window.ipcRenderer.send('backup:abortExtract') } catch {}
    setExtracting(false)
    addLog('error', '已停止提取')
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
      title="提取SQL"
      open={visible}
      onCancel={onCancel}
      width={700}
      closable={!extracting}
      mask={{ closable: !extracting }}
      keyboard={!extracting}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {extracting && <Button danger onClick={handleAbort}>停止</Button>}
          <Button onClick={extracting ? handleRunInBackground : onCancel}>
            {extracting ? '后台运行' : '取消'}
          </Button>
          <Button type="primary" onClick={handleExtract} loading={extracting} disabled={extracting}>
            提取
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
            children: (
              <div style={{minHeight: 250, maxHeight: isMaximized ? '100%' : 600, display: 'flex', flexDirection: 'column', overflow: 'hidden'}}>
                {
                  loading ? <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div> :
                  <>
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
                  </>
                }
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

export default ExtractSqlModal
