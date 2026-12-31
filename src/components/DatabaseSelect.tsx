import React, { useState, useEffect } from 'react';
import { Select, Tabs } from 'antd';
import useCommonStore from '@/store/common';
import { dbService } from '@/services/MysqlService';

type ConnectionScope = 'local' | 'cloud';

interface DatabaseSelectProps {
  label: string;
  value: {
    connectionId: string;
    databaseName: string;
  };
  onChange: (value: {
    connectionId: string;
    databaseName: string;
  }) => void;
}

/**
 * 数据源 + 数据库选择器。
 *
 * 连接列表按「本地 / 云端」两个 Tab 分开（与左侧树一致），云端数据源也能被选中；
 * 切换 Tab 时若当前选中的连接不属于该作用域，会清空选择，避免作用域与选中值不一致。
 */
const DatabaseSelect: React.FC<DatabaseSelectProps> = ({ label, value, onChange }) => {
  const localConnections = useCommonStore(state => state.connections);
  const cloudConnections = useCommonStore(state => state.cloudConnections);
  // 初始 Tab 由当前选中值决定：云端连接回显时直接落在云端 Tab
  const [scope, setScope] = useState<ConnectionScope>(() =>
    cloudConnections.some(c => c.id === value.connectionId) ? 'cloud' : 'local'
  );
  const [databases, setDatabases] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  const scopedConnections = scope === 'local' ? localConnections : cloudConnections;

  // 外部回填的连接可能属于另一个作用域，Tab 跟随切换
  useEffect(() => {
    if (!value.connectionId) return;
    if (scope === 'local' && cloudConnections.some(c => c.id === value.connectionId)) {
      setScope('cloud');
    } else if (scope === 'cloud' && localConnections.some(c => c.id === value.connectionId)) {
      setScope('local');
    }
  }, [value.connectionId, scope, localConnections, cloudConnections]);

  useEffect(() => {
    if (value.connectionId) {
      loadDatabases(value.connectionId);
    } else {
      setDatabases([]);
    }
  }, [value.connectionId]);

  const loadDatabases = async (connectionId: string) => {
    setLoading(true);
    try {
      // 本地 / 云端统一建池入口，云端连接同样可用
      await dbService.ensureDataSource(connectionId);
      const dbList = await dbService.getAllDatabases(connectionId);
      setDatabases(dbList);
    } catch (error) {
      console.error('加载数据库失败:', error);
      setDatabases([]);
    } finally {
      setLoading(false);
    }
  };

  const handleScopeChange = (nextKey: string) => {
    const nextScope = nextKey as ConnectionScope;
    setScope(nextScope);
    const nextList = nextScope === 'local' ? localConnections : cloudConnections;
    if (value.connectionId && !nextList.some(c => c.id === value.connectionId)) {
      setDatabases([]);
      onChange({ connectionId: '', databaseName: '' });
    }
  };

  const handleConnectionChange = (connectionId: string) => {
    onChange({ connectionId, databaseName: '' });
  };

  const handleDatabaseChange = (databaseName: string) => {
    onChange({ connectionId: value.connectionId, databaseName });
  };

  return (
    <div>
      <div style={{ marginBottom: 8 }}>{label}</div>
      <Tabs
        size="small"
        activeKey={scope}
        onChange={handleScopeChange}
        tabBarStyle={{ marginBottom: 8 }}
        items={[
          { key: 'local', label: `本地${localConnections.length ? ` (${localConnections.length})` : ''}` },
          { key: 'cloud', label: `云端${cloudConnections.length ? ` (${cloudConnections.length})` : ''}` },
        ]}
      />
      <div style={{ marginBottom: 8 }}>
        <div style={{ marginBottom: 4 }}>连接:</div>
        <Select
          style={{ width: '100%' }}
          value={value.connectionId || undefined}
          onChange={handleConnectionChange}
          options={scopedConnections.map(conn => ({
            label: conn.name,
            value: conn.id,
          }))}
          placeholder="请选择连接"
          notFoundContent={scope === 'cloud' ? '暂无云端数据源' : '暂无本地数据源'}
          showSearch={{ optionFilterProp: 'label' }}
        />
      </div>
      <div>
        <div style={{ marginBottom: 4 }}>数据库:</div>
        <Select
          style={{ width: '100%' }}
          value={value.databaseName}
          onChange={handleDatabaseChange}
          options={databases.map(db => ({
            label: db,
            value: db,
          }))}
          placeholder="请选择数据库"
          loading={loading}
          disabled={!value.connectionId}
        />
      </div>
    </div>
  );
};

export default DatabaseSelect;