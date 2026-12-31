import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Tree, Spin, Modal, Input, Empty } from 'antd'
import {
  DatabaseOutlined,
  LinkOutlined,
  TableOutlined,
  EyeOutlined,
  CodeOutlined,
  ClusterOutlined,
  FunctionOutlined,
  ThunderboltOutlined,
  ClockCircleOutlined,
} from '@ant-design/icons'
import dbService, { TableMeta } from '@/services/MysqlService'
import useCommonStore, { TabItem } from '@/store/common'
import useTreeContextMenu, { ConnectionServiceLike } from '@/hooks/useTreeContextMenu'
import useDataSourceOperation from '@/hooks/useDataSourceOpration'
import ConnectionModal from './ConnectionModal'
import type { DbConnection } from '@/services/dbConnectionService'

interface DatabaseWithTables {
  name: string
  tables: TableMeta[]
  views: string[]
  routines: Array<{ name: string; type: 'PROCEDURE' | 'FUNCTION' }>
  triggers: string[]
  events: string[]
  loading: boolean
  expanded: boolean
}

interface ConnectionWithDatabases {
  id: string
  name: string
  databases: DatabaseWithTables[]
  loading: boolean
  expanded: boolean
}

interface ConnectionTreeProps {
  /** 该作用域下的连接列表（本地或云端） */
  connections: DbConnection[]
  /** 连接 CRUD 服务：本地 dbConnectionService 或云端 cloudConnectionService */
  connectionService: ConnectionServiceLike
  /** 当前作用域：用于重名提示文案 */
  scope: 'local' | 'cloud'
  /** 列表变更后回写 store 的 setter（setConnections / setCloudConnections） */
  setStoreConnections: (connections: DbConnection[]) => void
  /** 跨作用域复制连接的菜单项；不传则不显示。本地树传“复制到云端”，云端树传“复制到本地” */
  copyTo?: {
    label: string
    onCopy: (connection: DbConnection) => Promise<void>
  }
}

/**
 * 连接树组件（本地/云端共用）：
 * 加载库/表/视图/函数/触发器/事件、treeData、展开/点击、右键菜单、编辑/新建库 Modal。
 * 按 connectionService + setStoreConnections 注入对应作用域的 CRUD 与 store。
 */
const ConnectionTree: React.FC<ConnectionTreeProps> = ({
  connections: storeConnections,
  connectionService,
  scope,
  setStoreConnections,
  copyTo,
}) => {
  const selectedDataSource = useCommonStore(state => state.selectedDataSource)
  const setSelectedDataSource = useCommonStore(state => state.setSelectedDataSource)
  const setSelectedTable = useCommonStore(state => state.setSelectedTable)
  const setTabs = useCommonStore(state => state.setTabs)
  const setActiveTab = useCommonStore(state => state.setActiveTab)
  const setOpenNewTableTab = useCommonStore(state => state.setOpenNewTableTab)
  const setNewTableInfo = useCommonStore(state => state.setNewTableInfo)
  const setIsEditTableMode = useCommonStore(state => state.setIsEditTableMode)
  const setEditTableInfo = useCommonStore(state => state.setEditTableInfo)
  const tabs = useCommonStore(state => state.tabs)
  const connectedIds = useCommonStore(state => state.connectedIds)
  const disconnectedIds = useCommonStore(state => state.disconnectedIds)
  const refreshConnectedIds = useCommonStore(state => state.refreshConnectedIds)

  const [connections, setConnections] = useState<ConnectionWithDatabases[]>([])
  const [expandedKeys, setExpandedKeys] = useState<string[]>([])
  const [selectedDatabases, setSelectedDatabases] = useState<string[]>([])
  const connectionsRef = useRef(connections)
  const [currentSelectedNodeKey, setCurrentSelectedNodeKey] = useState<string | null>(null)

  useEffect(() => {
    connectionsRef.current = connections
  }, [connections])

  const loadDatabases = useCallback(async (dataSourceId: string) => {
    const currentConnections = connectionsRef.current
    try {
      const connectionIndex = currentConnections.findIndex(conn => conn.id === dataSourceId);
      if (connectionIndex === -1) return;

      setConnections(prev => {
        const updated = [...prev];
        updated[connectionIndex] = {
          ...updated[connectionIndex],
          loading: true
        };
        return updated;
      });

      const connectionInfo = storeConnections.find(conn => conn.id === dataSourceId);
      if (connectionInfo) {
        await dbService.initDataSource(dataSourceId, connectionInfo);
        const databaseNames = await dbService.getAllDatabases(dataSourceId, storeConnections);

        const existingConnection = currentConnections.find(conn => conn.id === dataSourceId);
        const existingDatabasesMap = new Map(existingConnection?.databases.map(db => [db.name, db]) || []);

        const databasesWithTables = databaseNames.map(dbName => {
          const existingDb = existingDatabasesMap.get(dbName);
          return {
            name: dbName,
            tables: existingDb?.tables || [],
            views: existingDb?.views || [],
            routines: existingDb?.routines || [],
            triggers: existingDb?.triggers || [],
            events: existingDb?.events || [],
            loading: false,
            expanded: false,
          };
        });

        setConnections(prev => {
          const updated = [...prev];
          updated[connectionIndex] = {
            ...updated[connectionIndex],
            loading: false,
            databases: databasesWithTables,
            expanded: true,
          };
          return updated;
        });
      } else {
        setConnections(prev => {
          const updated = [...prev];
          updated[connectionIndex] = {
            ...updated[connectionIndex],
            loading: false
          };
          return updated;
        });
      }
    } catch (error) {
      console.error(`获取数据源 ${dataSourceId} 的数据库列表失败:`, error);
      setConnections(prev => {
        const updated = [...prev];
        const connectionIndex = updated.findIndex(conn => conn.id === dataSourceId);
        if (connectionIndex !== -1) {
          updated[connectionIndex] = {
            ...updated[connectionIndex],
            loading: false
          };
        }
        return updated;
      });
    }
  }, [storeConnections])

  const loadTables = useCallback(async (dataSourceId: string, databaseName: string, force: boolean = false) => {
    const currentConnections = connectionsRef.current
    try {
      const connectionIndex = currentConnections.findIndex(conn => conn.id === dataSourceId);
      if (connectionIndex === -1) return;

      const databaseIndex = currentConnections[connectionIndex].databases.findIndex(db => db.name === databaseName);
      if (databaseIndex === -1) return;

      setConnections(prev => {
        const updated = [...prev];
        updated[connectionIndex].databases[databaseIndex] = {
          ...updated[connectionIndex].databases[databaseIndex],
          loading: true
        };
        return updated;
      });

      const tables = await dbService.getTablesBrief(dataSourceId, databaseName, storeConnections, force);

      setConnections(prev => {
        const updated = [...prev];
        updated[connectionIndex].databases[databaseIndex] = {
          ...updated[connectionIndex].databases[databaseIndex],
          tables,
          loading: false,
          expanded: true
        };
        return updated;
      });
    } catch (error) {
      console.error(`获取数据库 ${databaseName} 的表列表失败:`, error);
      setConnections(prev => {
        const updated = [...prev];
        const connectionIndex = updated.findIndex(conn => conn.id === dataSourceId);
        if (connectionIndex !== -1) {
          const databaseIndex = updated[connectionIndex].databases.findIndex(db => db.name === databaseName);
          if (databaseIndex !== -1) {
            updated[connectionIndex].databases[databaseIndex] = {
              ...updated[connectionIndex].databases[databaseIndex],
              loading: false
            };
          }
        }
        return updated;
      });
    }
  }, [storeConnections])

  const loadViews = useCallback(async (dataSourceId: string, databaseName: string) => {
    const currentConnections = connectionsRef.current
    try {
      const connectionIndex = currentConnections.findIndex(conn => conn.id === dataSourceId);
      if (connectionIndex === -1) return;

      const databaseIndex = currentConnections[connectionIndex].databases.findIndex(db => db.name === databaseName);
      if (databaseIndex === -1) return;

      const rows = await dbService.execute(
        dataSourceId,
        `SELECT TABLE_NAME AS \`name\` FROM information_schema.VIEWS WHERE TABLE_SCHEMA = '${databaseName.replace(/'/g, "''")}';`
      );
      const views = Array.isArray(rows) ? rows.map((r: any) => r.name) : [];

      setConnections(prev => {
        const updated = [...prev];
        updated[connectionIndex].databases[databaseIndex] = {
          ...updated[connectionIndex].databases[databaseIndex],
          views,
        };
        return updated;
      });
    } catch (error) {
      console.error(`获取数据库 ${databaseName} 的视图列表失败:`, error);
    }
  }, [])

  const loadRoutines = useCallback(async (dataSourceId: string, databaseName: string) => {
    const currentConnections = connectionsRef.current
    try {
      const connectionIndex = currentConnections.findIndex(conn => conn.id === dataSourceId);
      if (connectionIndex === -1) return;

      const databaseIndex = currentConnections[connectionIndex].databases.findIndex(db => db.name === databaseName);
      if (databaseIndex === -1) return;

      const routines = await dbService.getRoutines(dataSourceId, databaseName);

      setConnections(prev => {
        const updated = [...prev];
        updated[connectionIndex].databases[databaseIndex] = {
          ...updated[connectionIndex].databases[databaseIndex],
          routines,
        };
        return updated;
      });
    } catch (error) {
      console.error(`获取数据库 ${databaseName} 的函数/存储过程列表失败:`, error);
    }
  }, [])

  const loadTriggers = useCallback(async (dataSourceId: string, databaseName: string) => {
    const currentConnections = connectionsRef.current
    try {
      const connectionIndex = currentConnections.findIndex(conn => conn.id === dataSourceId);
      if (connectionIndex === -1) return;
      const databaseIndex = currentConnections[connectionIndex].databases.findIndex(db => db.name === databaseName);
      if (databaseIndex === -1) return;

      const rows = await dbService.getTriggers(dataSourceId, databaseName);
      const triggers = rows.map((r: any) => r.name);

      setConnections(prev => {
        const updated = [...prev];
        updated[connectionIndex].databases[databaseIndex] = {
          ...updated[connectionIndex].databases[databaseIndex],
          triggers,
        };
        return updated;
      });
    } catch (error) {
      console.error(`获取数据库 ${databaseName} 的触发器列表失败:`, error);
    }
  }, [])

  const loadEvents = useCallback(async (dataSourceId: string, databaseName: string) => {
    const currentConnections = connectionsRef.current
    try {
      const connectionIndex = currentConnections.findIndex(conn => conn.id === dataSourceId);
      if (connectionIndex === -1) return;
      const databaseIndex = currentConnections[connectionIndex].databases.findIndex(db => db.name === databaseName);
      if (databaseIndex === -1) return;

      const rows = await dbService.getEvents(dataSourceId, databaseName);
      const events = rows.map((r: any) => r.name);

      setConnections(prev => {
        const updated = [...prev];
        updated[connectionIndex].databases[databaseIndex] = {
          ...updated[connectionIndex].databases[databaseIndex],
          events,
        };
        return updated;
      });
    } catch (error) {
      console.error(`获取数据库 ${databaseName} 的事件列表失败:`, error);
    }
  }, [])

  const {
    setCreateDatabaseModalVisible,
    handleDropDatabase,
    renderCreateDatabaseModal
  } = useDataSourceOperation({
    selectedDataSource,
    selectedDatabases,
    setSelectedDatabases,
    // 删除/新建库后重新拉取该数据源的库列表；不传 ID 时用当前选中的数据源
    refreshDatabases: (dataSourceId?: string) => {
      const target = dataSourceId || selectedDataSource;
      if (target) void loadDatabases(target);
    },
    connections,
  });

  const handleOpenCommandLine = useCallback((dataSourceId: string, databaseName?: string) => {
    const newTabKey = `cmd-${Date.now()}`
    const conn = storeConnections.find((c: any) => c.id === dataSourceId)
    const label = databaseName
      ? <span><CodeOutlined /> 命令行 - {databaseName}</span>
      : <span><CodeOutlined /> 命令行 - {conn?.name || dataSourceId}</span>
    const newTab: any = {
      key: newTabKey,
      label,
      closable: true,
      isModified: false,
      type: 'command-line',
      props: {
        dataSourceId,
        databaseName: databaseName || '',
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }, [storeConnections, setTabs, setActiveTab])

  const handleOpenNewQueryWithSql = useCallback((dataSourceId: string, databaseName: string, sql: string) => {
    const newTabKey = `query-${Date.now()}`
    const newTab: any = {
      key: newTabKey,
      label: `查询 ${useCommonStore.getState().tabs.filter(t => t.type === 'query').length + 1}`,
      closable: true,
      isModified: true,
      type: 'query',
      props: {
        initialSql: sql,
        initialDataSource: dataSourceId,
        initialDatabase: databaseName,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }, [setTabs, setActiveTab])

  const treeContextMenu = useTreeContextMenu({
    connectionService,
    scope,
    setStoreConnections,
    copyTo,
    loadDatabases,
    loadTables,
    loadViews,
    loadRoutines,
    loadTriggers,
    loadEvents,
    setOpenNewTableTab,
    setNewTableInfo,
    setIsEditTableMode,
    setEditTableInfo,
    setCreateDatabaseModalVisible,
    setSelectedDatabases,
    handleDropDatabase,
    selectedDataSource,
    tabs,
    setSelectedDataSource,
    setSelectedTable,
    onDisconnect: (dataSourceId: string) => {
      refreshConnectedIds();
      // 断开后自动收起该数据源节点及其子库节点（key 格式 `${id}-${dbName}...`）
      setExpandedKeys(prev => prev.filter(key => key !== dataSourceId && !key.startsWith(`${dataSourceId}-`)));
    },
    openCommandLine: handleOpenCommandLine,
    openNewQueryWithSql: handleOpenNewQueryWithSql,
    handleAddDatabase: (dataSourceId: string) =>{
      setCurrentSelectedNodeKey(dataSourceId);
      handleSelect([dataSourceId]);
    }
  });

  useEffect(() => {
    setConnections(prev => {
      const existingMap = new Map(prev.map(conn => [conn.id, conn]))
      return storeConnections.map(connection => {
        const existing = existingMap.get(connection.id)
        if (existing) {
          return {
            ...existing,
            name: connection.name,
          }
        }
        return {
          id: connection.id,
          name: connection.name,
          databases: [],
          loading: false,
          expanded: false
        }
      })
    })
  }, [storeConnections])

  const parseTableKey = useCallback((key: string): { dataSourceId: string; databaseName: string; tableName: string } | null => {
    const tableIndex = key.lastIndexOf('-table-');
    if (tableIndex === -1) return null;

    const tableName = key.substring(tableIndex + 7);
    const prefix = key.substring(0, tableIndex);
    const firstHyphenIndex = prefix.indexOf('-');

    if (firstHyphenIndex === -1) return null;

    const dataSourceId = prefix.substring(0, firstHyphenIndex);
    const databaseName = prefix.substring(firstHyphenIndex + 1);

    return { dataSourceId, databaseName, tableName };
  }, []);

  // 复用或新建 tab：命中已有同语义 tab 则切换激活，否则新建。
  // 视图/函数/触发器/事件/表等节点点击统一走此方法，避免重复开 tab；
  // 这些分支不再调 setSelectedDataSource，从而不触发「对象」Tab 的数据加载
  // （「对象」Tab 数据仅在点击库节点或「表」节点时加载）。
  const reuseOrCreateTab = useCallback((match: (tab: TabItem) => boolean, create: () => TabItem) => {
    const existing = tabs.find(match)
    if (existing) {
      setActiveTab(existing.key)
      return
    }
    const newTab = create()
    setTabs(prevTabs => [...prevTabs, newTab])
    setActiveTab(newTab.key)
  }, [tabs, setTabs, setActiveTab])

  const handleSelect = useCallback((selectedKeys: any[]) => {
    const selectedKey = selectedKeys[0];
    if (selectedKey) {
      if (selectedKey.endsWith('-tables')) {
        const [dataSourceId, ...rest] = selectedKey.split('-');
        const databaseName = rest.slice(0, -1).join('-');
        setSelectedDataSource(dataSourceId, databaseName);
        setSelectedTable(null);
        setActiveTab('objects');
      } else if (selectedKey.endsWith('-views')) {
        const [dataSourceId, ...rest] = selectedKey.split('-');
        const databaseName = rest.slice(0, -1).join('-');
        setSelectedTable(null);
        reuseOrCreateTab(
          t => t.type === 'view-manager' && t.props?.dataSourceId === dataSourceId && t.props?.databaseName === databaseName,
          () => ({
            key: `view-${Date.now()}`,
            label: '视图',
            closable: true,
            isModified: false,
            type: 'view-manager' as const,
            props: { dataSourceId, databaseName },
          }),
        );
      } else if (selectedKey.endsWith('-routines')) {
        const [dataSourceId, ...rest] = selectedKey.split('-');
        const databaseName = rest.slice(0, -1).join('-');
        setSelectedTable(null);
        reuseOrCreateTab(
          t => t.type === 'function-manager' && t.props?.dataSourceId === dataSourceId && t.props?.databaseName === databaseName,
          () => ({
            key: `func-${Date.now()}`,
            label: '函数',
            closable: true,
            isModified: false,
            type: 'function-manager' as const,
            props: { dataSourceId, databaseName },
          }),
        );
      } else if (selectedKey.includes('-routine-')) {
        const routineIndex = selectedKey.lastIndexOf('-routine-');
        const prefix = selectedKey.substring(0, routineIndex);
        const firstHyphenIndex = prefix.indexOf('-');
        if (firstHyphenIndex !== -1) {
          const dataSourceId = prefix.substring(0, firstHyphenIndex);
          const databaseName = prefix.substring(firstHyphenIndex + 1);
          setSelectedTable(null);
          reuseOrCreateTab(
            t => t.type === 'function-manager' && t.props?.dataSourceId === dataSourceId && t.props?.databaseName === databaseName,
            () => ({
              key: `func-${Date.now()}`,
              label: '函数',
              closable: true,
              isModified: false,
              type: 'function-manager' as const,
              props: { dataSourceId, databaseName },
            }),
          );
        }
      } else if (selectedKey.endsWith('-triggers')) {
        const [dataSourceId, ...rest] = selectedKey.split('-');
        const databaseName = rest.slice(0, -1).join('-');
        setSelectedTable(null);
        reuseOrCreateTab(
          t => t.type === 'trigger-manager' && t.props?.dataSourceId === dataSourceId && t.props?.databaseName === databaseName,
          () => ({
            key: `trigger-${Date.now()}`,
            label: '触发器',
            closable: true,
            isModified: false,
            type: 'trigger-manager' as const,
            props: { dataSourceId, databaseName },
          }),
        );
      } else if (selectedKey.includes('-trigger-')) {
        const idx = selectedKey.lastIndexOf('-trigger-');
        const prefix = selectedKey.substring(0, idx);
        const firstHyphenIndex = prefix.indexOf('-');
        if (firstHyphenIndex !== -1) {
          const dataSourceId = prefix.substring(0, firstHyphenIndex);
          const databaseName = prefix.substring(firstHyphenIndex + 1);
          setSelectedTable(null);
          reuseOrCreateTab(
            t => t.type === 'trigger-manager' && t.props?.dataSourceId === dataSourceId && t.props?.databaseName === databaseName,
            () => ({
              key: `trigger-${Date.now()}`,
              label: '触发器',
              closable: true,
              isModified: false,
              type: 'trigger-manager' as const,
              props: { dataSourceId, databaseName },
            }),
          );
        }
      } else if (selectedKey.endsWith('-events')) {
        const [dataSourceId, ...rest] = selectedKey.split('-');
        const databaseName = rest.slice(0, -1).join('-');
        setSelectedTable(null);
        reuseOrCreateTab(
          t => t.type === 'event-manager' && t.props?.dataSourceId === dataSourceId && t.props?.databaseName === databaseName,
          () => ({
            key: `event-${Date.now()}`,
            label: '事件',
            closable: true,
            isModified: false,
            type: 'event-manager' as const,
            props: { dataSourceId, databaseName },
          }),
        );
      } else if (selectedKey.includes('-event-')) {
        const idx = selectedKey.lastIndexOf('-event-');
        const prefix = selectedKey.substring(0, idx);
        const firstHyphenIndex = prefix.indexOf('-');
        if (firstHyphenIndex !== -1) {
          const dataSourceId = prefix.substring(0, firstHyphenIndex);
          const databaseName = prefix.substring(firstHyphenIndex + 1);
          setSelectedTable(null);
          reuseOrCreateTab(
            t => t.type === 'event-manager' && t.props?.dataSourceId === dataSourceId && t.props?.databaseName === databaseName,
            () => ({
              key: `event-${Date.now()}`,
              label: '事件',
              closable: true,
              isModified: false,
              type: 'event-manager' as const,
              props: { dataSourceId, databaseName },
            }),
          );
        }
      } else if (selectedKey.includes('-view-')) {
        const viewIndex = selectedKey.lastIndexOf('-view-');
        const viewName = selectedKey.substring(viewIndex + 6);
        const prefix = selectedKey.substring(0, viewIndex);
        const firstHyphenIndex = prefix.indexOf('-');
        if (firstHyphenIndex !== -1) {
          const dataSourceId = prefix.substring(0, firstHyphenIndex);
          const databaseName = prefix.substring(firstHyphenIndex + 1);
          setSelectedTable({
            dataSourceId,
            databaseName,
            tableName: viewName,
          });
          reuseOrCreateTab(
            t => t.type === 'table-data' && t.props?.dataSourceId === dataSourceId && t.props?.databaseName === databaseName && t.props?.tableName === viewName,
            () => ({
              key: `table-data-${Date.now()}`,
              label: viewName,
              closable: true,
              isModified: false,
              type: 'table-data' as const,
              tableInfo: { dataSourceId, databaseName, tableName: viewName },
              props: { dataSourceId, databaseName, tableName: viewName },
            }),
          );
        }
      } else if (selectedKey.includes('-table-')) {
        const parsed = parseTableKey(selectedKey);
        if (parsed) {
          setSelectedTable({
            dataSourceId: parsed.dataSourceId,
            databaseName: parsed.databaseName,
            tableName: parsed.tableName,
          });
          reuseOrCreateTab(
            t => t.type === 'table-data' && t.tableInfo?.dataSourceId === parsed.dataSourceId && t.tableInfo?.databaseName === parsed.databaseName && t.tableInfo?.tableName === parsed.tableName,
            () => ({
              key: `table-data-${Date.now()}`,
              label: parsed.tableName,
              closable: true,
              isModified: false,
              type: 'table-data' as const,
              tableInfo: { dataSourceId: parsed.dataSourceId, databaseName: parsed.databaseName, tableName: parsed.tableName },
              props: { dataSourceId: parsed.dataSourceId, databaseName: parsed.databaseName, tableName: parsed.tableName, readOnly: false },
            }),
          );
        }
      } else if (selectedKey.includes('-')) {
        const [dataSourceId, ...databaseNameParts] = selectedKey.split('-');
        const databaseName = databaseNameParts.join('-');
        setSelectedDataSource(dataSourceId, databaseName);
        setSelectedTable(null);
        setActiveTab('objects');
      } else {
        if (disconnectedIds.has(selectedKey)) return;
        setSelectedDataSource(selectedKey);
        setSelectedTable(null);
        setActiveTab('objects');
      }
    }
  }, [setSelectedDataSource, setSelectedTable, setActiveTab, reuseOrCreateTab, parseTableKey, disconnectedIds]);

  const handleClick = useCallback((e: any, node: any) => {
    setCurrentSelectedNodeKey(node.key);
    e.currentTarget.parentElement.tabIndex = "0"
    e.currentTarget.parentElement.focus();
    handleSelect([node.key]);
  }, [handleSelect]);

  const handleExpand = useCallback((expandedKeys: any[], info: any) => {
    const { expanded, node } = info;
    const key = node.key;

    // 先同步更新展开状态，让节点立即展开；数据后台加载，完成后自动填充
    setExpandedKeys(expandedKeys as string[]);

    if (!expanded) return;

    if (key.endsWith('-views')) {
      const [dataSourceId, ...rest] = key.split('-');
      const databaseName = rest.slice(0, -1).join('-');
      loadViews(dataSourceId, databaseName);
    } else if (key.endsWith('-routines')) {
      const [dataSourceId, ...rest] = key.split('-');
      const databaseName = rest.slice(0, -1).join('-');
      loadRoutines(dataSourceId, databaseName);
    } else if (key.endsWith('-triggers')) {
      const [dataSourceId, ...rest] = key.split('-');
      const databaseName = rest.slice(0, -1).join('-');
      loadTriggers(dataSourceId, databaseName);
    } else if (key.endsWith('-events')) {
      const [dataSourceId, ...rest] = key.split('-');
      const databaseName = rest.slice(0, -1).join('-');
      loadEvents(dataSourceId, databaseName);
    } else if (key.endsWith('-tables')) {
      const [dataSourceId, ...rest] = key.split('-');
      const databaseName = rest.slice(0, -1).join('-');
      loadTables(dataSourceId, databaseName);
    } else if (key.includes('-') && !key.includes('-table-') && !key.includes('-view-') && !key.includes('-routine-') && !key.includes('-trigger-') && !key.includes('-event-')) {
      const [dataSourceId, ...databaseNameParts] = key.split('-');
      const databaseName = databaseNameParts.join('-');
      // 5 类元数据并行加载（各 load 内部已 try/catch，不会产生 unhandled rejection）
      Promise.all([
        loadTables(dataSourceId, databaseName),
        loadViews(dataSourceId, databaseName),
        loadRoutines(dataSourceId, databaseName),
        loadTriggers(dataSourceId, databaseName),
        loadEvents(dataSourceId, databaseName),
      ]);
    } else if (!key.includes('-')) {
      loadDatabases(key);
    }
  }, [loadTables, loadDatabases, loadViews, loadRoutines, loadTriggers, loadEvents]);

  const handleEditConfirm = useCallback(async () => {
    const { currentNode, setEditModalVisible } = treeContextMenu;
    if (!treeContextMenu.editValue.trim()) {
      return;
    }

    try {
      if (currentNode?.type === 'table' && currentNode.tableName) {
        await dbService.renameTable(currentNode.dataSourceId!, currentNode.databaseName!, currentNode.tableName, treeContextMenu.editValue);
        await loadTables(currentNode.dataSourceId!, currentNode.databaseName!, true);
      }
      setEditModalVisible(false);
    } catch (error) {
      console.error('操作失败:', error);
    }
  }, [treeContextMenu, loadTables]);

  const treeData = useMemo(() => connections.map(connection => {
    const databaseNodes = connection.databases.map(db => {
      const tableNodes = db.tables.map(table => ({
        title: <span title={table.comment || table.name}>{table.name}</span>,
        key: `${connection.id}-${db.name}-table-${table.name}`,
        icon: <TableOutlined />,
        className: currentSelectedNodeKey === `${connection.id}-${db.name}-table-${table.name}` ? 'is_selected' : undefined,
      }));

      const viewNodes = (db.views || []).map(view => ({
        title: view,
        key: `${connection.id}-${db.name}-view-${view}`,
        icon: <EyeOutlined />,
        className: currentSelectedNodeKey === `${connection.id}-${db.name}-view-${view}` ? 'is_selected' : undefined,
      }));

      const routineNodes = (db.routines || []).map(routine => ({
        title: routine.name,
        key: `${connection.id}-${db.name}-routine-${routine.type}-${routine.name}`,
        icon: routine.type === 'PROCEDURE' ? <ClusterOutlined /> : <FunctionOutlined />,
        className: currentSelectedNodeKey === `${connection.id}-${db.name}-routine-${routine.type}-${routine.name}` ? 'is_selected' : undefined,
      }));

      const triggerNodes = (db.triggers || []).map(trigger => ({
        title: trigger,
        key: `${connection.id}-${db.name}-trigger-${trigger}`,
        icon: <ThunderboltOutlined />,
        className: currentSelectedNodeKey === `${connection.id}-${db.name}-trigger-${trigger}` ? 'is_selected' : undefined,
      }));

      const eventNodes = (db.events || []).map(event => ({
        title: event,
        key: `${connection.id}-${db.name}-event-${event}`,
        icon: <ClockCircleOutlined />,
        className: currentSelectedNodeKey === `${connection.id}-${db.name}-event-${event}` ? 'is_selected' : undefined,
      }));

      return {
        title: db.name,
        key: `${connection.id}-${db.name}`,
        icon: <DatabaseOutlined />,
        className: currentSelectedNodeKey === `${connection.id}-${db.name}` ? 'is_selected' : undefined,
        children: [
          {
            title: '表',
            key: `${connection.id}-${db.name}-tables`,
            icon: <TableOutlined />,
            children: tableNodes,
            className: currentSelectedNodeKey === `${connection.id}-${db.name}-tables` ? 'is_selected' : undefined,
          },
          {
            title: '视图',
            key: `${connection.id}-${db.name}-views`,
            icon: <EyeOutlined />,
            children: viewNodes,
            className: currentSelectedNodeKey === `${connection.id}-${db.name}-views` ? 'is_selected' : undefined,
          },
          {
            title: '函数',
            key: `${connection.id}-${db.name}-routines`,
            icon: <FunctionOutlined />,
            children: routineNodes,
            className: currentSelectedNodeKey === `${connection.id}-${db.name}-routines` ? 'is_selected' : undefined,
          },
          {
            title: '触发器',
            key: `${connection.id}-${db.name}-triggers`,
            icon: <ThunderboltOutlined />,
            children: triggerNodes,
            className: currentSelectedNodeKey === `${connection.id}-${db.name}-triggers` ? 'is_selected' : undefined,
          },
          {
            title: '事件',
            key: `${connection.id}-${db.name}-events`,
            icon: <ClockCircleOutlined />,
            children: eventNodes,
            className: currentSelectedNodeKey === `${connection.id}-${db.name}-events` ? 'is_selected' : undefined,
          },
        ],
      };
    });

    const isConnected = connectedIds.has(connection.id)
    const isDisconnected = disconnectedIds.has(connection.id)

    let iconStyle: React.CSSProperties | undefined
    if (isConnected) {
      iconStyle = { color: '#52c41a' }
    } else if (isDisconnected) {
      iconStyle = { color: '#ff4d4f' }
    }

    return {
      title: connection.loading ? <Spin /> : connection.name,
      key: connection.id,
      icon: <LinkOutlined style={iconStyle} />,
      className: currentSelectedNodeKey === connection.id ? 'is_selected' : undefined,
      children: databaseNodes.length > 0 ? databaseNodes : [{
        title: '无数据库',
        key: `${connection.id}-nodb`,
        icon: <DatabaseOutlined />,
        disabled: true
      }],
    };
  }), [connections, connectedIds, disconnectedIds, currentSelectedNodeKey]);

  if (connections.length === 0) {
    return <div style={{ padding: '20px', textAlign: 'center' }}><Empty description="暂无数据源" /></div>
  }

  return (
    <>
      <Tree
        showIcon={true}
        selectable={false}
        onClick={handleClick}
        style={{ height: '100%', borderRight: 0 }}
        treeData={treeData}
        expandedKeys={expandedKeys}
        onExpand={handleExpand}
        onRightClick={treeContextMenu.showContextMenu as any}
      />
      {treeContextMenu.renderContextMenu()}
      <Modal
        title={treeContextMenu.editModalTitle}
        open={treeContextMenu.editModalVisible}
        onOk={handleEditConfirm}
        onCancel={() => treeContextMenu.setEditModalVisible(false)}
      >
        <Input
          value={treeContextMenu.editValue}
          onChange={(e) => treeContextMenu.setEditValue(e.target.value)}
          placeholder="请输入名称"
          style={{ width: '100%' }}
        />
      </Modal>
      <Modal
        title="复制表"
        open={treeContextMenu.copyTableModalVisible}
        onOk={treeContextMenu.handleCopyTableConfirm}
        onCancel={() => treeContextMenu.setCopyTableModalVisible(false)}
      >
        <div style={{ marginBottom: 8 }}>
          将表 <strong>{treeContextMenu.copyTableSource?.tableName}</strong> 复制为新表：
        </div>
        <Input
          value={treeContextMenu.copyTargetName}
          onChange={(e) => treeContextMenu.setCopyTargetName(e.target.value)}
          placeholder="请输入目标表名"
          style={{ width: '100%' }}
        />
      </Modal>
      <ConnectionModal
        visible={treeContextMenu.connectionModalVisible}
        onCancel={() => {
          treeContextMenu.setConnectionModalVisible(false);
          treeContextMenu.setEditingConnection(null);
        }}
        onComplete={treeContextMenu.handleConnectionComplete}
        onTest={treeContextMenu.handleTestConnection}
        editingConnection={treeContextMenu.editingConnection}
      />
      {renderCreateDatabaseModal()}
    </>
  )
}

export default ConnectionTree
