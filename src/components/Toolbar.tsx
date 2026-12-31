import React, { useState, useMemo, useEffect } from 'react'
import { Button, Space, Tabs, Tag, Empty, Popconfirm, Pagination, Dropdown, Modal, Input } from 'antd'
import {
  PlusOutlined,
  SearchOutlined,
  EyeOutlined,
  FunctionOutlined,
  UserOutlined,
  DownloadOutlined,
  FileSearchOutlined,
  DeleteOutlined,
  CodeOutlined,
  HistoryOutlined,
  CopyOutlined,
  EditOutlined,
  ApartmentOutlined,
} from '@ant-design/icons'
import ConnectionModal from './ConnectionModal'
import dbService from '@/services/MysqlService'
import dbConnectionService from '@/services/dbConnectionService'
import { getConnectionById } from '@/utils/connectionLookup'
import { DbConfig } from '@/types/db'
import messageService from '@/services/messageService'
import modalService from '@/services/ModalService'
import useCommonStore from '@/store/common'
import { sqlLogService, SqlLogItem, SqlCategory } from '@/utils/sqlLogService'
import savedQueryService from '@/services/savedQueryService'
import cloudSavedQueryService from '@/services/cloudSavedQueryService'
import ResizableModal from './ResizableModal/ResizableModal'
import UserAvatarPopover from './Auth/UserAvatarPopover'
import CloudLoginPrompt from './CloudSync/CloudLoginPrompt'
import SaveTargetModal, { SaveTarget } from './CloudSync/SaveTargetModal'
import useUserStore from '@/store/user'
import cloudConnectionService from '@/services/cloudConnectionService'
import settingsService from '@/services/settingsService'
import { formatTime } from '@/utils/util'
import { checkSavedQueryCapacity, isSavedQueryNameExists } from '@/utils/savedQueryCap'
import { isConnectionNameExists } from '@/utils/connectionName'

const Toolbar: React.FC = () => {
  const [connectionModalVisible, setConnectionModalVisible] = useState(false)
  const [savedQueriesModalVisible, setSavedQueriesModalVisible] = useState(false)
  const [savedQueries, setSavedQueries] = useState<any[]>([])
  const [savedQueryTab, setSavedQueryTab] = useState<'全部' | '本地' | '云端'>('全部')
  const [renamingQuery, setRenamingQuery] = useState<any | null>(null)
  const [renamingValue, setRenamingValue] = useState('')
  const [logsModalVisible, setLogsModalVisible] = useState(false)
  const [logDetail, setLogDetail] = useState<SqlLogItem | null>(null)
  const [logs, setLogs] = useState<SqlLogItem[]>([])
  const [activeLogTab, setActiveLogTab] = useState<string>('全部')
  const [logPage, setLogPage] = useState(1)
  const [logPageSize, setLogPageSize] = useState(100)
  const { setConnections, setCloudConnections, setOpenNewQueryTab, setSelectedQuery, selectedDataSource, selectedDatabase, tabs, setTabs, setActiveTab } = useCommonStore()
  const [isMaximized1, setIsMaximized1] = useState(false)
  const [isMaximized2, setIsMaximized2] = useState(false)
  const [isMaximized3, setIsMaximized3] = useState(false)
  const user = useUserStore(state => state.user)
  const openLogin = useUserStore(state => state.openLogin)
  const openRegister = useUserStore(state => state.openRegister)

  // 新建数据源时保存目标选择（本地/云端）的待处理数据
  const [pendingConnection, setPendingConnection] = useState<(Partial<DbConfig> & { name?: string }) | null>(null)
  const [saveTargetOpen, setSaveTargetOpen] = useState(false)

  const handleConnectionClick = () => {
    setConnectionModalVisible(true)
  }

  /** 按目标保存数据源连接到本地或云端；重名时返回 false（调用方应保持弹窗打开） */
  const routeSaveConnection = async (data: Partial<DbConfig> & { name?: string }, target: SaveTarget): Promise<boolean> => {
    const name = data.name || ''
    // 重名检查：仅目标作用域，本地与云端允许重名
    if (name && isConnectionNameExists(name, target)) {
      messageService.warning(`${target === 'cloud' ? '云端' : '本地'}已存在同名数据源`)
      return false
    }
    const payload = { ...data, type: 'mysql' } as Omit<import('@/services/dbConnectionService').DbConnection, 'id'>
    if (target === 'cloud') {
      await cloudConnectionService.add(payload)
      setCloudConnections(cloudConnectionService.getAll())
      messageService.success('已保存到云端')
    } else {
      dbConnectionService.add(payload)
      setConnections(dbConnectionService.getAll())
      messageService.success('连接信息保存成功')
    }
    return true
  }

  const handleConnectionComplete = (data: Partial<DbConfig> & { name?: string }) => {
    if (!data.host || !data.port) {
      messageService.error('主机名和端口不能为空');
      return;
    }

    // 未登录：默认保存到本地
    if (!user) {
      routeSaveConnection(data, 'local')
        .then(ok => { if (ok) setConnectionModalVisible(false) })
        .catch(error => {
          console.error('保存连接信息失败:', error);
          messageService.error('保存连接信息失败');
        })
      return
    }

    // 已登录：若设过默认目标则直接走，否则弹窗让用户选
    const pref = settingsService.get('defaultConnectionSaveTarget')
    if (pref) {
      routeSaveConnection(data, pref)
        .then(ok => { if (ok) setConnectionModalVisible(false) })
        .catch(error => {
          console.error('保存连接信息失败:', error);
          messageService.error('保存连接信息失败');
        })
      return
    }
    setPendingConnection(data)
    setSaveTargetOpen(true)
  }

  const handleSaveTargetChoose = async (target: SaveTarget, remember: boolean) => {
    if (remember) settingsService.set('defaultConnectionSaveTarget', target)
    if (pendingConnection) {
      try {
        const ok = await routeSaveConnection(pendingConnection, target)
        if (ok) setConnectionModalVisible(false)
      } catch (error) {
        console.error('保存连接信息失败:', error);
        messageService.error('保存连接信息失败');
      }
    }
    setSaveTargetOpen(false)
    setPendingConnection(null)
  }

  const handleTestConnection = async (config: DbConfig) => {
    const result = await dbService.testConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database
    })
    if (result.success) {
      messageService.success('数据库连接测试成功')
    } else {
      messageService.error(`数据库连接测试失败: ${result.error || '未知错误'}`)
    }
  }

  const handleNewQueryClick = () => {
    // 设置 openNewQueryTab 状态为 true，通知 MainContent 组件打开新的查询标签页
    setOpenNewQueryTab(true)
    setSavedQueriesModalVisible(false)
  }

  // 合并本地 + 云端查询，按修改时间倒序
  const refreshSavedQueries = () => {
    const local = savedQueryService.getAll().map(q => ({ ...q, scope: (q.scope || 'local') as 'local' | 'cloud' }))
    const cloud = cloudSavedQueryService.getAll().map(q => ({ ...q, scope: 'cloud' as const }))
    const merged = [...local, ...cloud].sort((a, b) => {
      const at = new Date(a.updatedAt || a.createdAt).getTime()
      const bt = new Date(b.updatedAt || b.createdAt).getTime()
      return bt - at
    })
    setSavedQueries(merged)
  }

  // 打开已保存查询列表
  const handleOpenSavedQueries = () => {
    refreshSavedQueries()
    setSavedQueryTab('全部')
    setSavedQueriesModalVisible(true)
  }

  const handleDeleteQuery = (query: any) => {
    modalService.confirm({
      title: '确认删除',
      content: `确定删除查询「${query.name}」吗？`,
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        if (query.scope === 'cloud') {
          await cloudSavedQueryService.delete(query.id)
        } else {
          savedQueryService.delete(query.id)
        }
        refreshSavedQueries()
        messageService.success('已删除')
      },
    })
  }

  const handleCopyQuery = async (query: any, target: 'local' | 'cloud') => {
    const { id: _id, ...rest } = query
    const targetService = target === 'cloud' ? cloudSavedQueryService : savedQueryService
    // 达上限则提示并放弃复制（本地 20 / 云端 10）
    if (!checkSavedQueryCapacity(targetService, target)) {
      return
    }
    // 重名检查：目标作用域已有同名则提示并放弃
    if (isSavedQueryNameExists(query.name, target)) {
      messageService.warning(`${target === 'cloud' ? '云端' : '本地'}已存在同名查询`)
      return
    }
    try {
      if (target === 'cloud') {
        await cloudSavedQueryService.add({ ...rest, scope: 'cloud' })
        setSavedQueryTab('云端')
        messageService.success('已复制到云端')
      } else {
        savedQueryService.add({ ...rest, scope: 'local' })
        setSavedQueryTab('本地')
        messageService.success('已复制到本地')
      }
      refreshSavedQueries()
    } catch (error) {
      console.error('复制查询失败:', error)
      messageService.error('复制查询失败')
    }
  }

  // 重命名查询
  const handleRenameQuery = (query: any) => {
    setRenamingQuery(query)
    setRenamingValue(query.name)
  }

  const handleConfirmRename = async () => {
    if (!renamingQuery) return
    const newName = renamingValue.trim()
    if (!newName) {
      messageService.warning('查询名称不能为空')
      return
    }
    if (newName === renamingQuery.name) {
      setRenamingQuery(null)
      return
    }
    // 重名检查：仅判断当前作用域，本地与云端允许重名
    if (isSavedQueryNameExists(newName, renamingQuery.scope, renamingQuery.id)) {
      messageService.warning(`${renamingQuery.scope === 'cloud' ? '云端' : '本地'}已存在同名查询`)
      return
    }
    try {
      const now = new Date().toISOString()
      if (renamingQuery.scope === 'cloud') {
        await cloudSavedQueryService.update(renamingQuery.id, { name: newName, updatedAt: now })
      } else {
        savedQueryService.update(renamingQuery.id, { name: newName, updatedAt: now })
      }
      refreshSavedQueries()
      messageService.success('已重命名')
      setRenamingQuery(null)
    } catch (error) {
      console.error('重命名失败:', error)
      messageService.error('重命名失败')
    }
  }

  const localSavedQueries = useMemo(() => savedQueries.filter(q => q.scope === 'local'), [savedQueries])
  const cloudSavedQueries = useMemo(() => savedQueries.filter(q => q.scope === 'cloud'), [savedQueries])

  // 列表项右键菜单：复制到另一作用域 + 删除
  const queryMenuItems = (query: any) => {
    const items: any[] = []
    if (query.scope === 'cloud') {
      items.push({ key: 'copy', label: '复制到本地', icon: <CopyOutlined />, onClick: () => handleCopyQuery(query, 'local') })
    } else if (user) {
      items.push({ key: 'copy', label: '复制到云端', icon: <CopyOutlined />, onClick: () => handleCopyQuery(query, 'cloud') })
    }
    items.push({ key: 'rename', label: '重命名', icon: <EditOutlined />, onClick: () => handleRenameQuery(query) })
    items.push({ key: 'delete', label: '删除', icon: <DeleteOutlined />, danger: true, onClick: () => handleDeleteQuery(query) })
    return items
  }

  const renderSavedQueryList = (list: any[]) => (
    <div style={{ maxHeight: isMaximized2 ? 'initial' : 440, overflowY: 'auto' }}>
      {list.length > 0 ? (
        list.map((query) => (
          <Dropdown
            key={query.id}
            trigger={['contextMenu']}
            menu={{ items: queryMenuItems(query) }}
          >
          <div
            onClick={() => handleDoubleClickQuery(query)}
            style={{
              cursor: 'pointer',
              borderBottom: '1px solid #f0f0f0',
              padding: '8px 0',
              display: 'flex',
              flexDirection: 'column'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Tag color={query.scope === 'cloud' ? 'blue' : 'green'} style={{ margin: 0 }}>
                  {query.scope === 'cloud' ? '云端' : '本地'}
                </Tag>
                {query.name}
              </span>
              <span style={{ fontSize: '12px', color: '#999' }}>
                创建时间：{formatTime(query.createdAt)}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{
                  fontSize: '12px',
                  color: '#666',
                  marginTop: '4px',
                  flex: 1,
                  minWidth: 0,
                  marginRight: 12,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
                title={query.sql}
              >
                {query.sql}
              </div>
              <span style={{ fontSize: '12px', color: '#999' }}>
                修改时间：{formatTime(query.updatedAt)}
              </span>
            </div>
          </div>
          </Dropdown>
        ))
      ) : (
        <div style={{ padding: '20px', textAlign: 'center', color: '#999' }}>
          暂无保存的查询
        </div>
      )}
    </div>
  )

  // 处理双击查询项
  const handleDoubleClickQuery = (query: any) => {
    // 设置选中的查询信息
    setSelectedQuery(query)
    // 打开新的查询标签页
    setOpenNewQueryTab(true)
    setSavedQueriesModalVisible(false)
  }

  // 打开日志列表
  const handleLogs = () => {
    setLogs(sqlLogService.getLogs())
    setLogsModalVisible(true)
  }

  const filteredLogs = useMemo(() => {
    if (activeLogTab === '全部') return logs
    return logs.filter(log => log.category === activeLogTab)
  }, [logs, activeLogTab])

  // 切换分类或重开弹窗时回到第一页
  useEffect(() => {
    setLogPage(1)
  }, [activeLogTab, logsModalVisible])

  const pagedLogs = useMemo(() => {
    const reversed = [...filteredLogs].reverse()
    const start = (logPage - 1) * logPageSize
    return reversed.slice(start, start + logPageSize)
  }, [filteredLogs, logPage, logPageSize])

  // 把 (?,?,?,...) 占位符组缩略显示，连续多组合并为 × N 组
  // 例：INSERT ... VALUES (?,?,?),(?,?,?),(?,?,?) → INSERT ... VALUES (?×3) × 3 组
  const abbreviatePlaceholders = (sql: string): string => {
    // 匹配 (?), (?, ?), (?, ?, ?, ?)... 这种纯占位符组（可能带空格）
    const groupRe = /\(\s*\?(?:\s*,\s*\?)*\s*\)/g
    // 先把每组替换成占位标记并记录列数
    const counts: number[] = []
    let placeholderSql = sql.replace(groupRe, (m) => {
      const n = (m.match(/\?/g) || []).length
      counts.push(n)
      return `__PLACEHOLDER_GROUP_${counts.length - 1}__`
    })
    if (counts.length === 0) return sql
    // 把连续的同列数标记合并为 (?×n) × m 组
    const tokenRe = /__PLACEHOLDER_GROUP_(\d+)__(?:\s*,\s*__PLACEHOLDER_GROUP_(\d+)__)*/g
    placeholderSql = placeholderSql.replace(tokenRe, (m) => {
      const ids = [...m.matchAll(/__PLACEHOLDER_GROUP_(\d+)__/g)].map(x => Number(x[1]))
      const first = counts[ids[0]]
      const allSame = ids.every(id => counts[id] === first)
      if (allSame && ids.length > 1) {
        return `(?×${first}) × ${ids.length} 组`
      }
      if (ids.length === 1) {
        return `(?×${first})`
      }
      // 列数不一致：保留原始展开
      return ids.map(id => `(?×${counts[id]})`).join(', ')
    })
    return placeholderSql
  }

  const SQL_INLINE_MAX = 400
  const renderSqlText = (log: SqlLogItem) => {
    const abbrev = abbreviatePlaceholders(log.sql)
    if (abbrev.length > SQL_INLINE_MAX) {
      return (
        <>
          {abbrev.slice(0, SQL_INLINE_MAX)}
          {' ... '}
          <a
            style={{ fontSize: '12px', whiteSpace: 'nowrap' }}
            onClick={() => setLogDetail(log)}
          >
            详情
          </a>
        </>
      )
    }
    return abbrev
  }

  const categoryColor: Record<SqlCategory, string> = {
    DDL: 'blue',
    DQL: 'green',
    DML: 'orange',
    '其他': 'default',
  }

  const handleClearLogs = () => {
    sqlLogService.clearLogs()
    setLogs([])
  }
  // 打开用户管理
  const handleUserManager = () => {
    if (!selectedDataSource) {
      messageService.warning('请先选择一个数据源')
      return
    }
    // 同数据源已存在则切换过去
    const existing = tabs.find(t => t.type === 'user-manager'
      && t.props?.dataSourceId === selectedDataSource)
    if (existing) {
      setActiveTab(existing.key)
      return
    }
    const newTabKey = `user-${Date.now()}`
    const newTab: any = {
      key: newTabKey,
      label: <span><UserOutlined /> 用户管理</span>,
      closable: true,
      isModified: false,
      type: 'user-manager',
      props: {
        dataSourceId: selectedDataSource,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  // 打开视图管理
  const handleViewManager = () => {
    if (!selectedDatabase) {
      messageService.warning('请先选择一个数据库')
      return
    }
    const existing = tabs.find(t => t.type === 'view-manager'
      && t.props?.dataSourceId === selectedDataSource
      && t.props?.databaseName === selectedDatabase)
    if (existing) {
      setActiveTab(existing.key)
      return
    }
    const newTabKey = `view-${Date.now()}`
    const newTab: any = {
      key: newTabKey,
      label: <span><EyeOutlined /> 视图-{selectedDatabase}</span>,
      closable: true,
      isModified: false,
      type: 'view-manager',
      props: {
        dataSourceId: selectedDataSource,
        databaseName: selectedDatabase,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  // 打开函数管理
  const handleFunctionManager = () => {
    if (!selectedDatabase) {
      messageService.warning('请先选择一个数据库')
      return
    }
    const existing = tabs.find(t => t.type === 'function-manager'
      && t.props?.dataSourceId === selectedDataSource
      && t.props?.databaseName === selectedDatabase)
    if (existing) {
      setActiveTab(existing.key)
      return
    }
    const newTabKey = `func-${Date.now()}`
    const newTab: any = {
      key: newTabKey,
      label: <span><FunctionOutlined /> 函数-{selectedDatabase}</span>,
      closable: true,
      isModified: false,
      type: 'function-manager',
      props: {
        dataSourceId: selectedDataSource,
        databaseName: selectedDatabase,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  // 打开物理模型设计器（新开未命名模型 Tab）
  const handleModelClick = () => {
    const newTabKey = `model-${Date.now()}`
    const modelCount = tabs.filter(t => t.type === 'model').length
    const newTab: any = {
      key: newTabKey,
      label: <span><ApartmentOutlined /> {modelCount === 0 ? '未命名模型' : `未命名模型 ${modelCount + 1}`}</span>,
      closable: true,
      isModified: false,
      type: 'model',
      props: {},
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  // 打开命令行
  const handleCommandLine = () => {
    if (!selectedDataSource) {
      messageService.warning('请先选择一个数据源')
      return
    }
    // 命令行：同数据源 + 同数据库（含均无库的情况）算同一个 tab
    const targetDb = selectedDatabase || ''
    const existing = tabs.find(t => t.type === 'command-line'
      && t.props?.dataSourceId === selectedDataSource
      && (t.props?.databaseName || '') === targetDb)
    if (existing) {
      setActiveTab(existing.key)
      return
    }
    const newTabKey = `cmd-${Date.now()}`
    const conn = getConnectionById(selectedDataSource)
    const label = selectedDatabase
      ? <span><CodeOutlined /> 命令行 - {selectedDatabase}</span>
      : <span><CodeOutlined /> 命令行 - {conn?.name || selectedDataSource}</span>
    const newTab: any = {
      key: newTabKey,
      label,
      closable: true,
      isModified: false,
      type: 'command-line',
      props: {
        dataSourceId: selectedDataSource,
        databaseName: targetDb,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  // 打开备份管理
  const handleBackupManager = () => {
    if (!selectedDatabase) {
      messageService.warning('请先选择一个数据库')
      return
    }
    const existing = tabs.find(t => t.type === 'backup-manager'
      && t.props?.dataSourceId === selectedDataSource
      && t.props?.databaseName === selectedDatabase)
    if (existing) {
      setActiveTab(existing.key)
      return
    }
    const newTabKey = `backup-${Date.now()}`
    const newTab: any = {
      key: newTabKey,
      label: <span><DownloadOutlined /> 备份-{selectedDatabase}</span>,
      closable: true,
      isModified: false,
      type: 'backup-manager',
      tooltip: `备份 - ${selectedDatabase}`,
      props: {
        dataSourceId: selectedDataSource,
        databaseName: selectedDatabase,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }
  return (
    <>
      <div style={{ 
        padding: '4px 16px', 
        backgroundColor: '#f0f0f0', 
        borderBottom: '1px solid #d0d0d0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12
      }}>
        <Space>
          <Button type="primary" icon={<PlusOutlined />} onClick={handleConnectionClick}>连接</Button>
          <Button icon={<SearchOutlined />} onClick={handleNewQueryClick} type="primary" ghost className="bg-white!">新建查询</Button>
          <Button icon={<FileSearchOutlined />} onClick={handleOpenSavedQueries}>查询</Button>
          <Button icon={<HistoryOutlined />} onClick={handleLogs}>操作日志</Button>
          <Button icon={<UserOutlined />} onClick={handleUserManager}>用户</Button>
          {/* <Button icon={<TableOutlined />}>表</Button> */}
          <Button icon={<EyeOutlined />} onClick={handleViewManager}>视图</Button>
          <Button icon={<FunctionOutlined />} onClick={handleFunctionManager}>函数</Button>
          {/* <Dropdown>
            <Button icon={<MoreOutlined />}>其他</Button>
          </Dropdown> */}
          <Button icon={<DownloadOutlined />} onClick={handleBackupManager}>备份</Button>
          <Button icon={<CodeOutlined />} onClick={handleCommandLine}>命令行</Button>
          <Button icon={<ApartmentOutlined />} onClick={handleModelClick}>模型</Button>
        </Space>
        <UserAvatarPopover />
      </div>
      
      <ConnectionModal
        visible={connectionModalVisible}
        onCancel={() => setConnectionModalVisible(false)}
        onComplete={handleConnectionComplete}
        onTest={handleTestConnection}
      />

      <SaveTargetModal
        open={saveTargetOpen}
        title="保存数据源到"
        description="选择该数据源连接的保存位置，可随时在设置中修改默认值。"
        allowCloud
        onChoose={handleSaveTargetChoose}
        onCancel={() => {
          setSaveTargetOpen(false)
          setPendingConnection(null)
        }}
      />
      
      {/* 操作日志模态框 */}
      <ResizableModal
        onMaximizeChange={(isMaximized) => setIsMaximized1(isMaximized)}
        title="操作日志"
        open={logsModalVisible}
        onCancel={() => setLogsModalVisible(false)}
        width={900}
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <Popconfirm title="确定清空所有日志？" onConfirm={handleClearLogs} okText="确定" cancelText="取消">
              <Button danger icon={<DeleteOutlined />}>清空日志</Button>
            </Popconfirm>
            <Button onClick={() => setLogsModalVisible(false)}>关闭</Button>
          </div>
        }
      >
        <Tabs
          activeKey={activeLogTab}
          onChange={setActiveLogTab}
          className="h-full overflow-hidden"
          items={['全部', 'DDL', 'DQL', 'DML', '其他'].map(key => ({
            key,
            label: `${key}${key === '全部' ? `(${logs.length})` : `(${logs.filter(l => l.category === key).length})`}`,
            children: filteredLogs.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', maxHeight: isMaximized1 ? '100%' : '520px' }}>
                <div className="scrollWrap" style={{ flex: 1, paddingRight: 4, overflowY: 'auto' }}>
                  {pagedLogs.map(log => {
                    return (
                      <div
                        key={log.id}
                        style={{
                          borderBottom: '1px solid #f0f0f0',
                          padding: '8px 0',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <Tag>{getConnectionById(log.dataSourceId)?.name || log.dataSourceId}</Tag>
                            <Tag color={categoryColor[log.category]}>{log.category}</Tag>
                            <Tag color={log.status === 'success' ? 'success' : 'error'}>{log.status === 'success' ? '成功' : '失败'}</Tag>
                            {log.affectedRows != null && log.affectedRows > 0 && (
                              <Tag color="blue">{log.affectedRows} 行受影响</Tag>
                            )}
                          </div>
                          <span style={{ fontSize: '12px', color: '#999'}}>
                            {formatTime(log.timestamp)} {log.duration != null ? `(${log.duration}ms)` : ''}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: '13px',
                            fontFamily: 'monospace',
                            wordBreak: 'break-all',
                            color: '#333',
                          }}
                        >
                          {renderSqlText(log)}
                        </div>
                        {log.error && (
                          <div style={{ fontSize: '12px', color: '#ff4d4f' }}>{log.error}</div>
                        )}
                      </div>
                    )
                  })}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 8, borderTop: '1px solid #f0f0f0' }}>
                  <Pagination
                    size="small"
                    current={logPage}
                    pageSize={logPageSize}
                    total={filteredLogs.length}
                    showSizeChanger
                    pageSizeOptions={[50, 100, 200, 500]}
                    showTotal={(total) => `共 ${total} 条`}
                    onChange={(p, s) => {
                      setLogPage(p)
                      if (s !== logPageSize) setLogPageSize(s)
                    }}
                  />
                </div>
              </div>
            ) : (
              <Empty description="暂无日志记录" />
            ),
          }))}
        />
      </ResizableModal>

      {/* 已保存查询列表模态框 */}
      <ResizableModal
        title="已保存的查询"
        onMaximizeChange={(isMaximized) => setIsMaximized2(isMaximized)}
        open={savedQueriesModalVisible}
        onCancel={() => setSavedQueriesModalVisible(false)}
        width={800}
        footer={null}
      >
        <Tabs
          activeKey={savedQueryTab}
          onChange={(k) => setSavedQueryTab(k as '全部' | '本地' | '云端')}
          style={{ height: 'calc(100% - 36px - 8px)' }}
          items={[
            {
              key: '全部',
              label: `全部 (${savedQueries.length})`,
              children: renderSavedQueryList(savedQueries),
            },
            {
              key: '本地',
              label: `本地 (${localSavedQueries.length})`,
              children: renderSavedQueryList(localSavedQueries),
            },
            {
              key: '云端',
              label: `云端 (${cloudSavedQueries.length})`,
              // 未登录时云端没有数据，展示登录/注册引导（与左侧树云端 Tab 一致）
              children: user
                ? renderSavedQueryList(cloudSavedQueries)
                : <CloudLoginPrompt onLogin={openLogin} onRegister={openRegister} />,
            },
          ]}
        />
        <div style={{ marginTop: '16px', textAlign: 'right' }}>
          <Button type="primary" onClick={handleNewQueryClick}>
            新建查询
          </Button>
        </div>
      </ResizableModal>

      {/* 重命名查询弹窗 */}
      <Modal
        title="重命名查询"
        open={!!renamingQuery}
        onOk={handleConfirmRename}
        onCancel={() => setRenamingQuery(null)}
        okText="确定"
        cancelText="取消"
        destroyOnHidden
      >
        <Input
          value={renamingValue}
          onChange={e => setRenamingValue(e.target.value)}
          placeholder="请输入查询名称"
          autoFocus
          onPressEnter={handleConfirmRename}
        />
      </Modal>

      {/* 日志详情弹窗 */}
      <ResizableModal
        onMaximizeChange={(isMaximized) => setIsMaximized3(isMaximized)}
        title="日志详情"
        open={!!logDetail}
        onCancel={() => setLogDetail(null)}
        footer={<Button onClick={() => setLogDetail(null)}>关闭</Button>}
        width={800}
        destroyOnHidden
      >
        {logDetail && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Tag>{getConnectionById(logDetail.dataSourceId)?.name || logDetail.dataSourceId}</Tag>
              <Tag color={categoryColor[logDetail.category]}>{logDetail.category}</Tag>
              <Tag color={logDetail.status === 'success' ? 'success' : 'error'}>{logDetail.status === 'success' ? '成功' : '失败'}</Tag>
              {logDetail.affectedRows != null && logDetail.affectedRows > 0 && (
                <Tag color="blue">{logDetail.affectedRows} 行受影响</Tag>
              )}
              <span style={{ fontSize: '12px', color: '#999', marginLeft: 'auto' }}>
                {formatTime(logDetail.timestamp)} {logDetail.duration != null ? `(${logDetail.duration}ms)` : ''}
              </span>
            </div>
            <div
              style={{
                fontSize: '13px',
                fontFamily: 'monospace',
                wordBreak: 'break-all',
                color: '#333',
                backgroundColor: '#fafafa',
                padding: 12,
                borderRadius: 4,
                border: '1px solid #f0f0f0',
                flex: 1,
                maxHeight: isMaximized3 ? 'initial' : 500,
                overflowY: 'auto',
                whiteSpace: 'pre-wrap',
              }}
            >
              {logDetail.sql}
            </div>
            {logDetail.error && (
              <div style={{ fontSize: '13px', color: '#ff4d4f', backgroundColor: '#fff2f0', padding: 12, borderRadius: 4, border: '1px solid #ffccc7', whiteSpace: 'pre-wrap' }}>
                {logDetail.error}
              </div>
            )}
          </div>
        )}
      </ResizableModal>
    </>
  )
}

export default Toolbar