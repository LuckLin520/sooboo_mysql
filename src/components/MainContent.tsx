import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Layout, Tabs, Button, Table, Spin, Tooltip } from 'antd'
import TableEditor from './TableEditor'
import UserManager from './UserManager/UserManager'
import UserEditTab from './UserManager/UserEditTab'
import ViewManager from './ViewManager/ViewManager'
import BackupManager from './BackupManager/BackupManager'
import CommandLine from './CommandLine'
import FunctionManager from './FunctionManager/FunctionManager'
import TriggerManager from './TriggerManager/TriggerManager'
import EventManager from './EventManager/EventManager'
import useDataSourceOperation from '@/hooks/useDataSourceOpration'
import useTabContextMenu from '@/hooks/useTabContextMenu'
import { useAllConnections } from '@/hooks/useAllConnections'
import {
  LinkOutlined,
  DatabaseOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  ApartmentOutlined,
} from '@ant-design/icons'
import dbService from '@/services/MysqlService'
import useCommonStore, { TabItem } from '@/store/common'
import SqlEditor from './SqlEditor'
import TableDataViewer from './TableDataViewer'
import ModelEditor from './ModelDesigner/ModelEditor'
import type { ModelEditorHandle } from './ModelDesigner/ModelEditor'
import modalService from '@/services/ModalService'
import messageService from '@/services/messageService'
import modelService from '@/services/modelService'
import { formatStorageSize } from '@/utils/util'
import PageSearchControl from './PageSearch'
import { usePageSearch } from '@/hooks/usePageSearch'

const { Content } = Layout

/** 列表搜索覆盖的字段（与表格列一致） */
const DB_SEARCH_FIELDS = ['name', 'charset', 'collation', 'size'] as const
const TABLE_SEARCH_FIELDS = ['name', 'autoIncrement', 'modifyDate', 'dataLength', 'engine', 'rows', 'comment'] as const

interface TableInfo {
  key: string;
  name: string;
  autoIncrement: number;
  modifyDate: string;
  dataLength: string;
  engine: string;
  rows: number;
  comment: string;
}

interface TabLabelProps {
  tab: TabItem
  onContextMenu: (e: React.MouseEvent, tabKey: string) => void
  onClose: (key: string) => void
  selectedDataSource?: string | null
  selectedDatabase?: string | null
  connections: any[]
}

const TabLabel: React.FC<TabLabelProps> = React.memo(({
  tab,
  onContextMenu,
  onClose,
  selectedDataSource,
  selectedDatabase,
  connections,
}) => {
  let tooltipTitle: React.ReactNode | undefined
  const tableInfo = tab.tableInfo

  if (tableInfo) {
    tooltipTitle = (
      <div>
        <div>数据库: {tableInfo.databaseName}</div>
        <div>数据源: {connections.find((conn: any) => conn.id === tableInfo.dataSourceId)?.name || tableInfo.dataSourceId}</div>
      </div>
    )
  } else if (tab.key === 'objects' && selectedDataSource && selectedDatabase) {
    tooltipTitle = (
      <div>
        <div>数据源: {connections.find((conn: any) => conn.id === selectedDataSource)?.name || selectedDataSource}</div>
      </div>
    )
  } else if (
    tab.type === 'user-manager' ||
    tab.type === 'user-edit' ||
    tab.type === 'view-manager' ||
    tab.type === 'function-manager' ||
    tab.type === 'trigger-manager' ||
    tab.type === 'event-manager' ||
    tab.type === 'command-line' ||
    tab.type === 'backup-manager'
  ) {
    const dsId = tab.props?.dataSourceId
    const dbName = tab.props?.databaseName
    if (dsId) {
      tooltipTitle = (
        <div>
          <div>数据源: {connections.find((conn: any) => conn.id === dsId)?.name || dsId}</div>
          {dbName && <div>数据库: {dbName}</div>}
        </div>
      )
    }
  }

  return (
    <Tooltip title={tooltipTitle} placement="bottom">
      <div className="flex items-center" onContextMenu={(e) => onContextMenu(e, tab.key)}>
        {tab.isModified && <span style={{ color: '#ff4d4f', marginRight: '4px' }}>*</span>}
        {tab.label}
        {tab.closable && (
          <Button
            type="text"
            onClick={(e) => {
              e.stopPropagation()
              onClose(tab.key)
            }}
          >
            ×
          </Button>
        )}
      </div>
    </Tooltip>
  )
})

const MainContent: React.FC = () => {
  const selectedDataSource = useCommonStore(state => state.selectedDataSource)
  const selectedDatabase = useCommonStore(state => state.selectedDatabase)
  // 本地 + 云端连接：对象页/表列表只拿 dataSourceId，必须两边都能查到（含云端）
  const connections = useAllConnections()
  const openNewQueryTab = useCommonStore(state => state.openNewQueryTab)
  const setOpenNewQueryTab = useCommonStore(state => state.setOpenNewQueryTab)
  const openNewTableTab = useCommonStore(state => state.openNewTableTab)
  const setOpenNewTableTab = useCommonStore(state => state.setOpenNewTableTab)
  const newTableInfo = useCommonStore(state => state.newTableInfo)
  const setNewTableInfo = useCommonStore(state => state.setNewTableInfo)
  const isEditTableMode = useCommonStore(state => state.isEditTableMode)
  const setIsEditTableMode = useCommonStore(state => state.setIsEditTableMode)
  const editTableInfo = useCommonStore(state => state.editTableInfo)
  const setEditTableInfo = useCommonStore(state => state.setEditTableInfo)
  const selectedQuery = useCommonStore(state => state.selectedQuery)
  const setSelectedQuery = useCommonStore(state => state.setSelectedQuery)
  const openNewModelTab = useCommonStore(state => state.openNewModelTab)
  const setOpenNewModelTab = useCommonStore(state => state.setOpenNewModelTab)
  const selectedModelId = useCommonStore(state => state.selectedModelId)
  const setSelectedModelId = useCommonStore(state => state.setSelectedModelId)
  const tabs = useCommonStore(state => state.tabs)
  const setTabs = useCommonStore(state => state.setTabs)
  const activeTab = useCommonStore(state => state.activeTab)
  const setActiveTab = useCommonStore(state => state.setActiveTab)
  const setSelectedDataSource = useCommonStore(state => state.setSelectedDataSource)
  const setSelectedTable = useCommonStore(state => state.setSelectedTable)
  const triggerUserManagerRefresh = useCommonStore(state => state.triggerUserManagerRefresh)

  const [tableData, setTableData] = useState<TableInfo[]>([])
  const [loading, setLoading] = useState(false)

  const { handleContextMenu, ContextMenu } = useTabContextMenu({
    tabs,
    activeTab,
    setTabs,
    setActiveTab,
  })

  const sqlEditorRefs = useRef<Record<string, any>>({})
  const tabCallbacksRef = useRef<Record<string, { onModified: (isModified: boolean) => void; onSave: () => void }>>({})

  const modelEditorRefs = useRef<Record<string, ModelEditorHandle | null>>({})

  useEffect(() => {
    if (openNewQueryTab) {
      handleNewQueryTab()
      setOpenNewQueryTab(false)
    }
  }, [openNewQueryTab, setOpenNewQueryTab])

  // 打开模型 Tab（编辑器内"打开模型"请求）
  const handleNewModelTab = useCallback(() => {
    const modelId = selectedModelId
    setSelectedModelId(null)
    const newTabKey = `model-${Date.now()}`
    if (modelId) {
      const existing = tabs.find(t => t.type === 'model' && t.props?.modelId === modelId)
      if (existing) {
        setActiveTab(existing.key)
        return
      }
      const model = modelService.getById(modelId)
      if (model) {
        const newTab: TabItem = {
          key: newTabKey,
          label: <span><ApartmentOutlined /> {model.name}</span> as any,
          closable: true,
          isModified: false,
          type: 'model',
          props: { modelId },
        }
        setTabs(prevTabs => [...prevTabs, newTab])
        setActiveTab(newTabKey)
        return
      }
    }
    const modelCount = tabs.filter(t => t.type === 'model').length
    const newTab: TabItem = {
      key: newTabKey,
      label: <span><ApartmentOutlined /> {modelCount === 0 ? '未命名模型' : `未命名模型 ${modelCount + 1}`}</span> as any,
      closable: true,
      isModified: false,
      type: 'model',
    }
    setTabs(prevTabs => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }, [selectedModelId, tabs, setTabs, setActiveTab, setSelectedModelId])

  useEffect(() => {
    if (openNewModelTab) {
      handleNewModelTab()
      setOpenNewModelTab(false)
    }
  }, [openNewModelTab, setOpenNewModelTab, handleNewModelTab])

  useEffect(() => {
    if (openNewTableTab) {
      if (isEditTableMode && editTableInfo) {
        handleNewTableTab(editTableInfo.dataSource, editTableInfo.database, editTableInfo.tableName)
        setIsEditTableMode(false)
        setEditTableInfo(null)
      } else if (newTableInfo) {
        handleNewTableTab(newTableInfo.dataSource, newTableInfo.database)
        setNewTableInfo(null)
      }
      setOpenNewTableTab(false)
    }
  }, [openNewTableTab, newTableInfo, isEditTableMode, editTableInfo, setOpenNewTableTab, setNewTableInfo, setIsEditTableMode, setEditTableInfo])

  useEffect(() => {
    setTabs(prevTabs => {
      const objectsTab = prevTabs.find(t => t.key === 'objects')
      if (!objectsTab) return prevTabs
      let newLabel: any = '对象'
      if (selectedDataSource && selectedDatabase) {
        newLabel = selectedDatabase
      } else if (selectedDataSource) {
        const connection = connections.find((conn: any) => conn.id === selectedDataSource)
        newLabel = connection?.name || newLabel
      }
      if (objectsTab.label === newLabel) return prevTabs
      return prevTabs.map(tab => {
        if (tab.key === 'objects') {
          newLabel = selectedDatabase ? <span><DatabaseOutlined /> {newLabel}</span> : <span><LinkOutlined /> {newLabel}</span>
          return { ...tab, label: newLabel }
        }
        return tab
      })
    })
  }, [selectedDataSource, selectedDatabase, connections])

  // 表列表加载：默认命中 5 分钟缓存；force=true 跳过缓存（手动刷新 / 建改表保存后）
  const refreshTables = useCallback(async (force = false) => {
    if (!(selectedDataSource && selectedDatabase)) {
      setTableData([])
      return
    }
    setLoading(true)
    try {
      // 只持有 dataSourceId：连接配置（本地/云端）与建池交给 ensureDataSource
      await dbService.ensureDataSource(selectedDataSource)
      const tables = await dbService.getAllTables(selectedDataSource, selectedDatabase, connections, force)
      const tableInfoList: TableInfo[] = tables.map((table: any) => ({
        key: table.name,
        name: table.name,
        autoIncrement: table.autoIncrement,
        modifyDate: table.modifyDate,
        dataLength: formatStorageSize(table.dataLength),
        engine: table.engine,
        rows: table.rows,
        comment: table.comment,
      }))
      setTableData(tableInfoList)
    } catch (error) {
      console.error('获取表列表失败:', error)
      messageService.error(`获取表列表失败: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setLoading(false)
    }
  }, [selectedDataSource, selectedDatabase, connections])

  useEffect(() => {
    refreshTables()
  }, [refreshTables])

  const [databaseData, setDatabaseData] = useState<any[]>([])
  const [loadingDatabases, setLoadingDatabases] = useState(false)
  const [selectedDatabases, setSelectedDatabases] = useState<string[]>([])
  const [selectedTables, setSelectedTables] = useState<string[]>([])

  // ---- 页内搜索（仅当前页/当前列表展示的数据） ----
  const objectsContentRef = useRef<HTMLDivElement>(null)
  const dbSearch = usePageSearch(databaseData, DB_SEARCH_FIELDS, {
    resetKey: `${selectedDataSource}|${selectedDatabase}`,
  })
  const tableSearch = usePageSearch(tableData, TABLE_SEARCH_FIELDS, {
    resetKey: `${selectedDataSource}|${selectedDatabase}`,
  })
  const {
    open: dbSearchOpen,
    openSearch: openDbSearch,
    closeSearch: closeDbSearch,
  } = dbSearch
  const {
    open: tableSearchOpen,
    openSearch: openTableSearch,
    closeSearch: closeTableSearch,
  } = tableSearch

  const dbSearchMatchKeys = useMemo(
    () => new Set(dbSearch.matches.map(m => `${m.row}:${m.field}`)),
    [dbSearch.matches],
  )
  const tableSearchMatchKeys = useMemo(
    () => new Set(tableSearch.matches.map(m => `${m.row}:${m.field}`)),
    [tableSearch.matches],
  )
  const dbSearchActiveKey = dbSearch.activeMatch
    ? `${dbSearch.activeMatch.row}:${dbSearch.activeMatch.field}`
    : null
  const tableSearchActiveKey = tableSearch.activeMatch
    ? `${tableSearch.activeMatch.row}:${tableSearch.activeMatch.field}`
    : null

  /** 为列表列注入搜索命中高亮 class（浅蓝 = 命中，深蓝 = 当前结果） */
  const makeSearchOnCell = (
    matchKeys: Set<string>,
    activeKey: string | null,
  ) => (field: string) => (_record: any, index?: number) => {
    const key = `${index}:${field}`
    if (key === activeKey) return { className: 'page-search-hit page-search-hit-active' }
    if (matchKeys.has(key)) return { className: 'page-search-hit' }
    return {}
  }

  const dbSearchOnCell = makeSearchOnCell(dbSearchMatchKeys, dbSearchActiveKey)
  const tableSearchOnCell = makeSearchOnCell(tableSearchMatchKeys, tableSearchActiveKey)

  // Ctrl+F：仅当前激活的是对象 Tab 时响应；按当前展示的是库列表还是表列表打开对应搜索框
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f') return
      const state = useCommonStore.getState()
      const active = state.tabs.find((t) => t.key === state.activeTab)
      if (active?.type !== 'objects') return
      if (state.selectedDataSource && state.selectedDatabase) {
        e.preventDefault()
        openTableSearch()
      } else if (state.selectedDataSource) {
        e.preventDefault()
        openDbSearch()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [openDbSearch, openTableSearch])

  // Esc 关闭搜索（焦点不在输入框内时也能关闭）
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const state = useCommonStore.getState()
      const active = state.tabs.find((t) => t.key === state.activeTab)
      if (active?.type !== 'objects') return
      if (dbSearchOpen) {
        e.preventDefault()
        closeDbSearch()
      } else if (tableSearchOpen) {
        e.preventDefault()
        closeTableSearch()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [dbSearchOpen, closeDbSearch, tableSearchOpen, closeTableSearch])

  // 搜索结果切换后滚动到当前命中单元格
  useEffect(() => {
    if (!dbSearch.open || !dbSearch.activeMatch) return
    const raf = requestAnimationFrame(() => {
      objectsContentRef.current
        ?.querySelector<HTMLElement>('.page-search-hit-active')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(raf)
  }, [dbSearch.open, dbSearch.activeMatch, dbSearch.searchToken])

  useEffect(() => {
    if (!tableSearch.open || !tableSearch.activeMatch) return
    const raf = requestAnimationFrame(() => {
      objectsContentRef.current
        ?.querySelector<HTMLElement>('.page-search-hit-active')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(raf)
  }, [tableSearch.open, tableSearch.activeMatch, tableSearch.searchToken])

  // 库列表加载：getAllDatabasesInfo 本身无缓存（每次一次 IPC），新建/删除库后 hook 内已调刷新；
  // 此处 useCallback 化 + 工具栏刷新按钮，覆盖外部建库/删库后列表滞后的场景
  const refreshDatabases = useCallback(async () => {
    if (selectedDataSource && !selectedDatabase) {
      setLoadingDatabases(true)
      try {
        // 只持有 dataSourceId：连接配置（本地/云端）与建池交给 ensureDataSource
        await dbService.ensureDataSource(selectedDataSource)
        // 批量接口：一次 IPC + 一条 SQL 查出全部库信息（替代原来 N 次 getDatabaseInfo 单库查询）
        const databases = await dbService.getAllDatabasesInfo(selectedDataSource, connections)
        const databaseInfoList = databases.map((dbInfo) => ({
          key: dbInfo.name,
          name: dbInfo.name,
          charset: dbInfo.charset,
          collation: dbInfo.collation,
          size: formatStorageSize(dbInfo.size || '0 KB')
        }))
        setDatabaseData(databaseInfoList)
      } catch (error) {
        console.error('获取数据库列表失败:', error)
        messageService.error(`获取数据库列表失败: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        setLoadingDatabases(false)
      }
    } else {
      setDatabaseData([])
    }
  }, [selectedDataSource, selectedDatabase, connections])

  const {
    setCreateDatabaseModalVisible,
    handleDropDatabase,
    renderCreateDatabaseModal
  } = useDataSourceOperation({
    selectedDataSource,
    selectedDatabases,
    setSelectedDatabases,
    refreshDatabases,
    connections
  })

  const handleDropTable = useCallback(async () => {
    if (selectedTables.length === 0) return

    modalService.confirm({
      title: '确认删除',
      content: (
        <div>
          <p>确定要删除以下 {selectedTables.length} 个表吗？</p>
          <p style={{ color: '#666', fontSize: '12px', marginBottom: '4px' }}>数据源: {connections.find((conn: any) => conn.id === selectedDataSource)?.name || selectedDataSource}</p>
          <p style={{ color: '#666', fontSize: '12px', marginBottom: '8px' }}>数据库: {selectedDatabase}</p>
          <div>
            {selectedTables.map((tableName, index) => (
              <span key={tableName}>{tableName}{index < selectedTables.length - 1 ? '、' : ''}</span>
            ))}
          </div>
          <p style={{ color: 'red', marginTop: '8px' }}>注意：删除表操作不可恢复！</p>
        </div>
      ),
      okText: '删除',
      cancelText: '取消',
      okType: 'danger',
      onOk: async () => {
        try {
          for (const tableName of selectedTables) {
            await dbService.dropTable(selectedDataSource!, selectedDatabase!, tableName)
          }
          messageService.success(`成功删除 ${selectedTables.length} 个表`)
          const tables = await dbService.getAllTables(selectedDataSource!, selectedDatabase!, connections)
          const tableInfoList: TableInfo[] = tables.map((table: any) => ({
            key: table.name,
            name: table.name,
            autoIncrement: table.autoIncrement,
            modifyDate: table.modifyDate,
            dataLength: formatStorageSize(table.dataLength),
            engine: table.engine,
            rows: table.rows,
            comment: table.comment,
          }))
          setTableData(tableInfoList)
          setSelectedTables([])
        } catch (error) {
          console.error('删除表失败:', error)
          messageService.error(`删除表失败: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    })
  }, [selectedTables, selectedDataSource, selectedDatabase, connections])

  useEffect(() => {
    refreshDatabases()
  }, [refreshDatabases])

  useEffect(() => {
    setSelectedDatabases([])
    setSelectedTables([])
  }, [selectedDataSource, selectedDatabase])

  const handleOpenTableDataTab = useCallback((tableName: string) => {
    const ds = selectedDataSource
    const db = selectedDatabase
    if (!ds || !db) return

    const existingTab = tabs.find(tab =>
      tab.type === 'table-data' &&
      tab.tableInfo?.dataSourceId === ds &&
      tab.tableInfo?.databaseName === db &&
      tab.tableInfo?.tableName === tableName
    )
    if (existingTab) {
      setActiveTab(existingTab.key)
      return
    }

    const newTabKey = `table-data-${Date.now()}`
    const newTab: TabItem = {
      key: newTabKey,
      label: tableName,
      closable: true,
      isModified: false,
      type: 'table-data',
      tableInfo: { dataSourceId: ds, databaseName: db, tableName },
      props: { dataSourceId: ds, databaseName: db, tableName, readOnly: false },
    }
    setTabs(prevTabs => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }, [selectedDataSource, selectedDatabase, tabs, setTabs, setActiveTab])

  // 库列表点击库名 → 进入该库详情（表列表），与左侧树点击库节点行为一致
  const handleOpenDatabase = useCallback((databaseName: string) => {
    if (!selectedDataSource) return
    setSelectedTable(null)
    setSelectedDataSource(selectedDataSource, databaseName)
    setActiveTab('objects')
  }, [selectedDataSource, setSelectedDataSource, setSelectedTable, setActiveTab])

  const renderObjectsTab = () => (
    <>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2 ml-2">
          {selectedDataSource && selectedDatabase ? (
            <>
              <Button icon={<PlusOutlined />} onClick={() => handleNewTableTab()}>新建表</Button>
              <Button icon={<EditOutlined />} onClick={() => handleNewTableTab(selectedDataSource!, selectedDatabase!, selectedTables[0])} disabled={selectedTables.length !== 1}>修改表</Button>
              <Button danger onClick={handleDropTable} disabled={selectedTables.length === 0}>删除表</Button>
            </>
          ) : selectedDataSource ? (
            <>
              <Button icon={<PlusOutlined />} onClick={() => setCreateDatabaseModalVisible(true)}>新建数据库</Button>
              <Button danger onClick={() => handleDropDatabase()} disabled={selectedDatabases.length === 0}>删除数据库</Button>
            </>
          ) : null}
        </div>
        <div className="flex items-center gap-2 mr-2">
          {selectedDataSource && selectedDatabase ? (
            <>
              <PageSearchControl search={tableSearch} placeholder="搜索当前页表" />
              <Button icon={<ReloadOutlined />} onClick={() => refreshTables(true)} loading={loading}>刷新</Button>
            </>
          ) : selectedDataSource ? (
            <>
              <PageSearchControl search={dbSearch} placeholder="搜索当前页数据库" />
              <Button icon={<ReloadOutlined />} onClick={() => refreshDatabases()} loading={loadingDatabases}>刷新</Button>
            </>
          ) : null}
        </div>
      </div>
      <div ref={objectsContentRef}>
        {selectedDataSource && !selectedDatabase ? (
          loadingDatabases ? (
            <div style={{ padding: '20px', textAlign: 'center' }}>
              <Spin description="加载数据库信息..." />
            </div>
          ) : (
            <Table
              dataSource={databaseData}
              columns={[
                {
                  title: '数据库名', dataIndex: 'name', key: 'name',
                  onCell: dbSearchOnCell('name'),
                  render: (name: string) => (
                    <span onClick={() => handleOpenDatabase(name)} style={{ cursor: 'pointer' }}>{name}</span>
                  ),
                },
                { title: '字符集', dataIndex: 'charset', key: 'charset', onCell: dbSearchOnCell('charset') },
                { title: '排序规则', dataIndex: 'collation', key: 'collation', onCell: dbSearchOnCell('collation') },
                { title: '数据库大小', dataIndex: 'size', key: 'size', onCell: dbSearchOnCell('size') },
              ]}
              pagination={false}
              rowSelection={{
                type: 'checkbox',
                selectedRowKeys: selectedDatabases,
                onChange: (selectedRowKeys: any[]) => {
                  setSelectedDatabases(selectedRowKeys)
                }
              }}
              scroll={{ x: 'max-content', y: 'calc(100vh - 205px)' }}
            />
          )
        ) : selectedDataSource && selectedDatabase ? (
          loading ? (
            <div style={{ padding: '20px', textAlign: 'center' }}>
              <Spin description="加载表信息..." />
            </div>
          ) : (
            <Table
              dataSource={tableData}
              columns={[
                {
                  title: '名称', dataIndex: 'name', key: 'name',
                  onCell: tableSearchOnCell('name'),
                  render: (name: string) => (
                    <span onClick={() => handleOpenTableDataTab(name)} style={{ cursor: 'pointer' }}>{name}</span>
                  ),
                },
                { title: '自动递增', dataIndex: 'autoIncrement', key: 'autoIncrement', onCell: tableSearchOnCell('autoIncrement') },
                { title: '修改日期', dataIndex: 'modifyDate', key: 'modifyDate', onCell: tableSearchOnCell('modifyDate') },
                { title: '数据长度', dataIndex: 'dataLength', key: 'dataLength', onCell: tableSearchOnCell('dataLength') },
                { title: '引擎', dataIndex: 'engine', key: 'engine', onCell: tableSearchOnCell('engine') },
                { title: '行', dataIndex: 'rows', key: 'rows', onCell: tableSearchOnCell('rows') },
                { title: '注释', dataIndex: 'comment', key: 'comment', width: 500, ellipsis: true, onCell: tableSearchOnCell('comment') },
              ]}
              pagination={false}
              rowSelection={{
                type: 'checkbox',
                selectedRowKeys: selectedTables,
                onChange: (selectedRowKeys: any[]) => {
                  setSelectedTables(selectedRowKeys)
                }
              }}
              scroll={{ x: 'max-content', y: 'calc(100vh - 205px)' }}
            />
          )
        ) : (
          <div style={{ padding: '20px', textAlign: 'center', color: '#999' }}>
            请选择一个数据源
          </div>
        )}
      </div>
    </>
  )

  const handleTabModified = useCallback((key: string, isModified: boolean) => {
    setTabs(prevTabs => {
      const target = prevTabs.find(t => t.key === key)
      if (target && target.isModified === isModified) return prevTabs
      return prevTabs.map(tab => {
        if (tab.key === key) {
          return { ...tab, isModified }
        }
        return tab
      })
    })
  }, [])

  const getStableOnModified = useCallback((tabKey: string) => {
    if (!tabCallbacksRef.current[tabKey]) {
      tabCallbacksRef.current[tabKey] = {
        onModified: (isModified: boolean) => handleTabModified(tabKey, isModified),
        onSave: () => {},
      }
    }
    tabCallbacksRef.current[tabKey].onModified = (isModified: boolean) => handleTabModified(tabKey, isModified)
    return tabCallbacksRef.current[tabKey].onModified
  }, [handleTabModified])

  const getStableOnSave = useCallback((tabKey: string, originalTableName: string, dataSource?: string, database?: string) => {
    if (!tabCallbacksRef.current[tabKey]) {
      tabCallbacksRef.current[tabKey] = {
        onModified: () => {},
        onSave: () => {},
      }
    }
    tabCallbacksRef.current[tabKey].onSave = () => {
      setTabs(prevTabs => prevTabs.map(t => {
        if (t.key === tabKey) {
          return { ...t, label: originalTableName, isModified: false }
        }
        return t
      }))
      // 建表/改表保存成功后，若保存的库正是当前对象 Tab 展示的库，强制刷新表列表
      // （读最新值防闭包过期；TableEditor 内已清缓存，此处 force 确保切回对象 Tab 即见新表）
      const { selectedDataSource: curDs, selectedDatabase: curDb } = useCommonStore.getState()
      if (dataSource && database && curDs === dataSource && curDb === database) {
        refreshTables(true)
      }
    }
    return tabCallbacksRef.current[tabKey].onSave
  }, [setTabs, refreshTables])

  const handleNewQueryTab = useCallback(() => {
    const newTabKey = `query-${Date.now()}`

    if (selectedQuery) {
      const existingTab = tabs.find(tab => tab.queryId === selectedQuery.id)
      if (existingTab) {
        setActiveTab(existingTab.key)
        setSelectedQuery(null)
        return
      }

      const dataSource = connections.find((conn: any) => conn.name === selectedQuery.dataSource)
      const dataSourceId = dataSource?.id || selectedQuery.dataSource

      const newTab: TabItem = {
        key: newTabKey,
        label: selectedQuery.name,
        closable: true,
        isModified: false,
        queryId: selectedQuery.id,
        type: 'query',
        props: {
          initialSql: selectedQuery.sql,
          initialDataSource: dataSourceId,
          initialDatabase: selectedQuery.database,
          initialQueryId: selectedQuery.id,
          initialIsSavedQuery: true,
          initialQueryScope: selectedQuery.scope,
        },
      }
      setSelectedQuery(null)

      setTabs(prevTabs => [...prevTabs, newTab])
      setActiveTab(newTabKey)
    } else {
      const newTab: TabItem = {
        key: newTabKey,
        label: `查询 ${tabs.filter(tab => tab.key.startsWith('query-')).length + 1}`,
        closable: true,
        isModified: false,
        type: 'query',
      }

      setTabs(prevTabs => [...prevTabs, newTab])
      setActiveTab(newTabKey)
    }
  }, [selectedQuery, tabs, connections, setTabs, setActiveTab, setSelectedQuery])

  const handleNewTableTab = useCallback((dataSource?: string, database?: string, tableName?: string) => {
    const newTabKey = `table-${Date.now()}`
    const ds = dataSource || selectedDataSource;
    const db = database || selectedDatabase;
    const isEdit = !!tableName;
    const editTableName = tableName || 'NewTable';

    if (!ds || !db) {
      messageService.warning('请先选择数据源和数据库');
      return;
    }

    const newTab: TabItem = {
      key: newTabKey,
      label: <span><EditOutlined /> {editTableName}</span> as any,
      closable: true,
      isModified: false,
      type: 'table',
      tableInfo: {
        dataSourceId: ds,
        databaseName: db,
        tableName: editTableName,
        isNewTable: !isEdit,
      },
      props: {
        dataSource: ds,
        database: db,
        isEditMode: isEdit,
        originalTableName: editTableName,
      },
    }

    setTabs(prevTabs => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }, [selectedDataSource, selectedDatabase, setTabs, setActiveTab])

  const handleCloseTab = useCallback((key: string) => {
    const tabToClose = tabs.find(tab => tab.key === key)
    if (tabToClose && tabToClose.isModified) {
      if (tabToClose.type === 'model') {
        // 三按钮：取消 / 不保存 / 保存（保存需等模型编辑器完成，含命名弹窗）
        let instance: { destroy: () => void } | null = null
        const removeTab = () => {
          setTabs(prevTabs => {
            const updatedTabs = prevTabs.filter(tab => tab.key !== key)
            if (activeTab === key && updatedTabs.length > 0) {
              setActiveTab(updatedTabs[updatedTabs.length - 1].key)
            }
            return updatedTabs
          })
          delete modelEditorRefs.current[key]
        }
        instance = modalService.confirm({
          title: '确认关闭',
          content: '当前模型有未保存的修改，是否保存？',
          okText: '保存',
          cancelText: '取消',
          okType: 'primary',
          closable: true,
          footer: (_origin: React.ReactNode, { OkBtn, CancelBtn }: { OkBtn: React.FC; CancelBtn: React.FC }) => (
            <>
              <CancelBtn />
              <Button
                danger
                onClick={() => {
                  instance?.destroy()
                  removeTab()
                }}
              >
                不保存
              </Button>
              <OkBtn />
            </>
          ),
          onOk: async () => {
            const ok = await modelEditorRefs.current[key]?.save()
            if (ok) removeTab()
            // 保存被取消/失败：弹窗自动关闭，Tab 保留
          },
        })
      } else if (tabToClose.type === 'query') {
        // 用 let 保存 instance，让 footer 内"不保存"按钮能 destroy 自己
        let instance: { destroy: () => void } | null = null
        const removeTab = () => {
          setTabs(prevTabs => {
            const updatedTabs = prevTabs.filter(tab => tab.key !== key)
            if (activeTab === key && updatedTabs.length > 0) {
              setActiveTab(updatedTabs[updatedTabs.length - 1].key)
            }
            return updatedTabs
          })
        }
        instance = modalService.confirm({
          title: '确认关闭',
          content: '当前查询有未保存的修改，是否保存？',
          okText: '保存',
          cancelText: '取消',
          okType: 'primary',
          closable: true,
          // 三按钮 footer：取消 / 不保存 / 保存。
          // antd v6 的 Modal.confirm 在 HookModal 下，onCancel 收到的第一个参数是 noop，
          // 无法在 onCancel 内区分"按钮"和"X/ESC/mask"，因此把"不保存"做成独立按钮。
          footer: (_origin: React.ReactNode, { OkBtn, CancelBtn }: { OkBtn: React.FC; CancelBtn: React.FC }) => (
            <>
              <CancelBtn />
              <Button
                danger
                onClick={() => {
                  instance?.destroy()
                  removeTab()
                }}
              >
                不保存
              </Button>
              <OkBtn />
            </>
          ),
          onOk: () => {
            if (sqlEditorRefs.current[key]) {
              sqlEditorRefs.current[key].saveQuery()
            }
            removeTab()
          },
          // 取消按钮 / X / ESC / mask：只关弹窗、不删 tab，无需任何处理
        })
      } else {
        modalService.confirm({
          title: '确认关闭',
          content: '当前有未保存的修改，确定关闭吗？',
          okText: '关闭',
          cancelText: '取消',
          okType: 'danger',
          onOk: () => {
            setTabs(prevTabs => {
              const updatedTabs = prevTabs.filter(tab => tab.key !== key)
              if (activeTab === key && updatedTabs.length > 0) {
                setActiveTab(updatedTabs[updatedTabs.length - 1].key)
              }
              return updatedTabs
            })
          },
        })
      }
    } else {
      setTabs(prevTabs => {
        const updatedTabs = prevTabs.filter(tab => tab.key !== key)
        if (activeTab === key && updatedTabs.length > 0) {
          setActiveTab(updatedTabs[updatedTabs.length - 1].key)
        }
        return updatedTabs
      })
    }
  }, [tabs, activeTab, setTabs, setActiveTab])

  const renderTabContent = useCallback((tab: TabItem) => {
    switch (tab.type) {
      case 'objects':
        return renderObjectsTab()
      case 'query':
        return (
          <SqlEditor
            key={tab.key}
            ref={(ref) => sqlEditorRefs.current[tab.key] = ref}
            onModified={getStableOnModified(tab.key)}
            {...tab.props}
          />
        )
      case 'table-data':
        return (
          <TableDataViewer
            key={tab.key}
            dataSourceId={tab.props?.dataSourceId}
            databaseName={tab.props?.databaseName}
            tableName={tab.props?.tableName}
            readOnly={tab.props?.readOnly}
          />
        )
      case 'table':
        return (
          <TableEditor
            key={tab.key}
            dataSource={tab.props?.dataSource}
            database={tab.props?.database}
            isEditMode={tab.props?.isEditMode}
            originalTableName={tab.props?.originalTableName}
            onModified={getStableOnModified(tab.key)}
            onSave={getStableOnSave(tab.key, tab.props?.originalTableName || '', tab.props?.dataSource, tab.props?.database)}
          />
        )
      case 'model':
        return (
          <ModelEditor
            key={tab.key}
            ref={(ref) => { modelEditorRefs.current[tab.key] = ref }}
            tabKey={tab.key}
            modelId={tab.props?.modelId}
            onModified={getStableOnModified(tab.key)}
            onRename={(name: string) => {
              setTabs(prevTabs => prevTabs.map(t => (
                t.key === tab.key ? { ...t, label: <span><ApartmentOutlined /> {name}</span> as any } : t
              )))
            }}
          />
        )
      case 'user-manager':
        return (
          <UserManager
            key={tab.key}
            dataSourceId={tab.props?.dataSourceId}
          />
        )
      case 'user-edit':
        return (
          <UserEditTab
            key={tab.key}
            dataSourceId={tab.props?.dataSourceId}
            editUser={tab.props?.editUser}
            onModified={getStableOnModified(tab.key)}
            onSave={() => {
              const currentActiveTab = useCommonStore.getState().activeTab
              setTabs(prevTabs => {
                const updatedTabs = prevTabs.filter(t => t.key !== tab.key)
                if (currentActiveTab === tab.key && updatedTabs.length > 0) {
                  setActiveTab(updatedTabs[updatedTabs.length - 1].key)
                }
                return updatedTabs
              })
              triggerUserManagerRefresh()
            }}
          />
        )
      case 'view-manager':
        return (
          <ViewManager
            key={tab.key}
            dataSourceId={tab.props?.dataSourceId}
            databaseName={tab.props?.databaseName}
          />
        )
      case 'backup-manager':
        return (
          <BackupManager
            key={tab.key}
            dataSourceId={tab.props?.dataSourceId}
            databaseName={tab.props?.databaseName}
          />
        )
      case 'command-line':
        return (
          <CommandLine
            key={tab.key}
            dataSourceId={tab.props?.dataSourceId}
            databaseName={tab.props?.databaseName}
          />
        )
      case 'function-manager':
        return (
          <FunctionManager
            key={tab.key}
            dataSourceId={tab.props?.dataSourceId}
            databaseName={tab.props?.databaseName}
          />
        )
      case 'trigger-manager':
        return (
          <TriggerManager
            key={tab.key}
            dataSourceId={tab.props?.dataSourceId}
            databaseName={tab.props?.databaseName}
          />
        )
      case 'event-manager':
        return (
          <EventManager
            key={tab.key}
            dataSourceId={tab.props?.dataSourceId}
            databaseName={tab.props?.databaseName}
          />
        )
      default:
        return null
    }
  }, [handleTabModified, setTabs, getStableOnModified, getStableOnSave, triggerUserManagerRefresh])

  const tabItems = useMemo(() => tabs.map(tab => ({
    key: tab.key,
    label: (
      <TabLabel
        tab={tab}
        onContextMenu={handleContextMenu}
        onClose={handleCloseTab}
        selectedDataSource={selectedDataSource}
        selectedDatabase={selectedDatabase}
        connections={connections}
      />
    ),
    children: tab.key === 'objects' ? renderObjectsTab() : renderTabContent(tab),
    closable: tab.closable,
  })), [tabs, handleContextMenu, handleCloseTab, selectedDataSource, selectedDatabase, connections, renderTabContent, renderObjectsTab, tableData, loading, databaseData, loadingDatabases, selectedDatabases, selectedTables, handleNewTableTab, handleDropTable, handleOpenDatabase, refreshTables, refreshDatabases, setCreateDatabaseModalVisible, handleDropDatabase])

  return (
    <>
      <Content style={{ backgroundColor: '#fff' }}>
        <Tabs
          className="main-tabs"
          style={{height: '100%'}}
          activeKey={activeTab}
          onChange={setActiveTab}
          items={tabItems}
        />

      </Content>

      {renderCreateDatabaseModal()}

      <ContextMenu />
    </>
  )
}

export default MainContent
