import { DbConnection } from '@/services/dbConnectionService'
import dbService from '@/services/MysqlService'
import { create } from 'zustand'

const CONNECTION_CHANGE_CHANNEL = 'mysql:connection-change'
const CONNECTION_LOST_CHANNEL = 'mysql:connection-lost'

let connectionListenersInstalled = false

/**
 * 注册连接状态监听（驱动左侧树数据源图标的绿/红状态）。
 *
 * 必须在 `installIpcBridge()` 之后调用：本模块会在 `main.tsx` 的 import 阶段被求值
 * （App → LeftMenu → store/common），早于 `main.tsx` 模块体里的桥注入，所以不能在这里
 * 顶层自动注册——那时 `window.ipcRenderer` 还不存在，监听会被静默丢弃。
 * 幂等，重复调用无副作用。
 */
export const initConnectionStatusListeners = () => {
  if (connectionListenersInstalled || !window.ipcRenderer) return
  connectionListenersInstalled = true

  window.ipcRenderer.on(CONNECTION_CHANGE_CHANNEL, (_event: unknown, ids: string[]) => {
    useCommonStore.setState(state => {
      const newDisconnected = new Set(state.disconnectedIds)
      ids.forEach(id => newDisconnected.delete(id))
      return { connectedIds: new Set(ids), disconnectedIds: newDisconnected }
    })
  })
  window.ipcRenderer.on(CONNECTION_LOST_CHANNEL, (_event: unknown, dataSourceId: string) => {
    useCommonStore.setState(state => {
      const newConnected = new Set(state.connectedIds)
      newConnected.delete(dataSourceId)
      return { connectedIds: newConnected, disconnectedIds: new Set([...state.disconnectedIds, dataSourceId]) }
    })
  })
}


interface TableSelection {
  dataSourceId: string;
  databaseName: string;
  tableName: string;
}

export type TabType = 'objects' | 'query' | 'table-data' | 'table' | 'user-manager' | 'user-edit' | 'view-manager' | 'backup-manager' | 'command-line' | 'function-manager' | 'trigger-manager' | 'event-manager' | 'model'

export interface TabItem {
  key: string;
  label: string;
  closable: boolean;
  isModified?: boolean;
  queryId?: string;
  tableInfo?: {
    dataSourceId: string;
    databaseName: string;
    tableName: string;
    isNewTable?: boolean;
  };
  type: TabType;
  props?: Record<string, any>;
}

type Store = {
  count: number
  inc: () => void
  connections: DbConnection[]
  setConnections: (connections: DbConnection[]) => void
  /** 云端数据源连接（登录后从后端拉取，与本地 connections 独立） */
  cloudConnections: DbConnection[]
  setCloudConnections: (connections: DbConnection[]) => void
  selectedDataSource: string | null
  selectedDatabase: string | null
  setSelectedDataSource: (dataSourceId: string, databaseName?: string) => void
  selectedTable: TableSelection | null
  setSelectedTable: (selection: TableSelection | null) => void
  openNewQueryTab: boolean
  setOpenNewQueryTab: (open: boolean) => void
  openNewTableTab: boolean
  setOpenNewTableTab: (open: boolean) => void
  newTableInfo: { dataSource: string; database: string } | null
  setNewTableInfo: (info: { dataSource: string; database: string } | null) => void
  isEditTableMode: boolean
  setIsEditTableMode: (isEdit: boolean) => void
  editTableInfo: { dataSource: string; database: string; tableName: string } | null
  setEditTableInfo: (info: { dataSource: string; database: string; tableName: string } | null) => void
  selectedQuery: any | null
  setSelectedQuery: (query: any | null) => void
  /** 模型 Tab 打开请求（模型列表/编辑器触发新开模型 Tab） */
  openNewModelTab: boolean
  setOpenNewModelTab: (open: boolean) => void
  selectedModelId: string | null
  setSelectedModelId: (id: string | null) => void
  tabs: TabItem[]
  setTabs: (tabs: TabItem[] | ((prevTabs: TabItem[]) => TabItem[])) => void
  activeTab: string
  setActiveTab: (activeTab: string) => void,
  connectedIds: Set<string>,
  setConnectedIds: (ids: Set<string>) => void,
  disconnectedIds: Set<string>,
  clearDisconnectedId: (id: string) => void,
  refreshConnectedIds: () => Promise<void>,
  userManagerRefreshTrigger: number,
  triggerUserManagerRefresh: () => void,
}

const useCommonStore = create<Store>()((set) => ({
  count: 1,
  inc: () => set((state) => ({ count: state.count + 1 })),
  connections: [] as DbConnection[],
  setConnections: (connections: DbConnection[]) => set(() => ({ connections })),
  cloudConnections: [] as DbConnection[],
  setCloudConnections: (cloudConnections: DbConnection[]) => set(() => ({ cloudConnections })),
  selectedDataSource: null,
  selectedDatabase: null,
  setSelectedDataSource: (dataSourceId: string, databaseName?: string) => set({
    selectedDataSource: dataSourceId,
    selectedDatabase: databaseName || null
  }),
  selectedTable: null,
  setSelectedTable: (selection: TableSelection | null) => set({ selectedTable: selection }),
  openNewQueryTab: false,
  setOpenNewQueryTab: (open: boolean) => set({ openNewQueryTab: open }),
  openNewTableTab: false,
  setOpenNewTableTab: (open: boolean) => set({ openNewTableTab: open }),
  newTableInfo: null,
  setNewTableInfo: (info: { dataSource: string; database: string } | null) => set({ newTableInfo: info }),
  isEditTableMode: false,
  setIsEditTableMode: (isEdit: boolean) => set({ isEditTableMode: isEdit }),
  editTableInfo: null,
  setEditTableInfo: (info: { dataSource: string; database: string; tableName: string } | null) => set({ editTableInfo: info }),
  selectedQuery: null,
  setSelectedQuery: (query: any | null) => set({ selectedQuery: query }),
  openNewModelTab: false,
  setOpenNewModelTab: (openNewModelTab: boolean) => set({ openNewModelTab }),
  selectedModelId: null,
  setSelectedModelId: (selectedModelId: string | null) => set({ selectedModelId }),
  tabs: [
    {
      key: 'objects',
      label: '对象',
      closable: false,
      type: 'objects' as TabType,
    }
  ],
  setTabs: (tabs: TabItem[] | ((prevTabs: TabItem[]) => TabItem[])) => set((state) => ({ tabs: typeof tabs === 'function' ? tabs(state.tabs) : tabs })),
  activeTab: 'objects',
  setActiveTab: (activeTab: string) => set({ activeTab }),
  connectedIds: new Set<string>(),
  setConnectedIds: (ids: Set<string>) => set({ connectedIds: ids }),
  disconnectedIds: new Set<string>(),
  clearDisconnectedId: (id: string) => set(state => {
    const next = new Set(state.disconnectedIds)
    next.delete(id)
    return { disconnectedIds: next }
  }),
  refreshConnectedIds: async () => {
    try {
      const ids = await dbService.getDataSourceIds()
      set({ connectedIds: new Set(ids) })
    } catch {
      set({ connectedIds: new Set() })
    }
  },
  userManagerRefreshTrigger: 0,
  triggerUserManagerRefresh: () => set(state => ({ userManagerRefreshTrigger: state.userManagerRefreshTrigger + 1 })),
}))

export default useCommonStore