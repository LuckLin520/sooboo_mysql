import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Select, Tree, Button, Checkbox, Tabs, Card, Input, Spin, Radio } from 'antd'
import { FolderOpenOutlined } from '@ant-design/icons'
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
      .ant-tree-node-selected {
        background: transparent !important;
      }
      .ant-tree-node-selected:hover {
        background: transparent !important;
      }
    }
  `,
}))

interface ExportModalProps {
  visible: boolean
  onCancel: () => void
}

interface LogEntry {
  time: string
  level: 'info' | 'success' | 'error'
  message: string
}

const ExportModal: React.FC<ExportModalProps> = ({ visible, onCancel }) => {
  const connections = useCommonStore(state => state.connections)
  const [dataSourceId, setDataSourceId] = useState<string>('')
  const [outputDir, setOutputDir] = useState<string>('')
  const [exportScope, setExportScope] = useState<'database' | 'table'>('database')
  const [noData, setNoData] = useState(false)
  const [includeViews, setIncludeViews] = useState(false)
  const [includeTriggers, setIncludeTriggers] = useState(false)
  const [includeRoutines, setIncludeRoutines] = useState(false)
  const [includeEvents, setIncludeEvents] = useState(false)
  const [disableForeignKeyChecks, setDisableForeignKeyChecks] = useState(true)
  const [extendedInsert, setExtendedInsert] = useState(true)
  const [compress, setCompress] = useState(false)
  const [setGtidPurged, setSetGtidPurged] = useState<'OFF' | 'AUTO' | 'ON'>('OFF')
  const [checkedKeys, setCheckedKeys] = useState<string[]>([])
  const [treeData, setTreeData] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [executing, setExecuting] = useState(false)
  const [activeTab, setActiveTab] = useState('options')
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [isMaximized, setIsMaximized] = useState(false)
  // 后台运行 + 停止 标志
  const inBackgroundRef = useRef(false)
  const abortedRef = useRef(false)
  const { styles } = useStyle()

  useEffect(() => {
    if (!visible) {
      setDataSourceId('')
      setOutputDir('')
      setExportScope('database')
      setNoData(false)
      setIncludeViews(false)
      setIncludeTriggers(false)
      setIncludeRoutines(false)
      setIncludeEvents(false)
      setDisableForeignKeyChecks(true)
      setExtendedInsert(true)
      setCompress(false)
      setSetGtidPurged('OFF')
      setCheckedKeys([])
      setTreeData([])
      setLogs([])
      setActiveTab('options')
      setExecuting(false)
    } else {
      inBackgroundRef.current = false
      abortedRef.current = false
    }
  }, [visible])

  useEffect(() => {
    if (!visible) return
    const handler = (_event: any, entry: LogEntry) => {
      setLogs(prev => [...prev, entry])
    }
    const unsubscribe = window.ipcRenderer.on('export:log', handler)
    return unsubscribe
  }, [visible])

  useEffect(() => {
    if (exportScope === 'table') {
      setIncludeRoutines(false)
      setIncludeEvents(false)
      setIncludeViews(false)
    }
  }, [exportScope])

  const loadTreeData = useCallback(async (dsId: string) => {
    if (!dsId) {
      setTreeData([])
      return
    }
    setLoading(true)
    try {
      const conn = connections.find(c => c.id === dsId)
      if (conn) {
        await dbService.initDataSource(dsId, conn)
        await metadataService.load(dsId)
        const dbNames = metadataService.getDbNames(dsId)
        const tree = dbNames.map(db => {
          const tables = metadataService.getTableNames(dsId, db)
          return {
            title: db,
            key: `db:${db}`,
            children: tables.map(t => ({
              title: t,
              key: `table:${db}:${t}`,
              isLeaf: true,
            })),
          }
        })
        setTreeData(tree)
      }
    } catch (error) {
      console.error('加载树数据失败:', error)
      setTreeData([])
    } finally {
      setLoading(false)
    }
  }, [connections])

  useEffect(() => {
    if (dataSourceId) {
      loadTreeData(dataSourceId)
      setCheckedKeys([])
    } else {
      setTreeData([])
      setCheckedKeys([])
    }
  }, [dataSourceId])

  // 切换导出范围时同步重置已选，避免 useEffect 滞后于渲染导致 Tree 警告
  const handleScopeChange = (scope: 'database' | 'table') => {
    setExportScope(scope)
    setCheckedKeys([])
  }

  // 点击库名/表名（title）时切换勾选，行为与点击 checkbox 一致
  const handleSelect = (_: React.Key[], info: { node: { key: React.Key } }) => {
    const key = info.node.key as string
    const next = new Set(checkedKeys)

    if (exportScope === 'database') {
      // 每个库都是叶子节点
      if (next.has(key)) next.delete(key)
      else next.add(key)
    } else {
      if (key.startsWith('table:')) {
        const parts = key.split(':')
        const dbKey = `db:${parts[1]}`
        const dbNode = treeData.find(n => n.key === dbKey)
        const tableKeys: string[] = (dbNode?.children || []).map((c: any) => c.key)

        if (next.has(key)) {
          next.delete(key)
          next.delete(dbKey) // 不再全选，移除父节点
        } else {
          next.add(key)
          if (tableKeys.every(k => next.has(k))) next.add(dbKey)
        }
      } else if (key.startsWith('db:')) {
        const dbNode = treeData.find(n => n.key === key)
        const tableKeys: string[] = (dbNode?.children || []).map((c: any) => c.key)
        const fullyChecked = next.has(key)
        if (fullyChecked) {
          next.delete(key)
          tableKeys.forEach(k => next.delete(k))
        } else {
          next.add(key)
          tableKeys.forEach(k => next.add(k))
        }
      }
    }

    setCheckedKeys(Array.from(next))
  }

  const handleSelectDirectory = async () => {
    const dir = await window.ipcRenderer.invoke('exportImport:selectDirectory')
    if (dir) setOutputDir(dir)
  }

  const displayTreeData = useMemo(() => {
    if (exportScope === 'database') {
      return treeData.map(node => ({
        ...node,
        children: undefined,
        isLeaf: true,
      }))
    }
    return treeData
  }, [treeData, exportScope])

  const getSelectedDatabasesAndTables = () => {
    const databases: string[] = []
    const tables: Record<string, string[]> = {}

    for (const key of checkedKeys) {
      if (key.startsWith('db:')) {
        const dbName = key.slice(3)
        if (!databases.includes(dbName)) databases.push(dbName)
        if (!tables[dbName]) tables[dbName] = []
      } else if (key.startsWith('table:')) {
        const parts = key.split(':')
        const dbName = parts[1]
        const tableName = parts[2]
        if (!tables[dbName]) tables[dbName] = []
        tables[dbName].push(tableName)
        if (!databases.includes(dbName)) databases.push(dbName)
      }
    }

    return { databases, tables }
  }

  const handleStart = async () => {
    if (!dataSourceId || !outputDir) return
    const conn = connections.find(c => c.id === dataSourceId)
    if (!conn) return
    const { databases, tables } = getSelectedDatabasesAndTables()
    if (databases.length === 0) return

    setExecuting(true)
    setLogs([])
    setActiveTab('logs')
    abortedRef.current = false

    // 任务级闭包
    const ctxOutputDir = outputDir
    const ctxSummary = databases.length > 1
      ? `${databases.length} 个数据库`
      : (databases[0] || '')

    try {
      const result: any = await window.ipcRenderer.invoke('exportImport:exportSql', {
        host: conn.host,
        port: conn.port,
        user: conn.user,
        password: conn.password,
        ssl: conn.ssl,
        databases,
        tables,
        outputDir,
        noData,
        includeViews,
        includeTriggers,
        includeRoutines,
        includeEvents,
        exportScope,
        disableForeignKeyChecks,
        extendedInsert,
        compress,
        setGtidPurged,
      })
      if (abortedRef.current) return
      if (inBackgroundRef.current) {
        if (result?.success) {
          notify.success({
            message: '导出完成',
            description: `${ctxSummary} 导出成功`,
            btn: (
              <Button size="small" type="link"
                onClick={() => window.ipcRenderer.invoke('exportImport:openDirectory', ctxOutputDir)}
              >打开导出目录</Button>
            ),
            duration: 0,
          })
        } else {
          notify.error({
            message: '导出失败',
            description: result?.message || `${ctxSummary} 导出失败（成功 ${result?.totalSuccess ?? 0}，失败 ${result?.totalFail ?? 0}）`,
            duration: 0,
          })
        }
      }
    } catch (error: any) {
      if (abortedRef.current) return
      if (inBackgroundRef.current) {
        notify.error({ message: '导出失败', description: `${ctxSummary}：${error.message}`, duration: 0 })
      } else {
        setLogs(prev => [...prev, { time: new Date().toLocaleTimeString('zh-CN', { hour12: false }), level: 'error', message: `导出异常: ${error.message}` }])
      }
    } finally {
      if (!inBackgroundRef.current) setExecuting(false)
    }
  }

  const handleRunInBackground = () => {
    inBackgroundRef.current = true
    onCancel()
  }

  const handleAbort = () => {
    abortedRef.current = true
    try { window.ipcRenderer.send('exportImport:abortExportSql') } catch {}
    setExecuting(false)
    setLogs(prev => [...prev, { time: new Date().toLocaleTimeString('zh-CN', { hour12: false }), level: 'error', message: '已停止导出' }])
  }

  const canStart = dataSourceId && outputDir && checkedKeys.length > 0

  const advancedDisabled = exportScope === 'table'
  
  return (
    <ResizableModal
      className={styles.modal}
      onMaximizeChange={(maximized) => setIsMaximized(maximized)}
      title="导出"
      open={visible}
      onCancel={onCancel}
      closable={!executing}
      mask={{ closable: !executing }}
      keyboard={!executing}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {executing && <Button danger onClick={handleAbort}>停止</Button>}
          <Button onClick={executing ? handleRunInBackground : onCancel}>
            {executing ? '后台运行' : '取消'}
          </Button>
          <Button type="primary" onClick={handleStart} disabled={!canStart || executing} loading={executing}>
            开始
          </Button>
        </div>
      }
      width={750}
    >
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'options',
            label: '导出选项',
            children: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: isMaximized ? '100%' : 700, overflowY: 'auto'  }}>
                <Card title="数据源" size="small">
                  <Select
                    style={{ width: '100%' }}
                    value={dataSourceId || undefined}
                    onChange={setDataSourceId}
                    options={connections.map(c => ({ label: c.name, value: c.id }))}
                    placeholder="请选择数据源"
                  />
                </Card>
                <Card title="导出设置" size="small">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                    <span style={{ whiteSpace: 'nowrap' }}>导出目录:</span>
                    <Input
                      value={outputDir}
                      onChange={e => setOutputDir(e.target.value)}
                      placeholder="选择导出目录"
                      style={{ flex: 1 }}
                    />
                    <Button icon={<FolderOpenOutlined />} onClick={handleSelectDirectory} />
                  </div>
                  <div style={{ marginBottom: 12 }}>
                    <span style={{ marginRight: 12 }}>导出范围:</span>
                    <Radio.Group value={exportScope} onChange={e => handleScopeChange(e.target.value)}>
                      <Radio value="database">库级别</Radio>
                      <Radio value="table">表级别</Radio>
                    </Radio.Group>
                  </div>
                  <div style={{ marginBottom: 12 }}>
                    <Checkbox
                      checked={noData}
                      onChange={e => setNoData(e.target.checked)}
                    >
                      不导出数据
                    </Checkbox>
                  </div>
                  <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                    <Checkbox
                      checked={includeViews}
                      onChange={e => setIncludeViews(e.target.checked)}
                      disabled={exportScope === 'table'}
                    >
                      包含视图
                    </Checkbox>
                    <Checkbox
                      checked={includeTriggers}
                      onChange={e => setIncludeTriggers(e.target.checked)}
                    >
                      包含触发器
                    </Checkbox>
                    <Checkbox
                      checked={includeRoutines}
                      onChange={e => setIncludeRoutines(e.target.checked)}
                      disabled={advancedDisabled}
                    >
                      包含函数/存储过程
                    </Checkbox>
                    <Checkbox
                      checked={includeEvents}
                      onChange={e => setIncludeEvents(e.target.checked)}
                      disabled={advancedDisabled}
                    >
                      包含事件
                    </Checkbox>
                  </div>
                  {advancedDisabled && (
                    <div style={{ color: '#999', fontSize: 12, marginTop: 4 }}>
                      表级别导出不支持视图、函数/存储过程和事件
                    </div>
                  )}
                  <div style={{ borderTop: '1px solid #f0f0f0', margin: '12px 0' }} />
                  <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: 8 }}>
                    <Checkbox checked={disableForeignKeyChecks} onChange={e => setDisableForeignKeyChecks(e.target.checked)}>
                      关闭外键检查
                    </Checkbox>
                    <Checkbox checked={extendedInsert} onChange={e => setExtendedInsert(e.target.checked)}>
                      合并 INSERT
                    </Checkbox>
                    <Checkbox checked={compress} onChange={e => setCompress(e.target.checked)}>
                      开启传输压缩
                    </Checkbox>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
                  
                </Card>
                <Card
                  title="选择对象"
                  size="small"
                  styles={{ body: { padding: '8px 12px' } }}
                >
                  {loading ? (
                    <div style={{ textAlign: 'center', padding: 20 }}><Spin /></div>
                  ) : displayTreeData.length > 0 ? (
                    <Tree
                      checkable
                      selectedKeys={[]}
                      checkedKeys={checkedKeys}
                      onCheck={(keys) => setCheckedKeys(keys as string[])}
                      onSelect={handleSelect}
                      treeData={displayTreeData}
                      style={{ fontSize: 13 }}
                    />
                  ) : (
                    <div style={{ textAlign: 'center', color: '#999', padding: 20 }}>
                      {dataSourceId ? '暂无数据' : '请先选择数据源'}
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
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="log-area" style={{ maxHeight: isMaximized ? '100%' : 560, overflowY: 'auto' }}>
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
                {outputDir && (
                  <Button
                    icon={<FolderOpenOutlined />}
                    onClick={() => window.ipcRenderer.invoke('exportImport:openDirectory', outputDir)}
                  >
                    打开导出目录
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />
    </ResizableModal>
  )
}

export default ExportModal
