import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Select, Button, Tabs, Card, Tag, Radio } from 'antd'
import { FileAddOutlined, DeleteOutlined } from '@ant-design/icons'
import ResizableModal from '../ResizableModal/ResizableModal'
import { createStyles } from 'antd-style'
import useCommonStore from '@/store/common'
import dbService from '@/services/MysqlService'
import { metadataService } from '@/services/metadataService'
import { notify } from '@/services/NotifyService'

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
      .log-area {
        font-family: 'Consolas', 'Monaco', monospace;
        font-size: 12px;
        line-height: 1.8;
        padding: 8px;
        background: #fafafa;
        border: 1px solid #f0f0f0;
        border-radius: 6px;
        .log-info { color: #666; }
        .log-success { color: #52c41a; }
        .log-error { color: #ff4d4f; }
      }
      .file-list {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 8px;
      }
    }
  `,
}))

interface ImportModalProps {
  visible: boolean
  onCancel: () => void
}

interface LogEntry {
  time: string
  level: 'info' | 'success' | 'error'
  message: string
}

const ImportModal: React.FC<ImportModalProps> = ({ visible, onCancel }) => {
  const connections = useCommonStore(state => state.connections)
  const [dataSourceId, setDataSourceId] = useState<string>('')
  const [filePaths, setFilePaths] = useState<string[]>([])
  const [executing, setExecuting] = useState(false)
  const [activeTab, setActiveTab] = useState('options')
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [isMaximized, setIsMaximized] = useState(false)
  const [dbMode, setDbMode] = useState<'select' | 'filename'>('select')
  const [database, setDatabase] = useState<string>('')
  const [dbOptions, setDbOptions] = useState<string[]>([])
  const [dbLoading, setDbLoading] = useState(false)
  const inBackgroundRef = useRef(false)
  const { styles } = useStyle()

  useEffect(() => {
    if (!visible) {
      setDataSourceId('')
      setFilePaths([])
      setLogs([])
      setActiveTab('options')
      setExecuting(false)
      setDbMode('select')
      setDatabase('')
      setDbOptions([])
    } else {
      inBackgroundRef.current = false
    }
  }, [visible])

  useEffect(() => {
    if (!visible) return
    const handler = (_event: any, entry: LogEntry) => {
      setLogs(prev => [...prev, entry])
    }
    const unsubscribe = window.ipcRenderer.on('import:log', handler)
    return unsubscribe
  }, [visible])

  const loadDbOptions = useCallback(async (dsId: string) => {
    if (!dsId) {
      setDbOptions([])
      return
    }
    setDbLoading(true)
    try {
      const conn = connections.find(c => c.id === dsId)
      if (conn) {
        await dbService.initDataSource(dsId, conn)
        await metadataService.load(dsId)
        const dbNames = metadataService.getDbNames(dsId)
        setDbOptions(dbNames)
      }
    } catch {
      setDbOptions([])
    } finally {
      setDbLoading(false)
    }
  }, [connections])

  useEffect(() => {
    if (dataSourceId) {
      loadDbOptions(dataSourceId)
      setDatabase('')
    } else {
      setDbOptions([])
      setDatabase('')
    }
  }, [dataSourceId])

  const handleSelectFiles = async () => {
    const files = await window.ipcRenderer.invoke('exportImport:selectFiles')
    if (Array.isArray(files) && files.length > 0) {
      setFilePaths(prev => {
        const set = new Set([...prev, ...files])
        return Array.from(set)
      })
    }
  }

  const handleRemoveFile = (filePath: string) => {
    setFilePaths(prev => prev.filter(f => f !== filePath))
  }

  const handleStart = async () => {
    if (!dataSourceId || filePaths.length === 0) return
    if (dbMode === 'select' && !database) return

    const conn = connections.find(c => c.id === dataSourceId)
    if (!conn) return

    setExecuting(true)
    setLogs([])
    setActiveTab('logs')
    const ctxFileCount = filePaths.length

    try {
      const result: any = await window.ipcRenderer.invoke('exportImport:importSql', {
        dataSourceId,
        host: conn.host,
        port: conn.port,
        user: conn.user,
        password: conn.password,
        ssl: conn.ssl,
        filePaths,
        database: dbMode === 'select' ? database : '',
        dbFromFilename: dbMode === 'filename',
      })
      if (inBackgroundRef.current) {
        if (result?.success) {
          notify.success({
            message: '导入完成',
            description: `共导入 ${ctxFileCount} 个文件，成功 ${result?.totalSuccess ?? ctxFileCount}`,
            duration: 0,
          })
        } else {
          notify.error({
            message: '导入失败',
            description: result?.message || `成功 ${result?.totalSuccess ?? 0}，失败 ${result?.totalFail ?? 0}`,
            duration: 0,
          })
        }
      }
    } catch (error: any) {
      if (inBackgroundRef.current) {
        notify.error({ message: '导入失败', description: error.message, duration: 0 })
      } else {
        setLogs(prev => [...prev, { time: new Date().toLocaleTimeString('zh-CN', { hour12: false }), level: 'error', message: `导入异常: ${error.message}` }])
      }
    } finally {
      if (!inBackgroundRef.current) setExecuting(false)
    }
  }

  const handleRunInBackground = () => {
    inBackgroundRef.current = true
    onCancel()
  }

  const canStart = dataSourceId && filePaths.length > 0 && (dbMode === 'filename' || database)

  const contentMaxHeight = isMaximized ? '100%' : 600

  return (
    <ResizableModal
      className={styles.modal}
      onMaximizeChange={(maximized) => setIsMaximized(maximized)}
      title="导入"
      open={visible}
      onCancel={onCancel}
      closable={!executing}
      mask={{ closable: !executing }}
      keyboard={!executing}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={executing ? handleRunInBackground : onCancel}>
            {executing ? '后台运行' : '取消'}
          </Button>
          <Button type="primary" onClick={handleStart} disabled={!canStart || executing} loading={executing}>
            开始
          </Button>
        </div>
      }
      width={700}
    >
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'options',
            label: '导入选项',
            children: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxHeight: contentMaxHeight, overflowY: 'auto' }}>
                <Card title="数据源" size="small">
                  <Select
                    style={{ width: '100%' }}
                    value={dataSourceId || undefined}
                    onChange={setDataSourceId}
                    options={connections.map(c => ({ label: c.name, value: c.id }))}
                    placeholder="请选择数据源"
                  />
                </Card>
                <Card title="目标数据库" size="small">
                  <Radio.Group value={dbMode} onChange={e => setDbMode(e.target.value)} style={{ marginBottom: 12 }}>
                    <Radio value="select">选择数据库</Radio>
                    <Radio value="filename">根据SQL文件名选择数据库</Radio>
                  </Radio.Group>
                  {dbMode === 'select' && (
                    <Select
                      style={{ width: '100%' }}
                      value={database || undefined}
                      onChange={setDatabase}
                      options={dbOptions.map(db => ({ label: db, value: db }))}
                      placeholder="请选择数据库"
                      loading={dbLoading}
                      showSearch
                    />
                  )}
                  {dbMode === 'filename' && (
                    <div style={{ color: '#999', fontSize: 12 }}>
                      将使用SQL文件名（去掉扩展名）作为目标数据库名，每个文件导入到对应的数据库中
                    </div>
                  )}
                </Card>
                <Card
                  title="SQL文件"
                  size="small"
                  extra={<Button size="small" icon={<FileAddOutlined />} onClick={handleSelectFiles}>选择文件</Button>}
                >
                  {filePaths.length === 0 ? (
                    <div style={{ textAlign: 'center', color: '#999', padding: 20 }}>
                      点击"选择文件"添加SQL文件
                    </div>
                  ) : (
                    <div className="file-list">
                      {filePaths.map(fp => (
                        <Tag
                          key={fp}
                          closable
                          onClose={() => handleRemoveFile(fp)}
                          closeIcon={<DeleteOutlined style={{ fontSize: 10 }} />}
                        >
                          {fp.split(/[/\\]/).pop()}
                        </Tag>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            ),
          },
          {
            key: 'logs',
            label: '消息日志',
            children: (
              <div className="log-area" style={{ maxHeight: contentMaxHeight, overflowY: 'auto' }}>
                {logs.length === 0 ? (
                  <div style={{ textAlign: 'center', color: '#999', padding: 20 }}>等待操作...</div>
                ) : (
                  logs.map((log, i) => (
                    <div key={i} className={`log-${log.level}`}>
                      [{log.time}] {log.message}
                    </div>
                  ))
                )}
              </div>
            ),
          },
        ]}
      />
    </ResizableModal>
  )
}

export default ImportModal
