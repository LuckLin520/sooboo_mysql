import React, { useState, useEffect } from 'react';
import { Button, Card, Table, Checkbox, Select, Spin } from 'antd';
import { dbService } from '@/services/MysqlService';
import { useAllConnections } from '@/hooks/useAllConnections';
import { getConnectionById } from '@/utils/connectionLookup';
import { SyncTable } from './DataSyncModal';

interface DataSyncStep2Props {
  source: {
    connectionId: string;
    databaseName: string;
  };
  target: {
    connectionId: string;
    databaseName: string;
  };
  selectedTables: SyncTable[];
  onSelectedTablesChange: (tables: SyncTable[]) => void;
  onPrevious: () => void;
  onNext: () => void;
}

const DataSyncStep2: React.FC<DataSyncStep2Props> = ({
  source,
  target,
  selectedTables,
  onSelectedTablesChange,
  onPrevious,
  onNext,
}) => {
  const [targetTables, setTargetTables] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [structureDiff, setStructureDiff] = useState<{ [key: string]: { [key: string]: boolean } }>({});
  const allConnections = useAllConnections();

  useEffect(() => {
    if (source.connectionId && source.databaseName && target.connectionId && target.databaseName) {
      loadTables();
    }
  }, [source.connectionId, source.databaseName, target.connectionId, target.databaseName]);

  const compareColumns = (sourceColumns: any[], targetColumns: any[]): boolean => {
    if (sourceColumns.length !== targetColumns.length) return false;
    for (let i = 0; i < sourceColumns.length; i++) {
      const s = sourceColumns[i];
      const t = targetColumns[i];
      if (s.Field !== t.Field || s.Type !== t.Type || s.Null !== t.Null || s.Key !== t.Key) {
        return false;
      }
    }
    return true;
  };

  const loadTables = async () => {
    setLoading(true);
    try {
      const sourceConnection = getConnectionById(source.connectionId);
      const targetConnection = getConnectionById(target.connectionId);

      let sourceTableNames: string[] = [];
      let targetTableNames: string[] = [];

      if (sourceConnection) {
        await dbService.ensureDataSource(source.connectionId);
        const sourceTableList = await dbService.getAllTables(source.connectionId, source.databaseName, allConnections);
        sourceTableNames = sourceTableList.map(t => t.name);
      }

      if (targetConnection) {
        await dbService.ensureDataSource(target.connectionId);
        const targetTableList = await dbService.getAllTables(target.connectionId, target.databaseName, allConnections);
        targetTableNames = targetTableList.map(t => t.name);
        setTargetTables(targetTableNames);
      }

      // 各自一次性 DESCRIBE，避免 M×N 重复
      const sourceColsMap: Record<string, any[]> = {};
      const targetColsMap: Record<string, any[]> = {};
      await Promise.all(sourceTableNames.map(async name => {
        try {
          sourceColsMap[name] = await dbService.executeRaw(source.connectionId, `DESCRIBE \`${source.databaseName}\`.\`${name}\``);
        } catch (e) {
          console.error(`DESCRIBE 源表 ${name} 失败:`, e);
          sourceColsMap[name] = [];
        }
      }));
      await Promise.all(targetTableNames.map(async name => {
        try {
          targetColsMap[name] = await dbService.executeRaw(target.connectionId, `DESCRIBE \`${target.databaseName}\`.\`${name}\``);
        } catch (e) {
          console.error(`DESCRIBE 目标表 ${name} 失败:`, e);
          targetColsMap[name] = [];
        }
      }));

      // 纯内存比较所有 (source, target) 对
      const diffResult: { [key: string]: { [key: string]: boolean } } = {};
      for (const sourceName of sourceTableNames) {
        diffResult[sourceName] = {};
        const sCols = sourceColsMap[sourceName] || [];
        for (const targetName of targetTableNames) {
          const tCols = targetColsMap[targetName] || [];
          diffResult[sourceName][targetName] = !compareColumns(sCols, tCols);
        }
      }
      setStructureDiff(diffResult);

      // 初始化选中状态
      if (selectedTables.length === 0) {
        const initialTables: SyncTable[] = sourceTableNames.map(sourceName => ({
          sourceName,
          targetName: targetTableNames.includes(sourceName) ? sourceName : '',
          selected: false,
          syncInsert: true,
          syncUpdate: true,
          syncDelete: true,
        }));
        onSelectedTablesChange(initialTables);
      }
    } catch (error) {
      console.error('加载表失败:', error);
      setTargetTables([]);
    } finally {
      setLoading(false);
    }
  };

  const handleTableSelect = (sourceName: string, checked: boolean) => {
    const updatedTables = selectedTables.map(table =>
      table.sourceName === sourceName ? { ...table, selected: checked } : table
    );
    onSelectedTablesChange(updatedTables);
  };

  const handleTargetTableChange = (sourceName: string, targetName: string) => {
    const next = targetName || '';
    // 同名表存在时不允许置空，拦截清空操作
    if (next === '' && targetTables.includes(sourceName)) return;
    const updatedTables = selectedTables.map(table =>
      table.sourceName === sourceName ? { ...table, targetName: next } : table
    );
    onSelectedTablesChange(updatedTables);
  };

  const handleSelectAll = (checked: boolean) => {
    const updatedTables = selectedTables.map(table => ({ ...table, selected: checked }));
    onSelectedTablesChange(updatedTables);
  };

  const columns = [
    {
      title: (
        <Checkbox
          checked={selectedTables.every(t => t.selected) && selectedTables.length > 0}
          onChange={(e) => handleSelectAll(e.target.checked)}
        />
      ),
      width: 50,
      render: (_: any, record: SyncTable) => (
        <Checkbox
          checked={record.selected}
          onChange={(e) => handleTableSelect(record.sourceName, e.target.checked)}
        />
      ),
    },
    {
      title: '源表',
      dataIndex: 'sourceName',
      key: 'sourceName',
    },
    {
      title: '目标表',
      dataIndex: 'targetName',
      key: 'targetName',
      render: (text: string, record: SyncTable) => {
        const allowEmpty = !targetTables.includes(record.sourceName);
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Select
              value={text || undefined}
              onChange={(value) => handleTargetTableChange(record.sourceName, (value as string) || '')}
              style={{ width: 284 }}
              options={targetTables.map(t => ({ value: t, label: t }))}
              allowClear={allowEmpty}
              showSearch
              placeholder={allowEmpty ? '请选择或置空（目标不存在同名表）' : '请选择目标表'}
              filterOption={(input, option) =>
                (option?.label as string)?.toLowerCase().includes(input.toLowerCase())
              }
            />
            {text && structureDiff[record.sourceName]?.[text] && (
              <span style={{ color: '#ff4d4f', fontSize: 12 }}>
                表结构不一致，请先完成结构同步
              </span>
            )}
            {!text && !allowEmpty && (
              <span style={{ color: '#ff4d4f', fontSize: 12 }}>
                目标库已存在同名表，目标表不能为空
              </span>
            )}
          </div>
        );
      },
    },
  ];

  const hasSelectedTables = selectedTables.some(t => t.selected);

  const hasStructureDiff = selectedTables.some(t =>
    t.selected && t.targetName && structureDiff[t.sourceName]?.[t.targetName]
  );

  const hasInvalidEmpty = selectedTables.some(t =>
    t.selected && !t.targetName && targetTables.includes(t.sourceName)
  );

  return (
    <div className="step_wrap_full">
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ marginRight: 16, fontSize: 16 }}>
            {getConnectionById(source.connectionId)?.name} ({source.databaseName})
          </div>
          <div style={{ marginRight: 16, fontSize: 24 }}>→</div>
          <div style={{ fontSize: 16 }}>
            {getConnectionById(target.connectionId)?.name} ({target.databaseName})
          </div>
        </div>
      </div>

      <Card title="选择要同步的表" className="step_2">
        {loading ? (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 40 }}>
            <Spin />
          </div>
        ) : (
          <Table
            dataSource={selectedTables}
            columns={columns}
            rowKey="sourceName"
            pagination={false}
            style={{ height: 0, minHeight: 500 }}
          />
        )}
      </Card>

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 24 }}>
        <Button onClick={onPrevious}>
          上一步
        </Button>
        <Button
          type="primary"
          onClick={onNext}
          disabled={!hasSelectedTables || hasStructureDiff || hasInvalidEmpty}
        >
          下一步
        </Button>
      </div>
    </div>
  );
};

export default DataSyncStep2;