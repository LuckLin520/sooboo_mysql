import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Menu, TreeProps } from 'antd';
import dbService from '@/services/MysqlService';
import type { DbConnection } from '@/services/dbConnectionService';
import modalService from '@/services/ModalService';
import messageService from '@/services/messageService';
import { confirmTwice } from '@/utils/confirmTwice';
import useCommonStore from '@/store/common';

/** 连接 CRUD 服务抽象：本地 dbConnectionService 与云端 cloudConnectionService 均符合 */
export interface ConnectionServiceLike {
  getById(id: string): DbConnection | undefined
  getAll(): DbConnection[]
  update(id: string, updates: Partial<Omit<DbConnection, 'id'>>): Promise<DbConnection | undefined> | DbConnection | undefined
  delete(id: string): Promise<boolean> | boolean
}

export interface MenuItem {
  key: string;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}

export interface TreeNodeData {
  key?: string;
  type: 'dataSource' | 'database' | 'tableGroup' | 'table';
  dataSourceId?: string;
  databaseName?: string;
  tableName?: string;
}

export interface UseTreeContextMenuOptions {
  connectionService: ConnectionServiceLike;
  /** 当前作用域：用于重名提示文案（本地/云端各自判断，跨作用域允许重名） */
  scope: 'local' | 'cloud';
  setStoreConnections: (connections: any[]) => void;
  loadDatabases: (dataSourceId: string) => Promise<void>;
  loadTables: (dataSourceId: string, databaseName: string, force?: boolean) => Promise<void>;
  loadViews: (dataSourceId: string, databaseName: string) => Promise<void>;
  loadRoutines: (dataSourceId: string, databaseName: string) => Promise<void>;
  loadTriggers: (dataSourceId: string, databaseName: string) => Promise<void>;
  loadEvents: (dataSourceId: string, databaseName: string) => Promise<void>;
  setOpenNewTableTab: (open: boolean) => void;
  setNewTableInfo: (info: { dataSource: string; database: string }) => void;
  setIsEditTableMode: (isEdit: boolean) => void;
  setEditTableInfo: (info: { dataSource: string; database: string; tableName: string } | null) => void;
  setCreateDatabaseModalVisible: (visible: boolean) => void;
  setSelectedDatabases: (databases: React.SetStateAction<string[]>) => void;
  handleDropDatabase: (databaseName?: string, dataSourceId?: string) => void;
  selectedDataSource: string | null;
  tabs: any[];
  setSelectedDataSource: (dataSourceId: string, databaseName?: string) => void;
  setSelectedTable: (selection: { dataSourceId: string; databaseName: string; tableName: string } | null) => void;
  onDisconnect?: (dataSourceId: string) => void;
  openCommandLine: (dataSourceId: string, databaseName?: string) => void;
  openNewQueryWithSql: (dataSourceId: string, databaseName: string, sql: string) => void;
  handleAddDatabase: (dataSourceId: string) => void;
  /** 跨作用域复制连接的菜单项；不传则不显示。label 如“复制到云端/复制到本地” */
  copyTo?: {
    label: string;
    onCopy: (connection: DbConnection) => Promise<void>;
  };
}

interface UseTreeContextMenuReturn {
  contextMenuProps: {
    visible: boolean;
    items: MenuItem[];
    style: React.CSSProperties;
  };
  showContextMenu: TreeProps['onRightClick'];
  hideContextMenu: () => void;
  renderContextMenu: () => JSX.Element | null;
  setEditModalVisible: (visible: boolean) => void;
  setEditModalTitle: (title: string) => void;
  setEditValue: (value: string) => void;
  setCurrentNode: (node: TreeNodeData | null) => void;
  editModalVisible: boolean;
  editModalTitle: string;
  editValue: string;
  currentNode: TreeNodeData | null;
  connectionModalVisible: boolean;
  editingConnection: any;
  setConnectionModalVisible: (visible: boolean) => void;
  setEditingConnection: (connection: any) => void;
  handleConnectionComplete: (data: any) => void;
  handleTestConnection: (config: any) => Promise<void>;
  copyTableModalVisible: boolean;
  setCopyTableModalVisible: (visible: boolean) => void;
  copyTargetName: string;
  setCopyTargetName: (value: string) => void;
  copyTableSource: { dataSourceId: string; databaseName: string; tableName: string } | null;
  handleCopyTableConfirm: () => Promise<void>;
}

const useTreeContextMenu = (options: UseTreeContextMenuOptions): UseTreeContextMenuReturn => {
  const {
    connectionService,
    scope,
    setStoreConnections,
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
    onDisconnect,
    openCommandLine,
    openNewQueryWithSql,
    handleAddDatabase,
    copyTo
  } = options;

  const [menuVisible, setMenuVisible] = useState(false);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [editModalTitle, setEditModalTitle] = useState('');
  const [editValue, setEditValue] = useState('');
  const [currentNode, setCurrentNode] = useState<TreeNodeData | null>(null);
  const [connectionModalVisible, setConnectionModalVisible] = useState(false);
  const [editingConnection, setEditingConnection] = useState<any>(null);
  // 复制表弹窗：源表信息 + 目标表名输入值
  const [copyTableModalVisible, setCopyTableModalVisible] = useState(false);
  const [copyTargetName, setCopyTargetName] = useState('');
  const [copyTableSource, setCopyTableSource] = useState<{ dataSourceId: string; databaseName: string; tableName: string } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuVisible(false);
      }
    };

    if (menuVisible) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [menuVisible]);

  /**
   * 菜单位置自适应：默认在点击点右下方弹出，超出视口时
   * - 下方放不下 → 改到点击点上方（锚点底部对齐）
   * - 右侧放不下 → 向左收，贴住视口右边
   * - 菜单本身高于视口 → 限制高度并允许滚动
   * 在绘制前（useLayoutEffect）修正，用户看不到跳动。
   */
  useLayoutEffect(() => {
    if (!menuVisible) return;
    const menuEl = menuRef.current?.firstElementChild as HTMLElement | null;
    if (!menuEl) return;

    const MARGIN = 8;
    const rect = menuEl.getBoundingClientRect();
    const toNumber = (value: React.CSSProperties['top']): number => {
      if (typeof value === 'number') return value;
      const parsed = parseFloat(String(value));
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const anchorTop = toNumber(menuStyle.top);
    const anchorLeft = toNumber(menuStyle.left);
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    const maxHeight = viewportHeight - MARGIN * 2;
    const height = Math.min(rect.height, maxHeight);

    let top = anchorTop;
    if (top + height > viewportHeight - MARGIN) {
      top = Math.max(MARGIN, anchorTop - height);
    }

    let left = anchorLeft;
    if (left + rect.width > viewportWidth - MARGIN) {
      left = Math.max(MARGIN, viewportWidth - rect.width - MARGIN);
    }

    if (top !== anchorTop || left !== anchorLeft || rect.height > maxHeight) {
      setMenuStyle(prev => ({
        ...prev,
        top,
        left,
        ...(rect.height > maxHeight ? { maxHeight, overflowY: 'auto' as const } : {}),
      }));
    }
  }, [menuVisible, menuStyle, menuItems]);

  const hideMenu = () => {
    setMenuVisible(false);
  };

  const handleRefreshDataSource = async (dataSourceId: string) => {
    hideMenu();
    await loadDatabases(dataSourceId);
  };

  const handleEditDataSource = (dataSourceId: string) => {
    hideMenu();
    const connection = connectionService.getById(dataSourceId);
    if (connection) {
      setEditingConnection(connection);
      setConnectionModalVisible(true);
    }
  };

  const handleCopyDataSource = async (dataSourceId: string) => {
    hideMenu();
    if (!copyTo) return;
    const connection = connectionService.getById(dataSourceId);
    if (!connection) return;
    try {
      await copyTo.onCopy(connection);
    } catch (error) {
      console.error('复制数据源失败:', error);
      messageService.error(`复制数据源失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleDeleteDataSource = (dataSourceId: string) => {
    hideMenu();
    
    // 仅当存在该数据源自身的表标签页时才阻止删除；
    // 同 host 的其他数据源标签页不应误判（允许添加同 host 数据源）
    const hasRelatedTabs = tabs.some(tab => {
      if (tab.key.startsWith('table-data-') || tab.key.startsWith('table-')) {
        return tab.tableInfo?.dataSourceId === dataSourceId
      }
      return false
    });
    
    if (hasRelatedTabs) {
      messageService.warning('请先关闭该数据源相关的标签页');
      return;
    }
    
    modalService.confirm({
      title: '确认删除',
      content: (
        <div>
          <p>确定要删除数据源吗？</p>
          <p>仅从该列表移除，不会影响任何数据</p>
        </div>
      ),
      okText: '删除',
      cancelText: '取消',
      okType: 'danger',
      onOk: async () => {
        try {
          const result = await connectionService.delete(dataSourceId);
          if (result) {
            const allConnections = connectionService.getAll();
            setStoreConnections(allConnections);

            if (selectedDataSource === dataSourceId) {
              setSelectedDataSource('');
              setSelectedTable(null);
            }

            messageService.success('数据源删除成功');
          }
        } catch (error) {
          console.error('删除数据源失败:', error);
          messageService.error(`删除数据源失败: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    });
  };

  const handleNewDatabase = (dataSourceId: string) => {
    hideMenu();
    setCurrentNode({ type: 'database', dataSourceId });
    setSelectedDatabases([]);
    handleAddDatabase(dataSourceId);
    setCreateDatabaseModalVisible(true);
  };

  const handleDisconnectDataSource = async (dataSourceId: string) => {
    hideMenu();
    try {
      await dbService.closeDataSource(dataSourceId);
      useCommonStore.getState().clearDisconnectedId(dataSourceId);
      onDisconnect?.(dataSourceId);
    } catch (error) {
      console.error('断开连接失败:', error);
    }
  };

  const handleDeleteDatabase = (dataSourceId: string, databaseName: string) => {
    hideMenu();
    setCurrentNode({ type: 'database', dataSourceId, databaseName });
    setSelectedDatabases([databaseName]);
    // 显式传右键节点所属数据源：避免用全局选中值误伤其他数据源
    handleDropDatabase(databaseName, dataSourceId);
  };

  const handleDeleteTable = (dataSourceId: string, databaseName: string, tableName: string) => {
    hideMenu();
    confirmTwice(
      {
        title: '确认删除',
        content: (
          <div>
            <p>确定要删除表 <strong>{tableName}</strong> 吗？</p>
            <p style={{ color: 'red', marginTop: '8px' }}>注意：删除表操作不可恢复！</p>
          </div>
        ),
        okText: '删除',
      },
      {
        title: '再次确认',
        content: (
          <div>
            <p>即将删除表 <strong>{tableName}</strong>（所在库：{databaseName}），表结构与全部数据都将丢失，此操作不可恢复。</p>
            <p style={{ marginTop: '8px' }}>是否继续？</p>
          </div>
        ),
        okText: '确认删除',
      },
      async () => {
        try {
          await dbService.dropTable(dataSourceId, databaseName, tableName);
          messageService.success('表删除成功');
          // 同步关闭该表相关的所有 tab（数据 tab、编辑 tab 等）
          const { tabs: curTabs, activeTab: curActive, setTabs: storeSetTabs, setActiveTab: storeSetActive } = useCommonStore.getState();
          const closedKeys = curTabs
            .filter(t => t.tableInfo?.dataSourceId === dataSourceId
              && t.tableInfo?.databaseName === databaseName
              && t.tableInfo?.tableName === tableName)
            .map(t => t.key);
          if (closedKeys.length > 0) {
            const remaining = curTabs.filter(t => !closedKeys.includes(t.key));
            storeSetTabs(remaining);
            if (closedKeys.includes(curActive)) {
              const last = remaining[remaining.length - 1];
              storeSetActive(last?.key || 'objects');
            }
          }
          await loadTables(dataSourceId, databaseName, true);
        } catch (error) {
          console.error('删除表失败:', error);
          messageService.error(`删除表失败: ${error instanceof Error ? error.message : String(error)}`);
        }
      },
    );
  };

  const handleTruncateTable = (dataSourceId: string, databaseName: string, tableName: string) => {
    hideMenu();
    confirmTwice(
      {
        title: '确认清空',
        content: (
          <div>
            <p>确定要清空表 <strong>{tableName}</strong> 吗？</p>
            <p style={{ color: 'red', marginTop: '8px' }}>注意：将删除表中全部数据，操作不可恢复！</p>
          </div>
        ),
        okText: '清空',
      },
      {
        title: '再次确认',
        content: (
          <div>
            <p>即将清空表 <strong>{tableName}</strong>（所在库：{databaseName}），此操作不可恢复。</p>
            <p style={{ marginTop: '8px' }}>是否继续？</p>
          </div>
        ),
        okText: '确认清空',
      },
      async () => {
        try {
          await dbService.truncateTable(dataSourceId, databaseName, tableName);
          messageService.success('表已清空');
          await loadTables(dataSourceId, databaseName, true);
        } catch (error) {
          console.error('清空表失败:', error);
          messageService.error(`清空表失败: ${error instanceof Error ? error.message : String(error)}`);
        }
      },
    );
  };

  const handleRefreshDatabase = async (dataSourceId: string, databaseName: string) => {
    hideMenu();
    await loadTables(dataSourceId, databaseName, true);
  };

  const handleNewTable = (dataSourceId: string, databaseName: string) => {
    hideMenu();
    setNewTableInfo({ dataSource: dataSourceId, database: databaseName });
    setOpenNewTableTab(true);
  };

  const handleRefreshTable = async (dataSourceId: string, databaseName: string) => {
    hideMenu();
    await loadTables(dataSourceId, databaseName, true);
  };

  const handleRenameTable = (dataSourceId: string, databaseName: string, tableName: string) => {
    hideMenu();
    setCurrentNode({ type: 'table', dataSourceId, databaseName, tableName });
    setEditModalTitle('重命名表');
    setEditValue(tableName);
    setEditModalVisible(true);
  };

  const handleCopyTable = (dataSourceId: string, databaseName: string, tableName: string) => {
    hideMenu();
    setCopyTableSource({ dataSourceId, databaseName, tableName });
    setCopyTargetName(`${tableName}_copy`);
    setCopyTableModalVisible(true);
  };

  const handleCopyTableName = async (tableName: string) => {
    hideMenu();
    try {
      await navigator.clipboard.writeText(tableName);
      messageService.success('表名已复制到剪贴板');
    } catch {
      messageService.error('复制表名失败');
    }
  };

  const handleCopyDatabaseName = async (databaseName: string) => {
    hideMenu();
    try {
      await navigator.clipboard.writeText(databaseName);
      messageService.success('库名已复制到剪贴板');
    } catch {
      messageService.error('复制库名失败');
    }
  };

  const handleOpenQueryForTable = (dataSourceId: string, databaseName: string, tableName: string) => {
    hideMenu();
    openNewQueryWithSql(dataSourceId, databaseName, `SELECT * FROM \`${tableName}\`;`);
  };

  const handleCopyTableConfirm = async () => {
    if (!copyTableSource) return;
    const targetName = copyTargetName.trim();
    if (!targetName) {
      messageService.warning('请输入目标表名');
      return;
    }
    if (targetName === copyTableSource.tableName) {
      messageService.warning('目标表名不能与源表名相同');
      return;
    }
    try {
      await dbService.copyTable(copyTableSource.dataSourceId, copyTableSource.databaseName, copyTableSource.tableName, targetName);
      messageService.success('表复制成功');
      setCopyTableModalVisible(false);
      await loadTables(copyTableSource.dataSourceId, copyTableSource.databaseName, true);
    } catch (error) {
      console.error('复制表失败:', error);
      messageService.error(`复制表失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleModifyTable = (dataSourceId: string, databaseName: string, tableName: string) => {
    hideMenu();
    setIsEditTableMode(true);
    setEditTableInfo({ dataSource: dataSourceId, database: databaseName, tableName });
    setOpenNewTableTab(true);
  };

  const handleConnectionComplete = async (data: any) => {
    if (editingConnection) {
      const name = data.name || ''
      // 重名检查：当前作用域内排除自身，跨作用域允许重名
      if (name && connectionService.getAll().some(c => c.name === name && c.id !== editingConnection.id)) {
        messageService.warning(`${scope === 'cloud' ? '云端' : '本地'}已存在同名数据源`)
        return
      }
      const updated = await connectionService.update(editingConnection.id, {
        ...data,
        type: 'mysql'
      });
      if (updated) {
        const allConnections = connectionService.getAll();
        setStoreConnections(allConnections);
        messageService.success('数据源更新成功');
      }
    }
    setConnectionModalVisible(false);
    setEditingConnection(null);
  };

  const handleTestConnection = async (config: any) => {
    const result = await dbService.testConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database
    });
    if (result.success) {
      messageService.success('数据库连接测试成功');
    } else {
      messageService.error(`数据库连接测试失败: ${result.error || '未知错误'}`);
    }
  };

  const showContextMenu: TreeProps['onRightClick'] = ({event, node}) => {
    if (!node) return;
    const key = String(node.key);
    if (!key) return;

    let items: MenuItem[] = [];

    if (!key.includes('-')) {
      // 数据源节点
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => handleRefreshDataSource(key),
        },
        {
          key: 'disconnect',
          label: '断开连接',
          disabled: !useCommonStore.getState().connectedIds.has(key),
          onClick: () => handleDisconnectDataSource(key),
        },
        {
          key: 'edit',
          label: '编辑数据源',
          disabled: useCommonStore.getState().connectedIds.has(key),
          onClick: () => handleEditDataSource(key),
        },
        {
          key: 'new-db',
          label: '新建数据库',
          disabled: !useCommonStore.getState().connectedIds.has(key),
          onClick: () => handleNewDatabase(key),
        },
        {
          key: 'command-line',
          label: '打开命令行',
          onClick: () => { hideMenu(); openCommandLine(key); },
        },
        ...(copyTo ? [{
          key: 'copy-to',
          label: copyTo.label,
          onClick: () => handleCopyDataSource(key),
        }] : []),
        {
          key: 'delete-ds',
          label: '删除数据源',
          onClick: () => handleDeleteDataSource(key),
        },
      ];
    } else if (key.endsWith('-tables')) {
      // 表分组节点
      const [dataSourceId, ...rest] = key.split('-');
      const databaseName = rest.slice(0, -1).join('-');
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => handleRefreshDatabase(dataSourceId, databaseName),
        },
        {
          key: 'new-table',
          label: '新建表',
          onClick: () => handleNewTable(dataSourceId, databaseName),
        },
        {
          key: 'command-line',
          label: '打开命令行',
          onClick: () => { hideMenu(); openCommandLine(dataSourceId, databaseName); },
        },
        {
          key: 'delete-db',
          label: <span style={{ color: 'red' }}>删除数据库</span> as any,
          onClick: () => handleDeleteDatabase(dataSourceId, databaseName),
        },
      ];
    } else if (key.endsWith('-views')) {
      // 视图分组节点
      const [dataSourceId, ...rest] = key.split('-');
      const databaseName = rest.slice(0, -1).join('-');
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => { hideMenu(); loadViews(dataSourceId, databaseName); },
        },
        {
          key: 'new-view',
          label: '新建视图',
          onClick: () => {
            hideMenu();
            openNewQueryWithSql(dataSourceId, databaseName, `CREATE VIEW \`${databaseName}\`.\`Untitled\` AS\n-- TODO\n\n;`);
          },
        },
      ];
    } else if (key.endsWith('-routines')) {
      // 函数分组节点
      const [dataSourceId, ...rest] = key.split('-');
      const databaseName = rest.slice(0, -1).join('-');
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => { hideMenu(); loadRoutines(dataSourceId, databaseName); },
        },
        {
          key: 'new-procedure',
          label: '新建存储过程',
          onClick: () => {
            hideMenu();
            openNewQueryWithSql(dataSourceId, databaseName, `CREATE PROCEDURE \`${databaseName}\`.\`Untitled\`() BEGIN\n-- TODO\n\nEND;`);
          },
        },
        {
          key: 'new-function',
          label: '新建函数',
          onClick: () => {
            hideMenu();
            openNewQueryWithSql(dataSourceId, databaseName, `CREATE FUNCTION \`${databaseName}\`.\`Untitled\` () RETURNS INT DETERMINISTIC BEGIN\n-- TODO\n\nEND;`);
          },
        },
      ];
    } else if (key.endsWith('-triggers')) {
      // 触发器分组节点
      const [dataSourceId, ...rest] = key.split('-');
      const databaseName = rest.slice(0, -1).join('-');
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => { hideMenu(); loadTriggers(dataSourceId, databaseName); },
        },
        {
          key: 'new-trigger',
          label: '新建触发器',
          onClick: () => {
            hideMenu();
            openNewQueryWithSql(dataSourceId, databaseName, `CREATE TRIGGER \`${databaseName}\`.\`Untitled\`\nAFTER INSERT ON \`TABLE_NAME\`\nFOR EACH ROW\nBEGIN\n-- TODO\n\nEND;`);
          },
        },
      ];
    } else if (key.endsWith('-events')) {
      // 事件分组节点
      const [dataSourceId, ...rest] = key.split('-');
      const databaseName = rest.slice(0, -1).join('-');
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => { hideMenu(); loadEvents(dataSourceId, databaseName); },
        },
        {
          key: 'new-event',
          label: '新建事件',
          onClick: () => {
            hideMenu();
            openNewQueryWithSql(dataSourceId, databaseName, `CREATE EVENT \`${databaseName}\`.\`Untitled\`\nON SCHEDULE EVERY 1 DAY\nSTARTS '1949-10-01 00:00:00'\nDO\nBEGIN\n-- TODO\n\nEND;`);
          },
        },
      ];
    } else if (key.includes('-table-')) {
      // 表节点
      const [dataSourceIdPart, tableName] = key.split('-table-');
      const [dataSourceId, ...databaseNameParts] = dataSourceIdPart.split('-');
      const databaseName = databaseNameParts.join('-');
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => handleRefreshTable(dataSourceId, databaseName),
        },
        {
          key: 'open-query',
          label: '打开查询',
          onClick: () => handleOpenQueryForTable(dataSourceId, databaseName, tableName),
        },
        {
          key: 'copy-table-name',
          label: '复制表名',
          onClick: () => handleCopyTableName(tableName),
        },
        {
          key: 'modify',
          label: '修改表',
          onClick: () => handleModifyTable(dataSourceId, databaseName, tableName),
        },
        {
          key: 'rename',
          label: '重命名',
          onClick: () => handleRenameTable(dataSourceId, databaseName, tableName),
        },
        {
          key: 'copy-table',
          label: '复制表',
          onClick: () => handleCopyTable(dataSourceId, databaseName, tableName),
        },
        {
          key: 'truncate-table',
          label: <span style={{ color: 'red' }}>清空表</span> as any,
          onClick: () => handleTruncateTable(dataSourceId, databaseName, tableName),
        },
        {
          key: 'delete-table',
          label: <span style={{ color: 'red' }}>删除表</span> as any,
          onClick: () => handleDeleteTable(dataSourceId, databaseName, tableName),
        },
      ];
    } else if (key.includes('-view-')) {
      // 视图子节点
      const viewIndex = key.lastIndexOf('-view-');
      const viewName = key.substring(viewIndex + 6);
      const prefix = key.substring(0, viewIndex);
      const [dataSourceId, ...databaseNameParts] = prefix.split('-');
      const databaseName = databaseNameParts.join('-');
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => { hideMenu(); loadViews(dataSourceId, databaseName); },
        },
        {
          key: 'copy-ddl',
          label: '复制DDL',
          onClick: async () => {
            hideMenu();
            try {
              const sql = await dbService.getCreateViewSql(dataSourceId, databaseName, viewName);
              await navigator.clipboard.writeText(sql);
              messageService.success('DDL已复制到剪贴板');
            } catch (e) {
              messageService.error('复制DDL失败');
            }
          },
        },
      ];
    } else if (key.includes('-routine-')) {
      // 函数/存储过程子节点
      const routineIndex = key.lastIndexOf('-routine-');
      const suffix = key.substring(routineIndex + 9);
      const prefix = key.substring(0, routineIndex);
      const [dataSourceId, ...databaseNameParts] = prefix.split('-');
      const databaseName = databaseNameParts.join('-');
      // suffix format: PROCEDURE-name or FUNCTION-name
      const firstDash = suffix.indexOf('-');
      const routineType = firstDash !== -1 ? suffix.substring(0, firstDash) as 'PROCEDURE' | 'FUNCTION' : 'PROCEDURE';
      const routineName = firstDash !== -1 ? suffix.substring(firstDash + 1) : suffix;
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => { hideMenu(); loadRoutines(dataSourceId, databaseName); },
        },
        {
          key: 'copy-call',
          label: '复制CALL',
          onClick: async () => {
            hideMenu();
            try {
              const params = await dbService.getRoutineParams(dataSourceId, databaseName, routineName);
              const paramStr = params.length > 0 ? params.map(p => `@${p}`).join(', ') : '';
              const callStr = routineType === 'PROCEDURE'
                ? `CALL \`${routineName}\`(${paramStr});`
                : `SELECT \`${routineName}\`(${paramStr});`;
              await navigator.clipboard.writeText(callStr);
              messageService.success('CALL语句已复制到剪贴板');
            } catch {
              messageService.error('复制失败');
            }
          },
        },
        {
          key: 'copy-ddl',
          label: '复制DDL',
          onClick: async () => {
            hideMenu();
            try {
              const sql = await dbService.getCreateRoutineSql(dataSourceId, databaseName, routineName, routineType);
              await navigator.clipboard.writeText(sql);
              messageService.success('DDL已复制到剪贴板');
            } catch {
              messageService.error('复制DDL失败');
            }
          },
        },
      ];
    } else if (key.includes('-trigger-')) {
      // 触发器子节点
      const idx = key.lastIndexOf('-trigger-');
      const triggerName = key.substring(idx + 9);
      const prefix = key.substring(0, idx);
      const [dataSourceId, ...databaseNameParts] = prefix.split('-');
      const databaseName = databaseNameParts.join('-');
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => { hideMenu(); loadTriggers(dataSourceId, databaseName); },
        },
        {
          key: 'copy-ddl',
          label: '复制DDL',
          onClick: async () => {
            hideMenu();
            try {
              const sql = await dbService.getCreateTriggerSql(dataSourceId, databaseName, triggerName);
              await navigator.clipboard.writeText(sql);
              messageService.success('DDL已复制到剪贴板');
            } catch {
              messageService.error('复制DDL失败');
            }
          },
        },
      ];
    } else if (key.includes('-event-')) {
      // 事件子节点
      const idx = key.lastIndexOf('-event-');
      const eventName = key.substring(idx + 7);
      const prefix = key.substring(0, idx);
      const [dataSourceId, ...databaseNameParts] = prefix.split('-');
      const databaseName = databaseNameParts.join('-');
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => { hideMenu(); loadEvents(dataSourceId, databaseName); },
        },
        {
          key: 'copy-ddl',
          label: '复制DDL',
          onClick: async () => {
            hideMenu();
            try {
              const sql = await dbService.getCreateEventSql(dataSourceId, databaseName, eventName);
              await navigator.clipboard.writeText(sql);
              messageService.success('DDL已复制到剪贴板');
            } catch {
              messageService.error('复制DDL失败');
            }
          },
        },
      ];
    } else if (key.includes('-')) {
      // 数据库节点（兜底，需放在最后）
      const [dataSourceId, ...databaseNameParts] = key.split('-');
      const databaseName = databaseNameParts.join('-');
      items = [
        {
          key: 'refresh',
          label: '刷新',
          onClick: () => handleRefreshDatabase(dataSourceId, databaseName),
        },
        {
          key: 'new-table',
          label: '新建表',
          onClick: () => handleNewTable(dataSourceId, databaseName),
        },
        {
          key: 'command-line',
          label: '打开命令行',
          onClick: () => { hideMenu(); openCommandLine(dataSourceId, databaseName); },
        },
        {
          key: 'copy-db-name',
          label: '复制库名',
          onClick: () => handleCopyDatabaseName(databaseName),
        },
        {
          key: 'delete-db',
          label: <span style={{ color: 'red' }}>删除数据库</span> as any,
          onClick: () => handleDeleteDatabase(dataSourceId, databaseName),
        },
      ];
    }

    event.preventDefault();
    event.stopPropagation();
    setMenuItems(items);
    setMenuStyle({
      // 数值形式（非 'px' 字符串）：下面的位置自适应要做算术，字符串会被当成文本拼接
      left: event.clientX,
      top: event.clientY,
      position: 'fixed',
      zIndex: 1000,
      backgroundColor: '#fff',
      boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)'
    });
    setMenuVisible(true);
  };

  const renderContextMenu = () => {
    if (!menuVisible) return null;

    return (
      <div ref={menuRef}>
        <Menu
          style={menuStyle}
          items={menuItems.map(item => ({
            key: item.key,
            label: (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {item.icon}
                {item.label}
              </div>
            ),
            disabled: item.disabled,
            onClick: item.onClick,
          }))}
        />
      </div>
    );
  };

  return {
    contextMenuProps: {
      visible: menuVisible,
      items: menuItems,
      style: menuStyle,
    },
    showContextMenu,
    hideContextMenu: hideMenu,
    renderContextMenu,
    setEditModalVisible,
    setEditModalTitle,
    setEditValue,
    setCurrentNode,
    editModalVisible,
    editModalTitle,
    editValue,
    currentNode,
    connectionModalVisible,
    editingConnection,
    setConnectionModalVisible,
    setEditingConnection,
    handleConnectionComplete,
    handleTestConnection,
    copyTableModalVisible,
    setCopyTableModalVisible,
    copyTargetName,
    setCopyTargetName,
    copyTableSource,
    handleCopyTableConfirm,
  };
};

export default useTreeContextMenu;