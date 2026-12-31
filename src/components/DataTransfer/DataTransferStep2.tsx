import React, { useState, useEffect } from 'react';
import { Card, Tree, Radio, Button } from 'antd';
import { dbService } from '@/services/MysqlService';
import { useAllConnections } from '@/hooks/useAllConnections';
import { getConnectionById } from '@/utils/connectionLookup';

interface DataTransferStep2Props {
  isMaximized: boolean;
  source: {
    connectionId: string;
    databaseName: string;
  };
  target: {
    connectionId: string;
    databaseName: string;
  };
  selectedTables: string[];
  onSelectedTablesChange: (tables: string[]) => void;
  onPrevious: () => void;
  onNext: () => void;
}

const DataTransferStep2: React.FC<DataTransferStep2Props> = ({
  isMaximized,
  source,
  target,
  selectedTables,
  onSelectedTablesChange,
  onPrevious,
  onNext,
}) => {
  const [tables, setTables] = useState<any[]>([]);
  const [transferMode, setTransferMode] = useState<'auto' | 'advanced'>('auto');
  const allConnections = useAllConnections();

  // 首次进入本步骤（或更换数据库后重建）时重置已选表。
  // 本步骤已改为常驻挂载，步骤间往返不会重新挂载，用户的选择与表清单得以保留
  useEffect(() => {
    onSelectedTablesChange([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (source.connectionId && source.databaseName) {
      loadTables();
    }
  }, [source.connectionId, source.databaseName]);

  const loadTables = async () => {
    try {
      const connection = getConnectionById(source.connectionId);
      if (connection) {
        await dbService.ensureDataSource(source.connectionId);
        const tableList = await dbService.getAllTables(source.connectionId, source.databaseName, allConnections);
        const treeData = [{
          title: '表',
          key: 'TABLES_ROOT',
          expandable: true,
          children: tableList.map(table => ({
            title: table.name,
            key: table.name,
          })),
        }];
        setTables(treeData);
      }
    } catch (error) {
      console.error('加载表失败:', error);
      setTables([]);
    }
  };

  const handleTableSelect = (checked: any) => {
    const selectedKeys = Array.isArray(checked) ? checked : checked.checked;
    onSelectedTablesChange(selectedKeys as string[]);
  };

  // 点击节点名称等同于点击 checkbox：自动级联父子节点
  const handleNodeClick = (_e: any, node: any) => {
    const key = node.key as string;
    const allChildKeys: string[] = tables[0]?.children?.map((c: any) => c.key) || [];

    let next: string[];
    if (key === 'TABLES_ROOT') {
      const allChecked = allChildKeys.length > 0 && allChildKeys.every(k => selectedTables.includes(k));
      next = allChecked ? [] : allChildKeys;
    } else {
      const isChecked = selectedTables.includes(key);
      next = isChecked
        ? selectedTables.filter(k => k !== key)
        : [...selectedTables, key];
    }
    onSelectedTablesChange(next);
  };

  const handleTransferModeChange = (e: any) => {
    setTransferMode(e.target.value);
  };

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

      <div className="step_2">
        <Card title="数据库对象" >
          {tables.length > 0 ? (
            <Tree
              checkable
              treeData={tables}
              checkedKeys={selectedTables}
              defaultExpandAll
              onCheck={handleTableSelect}
              onClick={handleNodeClick}
              style={{ height: isMaximized ? 0 : 300 }}
            />
          ) : null}
        </Card>

        <Card title="传输模式">
          <Radio.Group value={transferMode} onChange={handleTransferModeChange}>
            <Radio value="auto">自动</Radio>
            <Radio value="advanced" disabled>高级</Radio>
          </Radio.Group>
        </Card>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 24 }}>
        <Button onClick={onPrevious}>
          上一步
        </Button>
        <Button 
          type="primary" 
          onClick={onNext}
          disabled={selectedTables.length === 0}
        >
          下一步
        </Button>
      </div>
    </div>
  );
};

export default DataTransferStep2;