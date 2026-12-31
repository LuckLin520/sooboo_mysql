import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Button, Card, Table, Checkbox, Select, Spin, Alert, Pagination } from 'antd';
import { dbService } from '@/services/MysqlService';
import { getConnectionById } from '@/utils/connectionLookup';
import { SyncTable, TableCompareResult } from './DataSyncModal';
import VirtualGrid from '../VirtualEditableTable/VirtualGrid';
import type { InternalColumn } from '../VirtualEditableTable/types';
import { showOverflowTitle } from '@/utils/overflowTitle';

interface DataSyncStep3Props {
  /** 是否正处于本步骤：常驻挂载下用于避免隐藏期间触发对比 */
  active: boolean;
  isMaximized: boolean;
  source: {
    connectionId: string;
    databaseName: string;
  };
  target: {
    connectionId: string;
    databaseName: string;
  };
  selectedTables: SyncTable[];
  compareResults: TableCompareResult[];
  selectedRows: SelectedState;
  onCompareResultsChange: (results: TableCompareResult[]) => void;
  onSelectedRowsChange: (rows: SelectedState) => void;
  onPrevious: () => void;
  onNext: () => void;
}

interface SelectedState {
  [tableName: string]: {
    insert: string[];
    update: string[];
    delete: string[];
  };
}

type CompareType = 'all' | 'insert' | 'update' | 'delete' | 'same';

const DataSyncStep3: React.FC<DataSyncStep3Props> = ({
  active,
  isMaximized,
  source,
  target,
  selectedTables,
  compareResults,
  selectedRows,
  onCompareResultsChange,
  onSelectedRowsChange,
  onPrevious,
  onNext,
}) => {
  const [loading, setLoading] = useState(false);
  const [progressText, setProgressText] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [selectedTable, setSelectedTable] = useState<string>('');
  const [compareType, setCompareType] = useState<CompareType>('all');
  const abortedRef = useRef(false);
  const [columnWidthOverrides, setColumnWidthOverrides] = useState<Record<string, number>>({});
  const [detailPage, setDetailPage] = useState(1);
  const [detailPageSize, setDetailPageSize] = useState(500);

  useEffect(() => {
    // 未展示本步骤时不比对：常驻挂载下，用户在上一步改选择不应立刻触发对比
    if (!active) return;
    if (selectedTables.length > 0 && compareResults.length === 0) {
      compareData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTables, active]);

  useEffect(() => {
    if (compareResults.length > 0 && !selectedTable) {
      setSelectedTable(compareResults[0].sourceTable);
    }
  }, [compareResults]);

  // 切换表或过滤类型时重置分页与滚动位置（VirtualGrid 通过 key 重置）
  useEffect(() => {
    setDetailPage(1);
  }, [selectedTable, compareType]);

  const handleColumnWidthChange = useCallback((field: string, width: number) => {
    setColumnWidthOverrides(prev => ({ ...prev, [field]: width }));
  }, []);

  const getPrimaryKey = async (connectionId: string, databaseName: string, tableName: string): Promise<string> => {
    const columns = await dbService.executeRaw(connectionId, `SHOW KEYS FROM \`${databaseName}\`.\`${tableName}\``);
    const primaryKeyRow = columns.find((col: any) => col.Key_name === 'PRIMARY');
    return primaryKeyRow?.Column_name || 'id';
  };

  const compareData = async () => {
    setLoading(true);
    setError('');
    setProgressText('准备中...');
    abortedRef.current = false;
    try {
      const sourceConnection = getConnectionById(source.connectionId);
      const targetConnection = getConnectionById(target.connectionId);

      if (!sourceConnection || !targetConnection) {
        throw new Error('数据库连接信息不存在');
      }

      await dbService.ensureDataSource(source.connectionId);
      await dbService.ensureDataSource(target.connectionId);

      const enabledTables = selectedTables.filter(t => t.selected);
      const totalTables = enabledTables.length;
      const BATCH = 5000;

      // 分批拉取，每拉一批让出主线程一次，避免 UI 卡死
      const loadAllRows = async (
        connId: string,
        dbName: string,
        tableName: string,
        side: 'source' | 'target',
        tableIndex: number,
        countHint: number,
      ): Promise<any[]> => {
        const all: any[] = [];
        let offset = 0;
        while (true) {
          if (abortedRef.current) throw new Error('__ABORTED__');
          const rows = await dbService.executeRaw(
            connId,
            `SELECT * FROM \`${dbName}\`.\`${tableName}\` LIMIT ${BATCH} OFFSET ${offset}`
          );
          if (!Array.isArray(rows) || rows.length === 0) break;
          all.push(...rows);
          offset += rows.length;
          const sideLabel = side === 'source' ? '源' : '目标';
          setProgressText(
            `${tableIndex + 1}/${totalTables} · ${tableName} · 加载${sideLabel}表 ${all.length}${countHint ? '/' + countHint : ''} 行`
          );
          // 让 React 有机会刷新 UI
          await new Promise(r => setTimeout(r, 0));
          if (rows.length < BATCH) break;
        }
        return all;
      };

      const results: TableCompareResult[] = [];

      for (let i = 0; i < enabledTables.length; i++) {
        if (abortedRef.current) throw new Error('__ABORTED__');
        const table = enabledTables[i];

        setProgressText(`${i + 1}/${totalTables} · ${table.sourceName} · 读取主键`);
        const primaryKey = await getPrimaryKey(source.connectionId, source.databaseName, table.sourceName);

        // 预先 COUNT，进度数字才有分母
        let sourceCount = 0;
        let targetCount = 0;
        try {
          const r = await dbService.executeRaw(source.connectionId, `SELECT COUNT(*) AS c FROM \`${source.databaseName}\`.\`${table.sourceName}\``);
          sourceCount = Array.isArray(r) && r[0] ? Number(r[0].c) || 0 : 0;
        } catch {}
        if (table.targetName) {
          try {
            const r = await dbService.executeRaw(target.connectionId, `SELECT COUNT(*) AS c FROM \`${target.databaseName}\`.\`${table.targetName}\``);
            targetCount = Array.isArray(r) && r[0] ? Number(r[0].c) || 0 : 0;
          } catch {}
        }

        // 分批拉源表
        const sourceData = await loadAllRows(source.connectionId, source.databaseName, table.sourceName, 'source', i, sourceCount);

        const insertRows: any[] = [];
        const updateRows: { source: any; target: any }[] = [];
        const deleteRows: any[] = [];
        const sameRows: any[] = [];

        if (!table.targetName) {
          insertRows.push(...sourceData);
        } else {
          // 分批拉目标表
          const targetData = await loadAllRows(target.connectionId, target.databaseName, table.targetName, 'target', i, targetCount);

          setProgressText(`${i + 1}/${totalTables} · ${table.sourceName} · 对比中...`);
          await new Promise(r => setTimeout(r, 0));

          const sourceMap = new Map<string, any>();
          const targetMap = new Map<string, any>();

          sourceData.forEach((row: any) => {
            sourceMap.set(String(row[primaryKey]), row);
          });
          targetData.forEach((row: any) => {
            targetMap.set(String(row[primaryKey]), row);
          });

          sourceMap.forEach((sourceRow, key) => {
            if (!targetMap.has(key)) {
              insertRows.push(sourceRow);
            } else {
              const targetRow = targetMap.get(key);
              // 小表快路径：JSON.stringify 列序敏感，大表建议逐字段 String 比对并产出 changedFields 供 renderCell 精确高亮
              const isSame = JSON.stringify(sourceRow) === JSON.stringify(targetRow);
              if (isSame) {
                sameRows.push(sourceRow);
              } else {
                updateRows.push({ source: sourceRow, target: targetRow });
              }
            }
          });

          targetMap.forEach((targetRow, key) => {
            if (!sourceMap.has(key)) {
              deleteRows.push(targetRow);
            }
          });
        }

        results.push({
          sourceTable: table.sourceName,
          targetTable: table.targetName || table.sourceName,
          insertCount: insertRows.length,
          updateCount: updateRows.length,
          deleteCount: deleteRows.length,
          sameCount: sameRows.length,
          insertRows,
          updateRows,
          deleteRows,
          sameRows,
          primaryKey,
        });
      }

      setProgressText('完成');
      onCompareResultsChange(results);
      // 初始化选中行状态（默认全部选中）
      const initialSelectedRows: SelectedState = {};
      results.forEach(result => {
        initialSelectedRows[result.sourceTable] = {
          insert: result.insertRows.map(r => String(r[result.primaryKey])),
          update: result.updateRows.map(r => String(r.source[result.primaryKey])),
          delete: result.deleteRows.map(r => String(r[result.primaryKey])),
        };
      });
      onSelectedRowsChange(initialSelectedRows);

      // 默认选中第一个表
      if (results.length > 0) {
        setSelectedTable(results[0].sourceTable);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : '未知错误';
      if (msg === '__ABORTED__') {
        setError('已取消');
      } else {
        console.error('数据对比失败:', error);
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = () => {
    abortedRef.current = true;
  };

  const handleRowSelect = (tableName: string, rowKey: string, rowType: string, checked: boolean) => {
    const currentTable = selectedRows[tableName] || { insert: [], update: [], delete: [] };
    const currentType = currentTable[rowType as keyof typeof currentTable] || [];
    
    let updatedType;
    if (checked) {
      updatedType = [...currentType, rowKey];
    } else {
      updatedType = currentType.filter(k => k !== rowKey);
    }
    
    onSelectedRowsChange({
      ...selectedRows,
      [tableName]: {
        ...currentTable,
        [rowType]: updatedType,
      },
    });
  };

  const handleSelectAllRows = (tableName: string, checked: boolean, _rows: any[], type: string) => {
    const result = compareResults.find(r => r.sourceTable === tableName);
    if (!result) return;
    
    const currentTable = selectedRows[tableName] || { insert: [], update: [], delete: [] };
    let keys: string[] = [];
    
    if (type === 'insert') {
      keys = result.insertRows.map(r => String(r[result.primaryKey]));
    } else if (type === 'update') {
      keys = result.updateRows.map(r => String(r.source[result.primaryKey]));
    } else if (type === 'delete') {
      keys = result.deleteRows.map(r => String(r[result.primaryKey]));
    } else if (type === 'all') {
      // 全选时同时选中所有类型
      onSelectedRowsChange({
        ...selectedRows,
        [tableName]: {
          insert: checked ? result.insertRows.map(r => String(r[result.primaryKey])) : [],
          update: checked ? result.updateRows.map(r => String(r.source[result.primaryKey])) : [],
          delete: checked ? result.deleteRows.map(r => String(r[result.primaryKey])) : [],
        },
      });
      return;
    }
    
    onSelectedRowsChange({
      ...selectedRows,
      [tableName]: {
        ...currentTable,
        [type]: checked ? keys : [],
      },
    });
  };

  const handleTypeToggle = (tableName: string, type: 'insert' | 'update' | 'delete', checked: boolean) => {
    const result = compareResults.find(r => r.sourceTable === tableName);
    if (!result) return;
    
    const currentTable = selectedRows[tableName] || { insert: [], update: [], delete: [] };
    let keys: string[] = [];
    
    if (type === 'insert') {
      keys = result.insertRows.map(r => String(r[result.primaryKey]));
    } else if (type === 'update') {
      keys = result.updateRows.map(r => String(r.source[result.primaryKey]));
    } else if (type === 'delete') {
      keys = result.deleteRows.map(r => String(r[result.primaryKey]));
    }
    
    onSelectedRowsChange({
      ...selectedRows,
      [tableName]: {
        ...currentTable,
        [type]: checked ? keys : [],
      },
    });
    
    // 如果点击的类型和当前显示类型一致，刷新显示
    if (type === compareType || compareType === 'all') {
      setSelectedTable(tableName);
    }
  };

  const getSelectedStatus = (tableName: string, type: 'insert' | 'update' | 'delete', total: number): 'checked' | 'indeterminate' | 'unchecked' => {
    const currentTable = selectedRows[tableName];
    if (!currentTable) return 'unchecked';
    
    const selected = currentTable[type] || [];
    if (selected.length === 0) return 'unchecked';
    if (selected.length === total) return 'checked';
    return 'indeterminate';
  };

  const hasAnySelected = (): boolean => {
    for (const tableName of Object.keys(selectedRows)) {
      const table = selectedRows[tableName];
      if (table.insert.length > 0 || table.update.length > 0 || table.delete.length > 0) {
        return true;
      }
    }
    return false;
  };

  // ---- 数据详情：基于 VirtualGrid 的行列双向虚拟滚动，万行不卡 ----
  const currentResult = useMemo(
    () => compareResults.find(r => r.sourceTable === selectedTable),
    [compareResults, selectedTable],
  );

  // displayData 仅依赖对比结果与当前表/类型，不依赖选中态 → 切换勾选不会重建
  const displayData = useMemo(() => {
    if (!currentResult) return [];
    const { insertRows, updateRows, deleteRows, sameRows } = currentResult;
    switch (compareType) {
      case 'insert':
        return insertRows.map((row: any) => ({ ...row, _type: 'insert' }));
      case 'update':
        return updateRows.map((row: any) => ({ ...row.source, _type: 'update', _target: row.target }));
      case 'delete':
        return deleteRows.map((row: any) => ({ ...row, _type: 'delete' }));
      case 'same':
        return sameRows.map((row: any) => ({ ...row, _type: 'same' }));
      default: {
        const ins = insertRows.map((row: any) => ({ ...row, _type: 'insert' }));
        const upd = updateRows.map((row: any) => ({ ...row.source, _type: 'update', _target: row.target }));
        const del = deleteRows.map((row: any) => ({ ...row, _type: 'delete' }));
        return [...ins, ...upd, ...del];
      }
    }
  }, [currentResult, compareType]);

  // 前端分片：VirtualGrid 仍做行列虚拟，分页防止一次性喂入数万行导致首帧/measure 开销
  const pagedData = useMemo(() => {
    if (displayData.length <= detailPageSize) return displayData;
    const start = (detailPage - 1) * detailPageSize;
    return displayData.slice(start, start + detailPageSize);
  }, [displayData, detailPage, detailPageSize]);

  // InternalColumn 工厂：VirtualGrid 自定义渲染路径只需 key/field/title/width
  const makeColumn = (field: string, title: string, width: number): InternalColumn => ({
    key: field,
    field,
    title,
    width,
    editable: false,
    columnType: '',
    nullable: true,
    autoFillable: false,
  });

  const internalColumns: InternalColumn[] = useMemo(() => {
    if (displayData.length === 0) return [];
    const fields = Object.keys(displayData[0]).filter(k => !k.startsWith('_'));
    return [makeColumn('_seq', '#', 40), makeColumn('_type', '类型', 50), ...fields.map(f => makeColumn(f, f, 130))];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayData]);

  // 选中态转 Set，行勾选查询 O(1)
  const selectedKeySets = useMemo(() => {
    const t = selectedRows[selectedTable] || { insert: [], update: [], delete: [] };
    return {
      insert: new Set(t.insert),
      update: new Set(t.update),
      delete: new Set(t.delete),
    };
  }, [selectedRows, selectedTable]);

  const displayTotal = displayData.length;
  const selectedDisplayCount = useMemo(() => {
    if (compareType === 'same') return 0;
    if (compareType === 'all') {
      return selectedKeySets.insert.size + selectedKeySets.update.size + selectedKeySets.delete.size;
    }
    return selectedKeySets[compareType].size;
  }, [compareType, selectedKeySets]);

  const renderCell = useCallback((record: any, col: InternalColumn, rowIndex: number) => {
    if (col.field === '_seq') {
      const globalIndex = (detailPage - 1) * detailPageSize + rowIndex + 1;
      return (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <span style={{ color: 'var(--ant-color-text-secondary)', fontSize: 12 }}>{globalIndex}</span>
        </div>
      );
    }
    if (col.field === '_type') {
      const colors: Record<string, string> = { insert: '#52c41a', update: '#1890ff', delete: '#ff4d4f', same: '#999' };
      const labels: Record<string, string> = { insert: '插入', update: '更新', delete: '删除', same: '相同' };
      return (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <span style={{ color: colors[record._type] || '#999', fontSize: 12 }}>{labels[record._type] || record._type}</span>
        </div>
      );
    }
    const key = col.field;
    const text = record[key];
    if (record._type === 'update' && record._target) {
      const oldValue = record._target[key];
      const isChanged = String(oldValue) !== String(text);
      if (isChanged) {
        return (
          <div style={{ width: '100%', height: '100%', padding: '2px 6px', overflow: 'hidden' }}>
            <div
              onMouseEnter={showOverflowTitle}
              style={{ textDecoration: 'line-through', color: '#ff4d4f', fontSize: 11, lineHeight: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              <span style={{ marginRight: 4 }}>[-]</span>{oldValue !== undefined && oldValue !== null ? oldValue : 'null'}
            </div>
            <div
              onMouseEnter={showOverflowTitle}
              style={{ color: '#52c41a', fontSize: 11, lineHeight: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              <span style={{ marginRight: 4 }}>[+]</span>{text !== undefined && text !== null ? text : 'null'}
            </div>
          </div>
        );
      }
      return (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', padding: '0 6px' }}>
          <span
            onMouseEnter={showOverflowTitle}
            style={{ color: '#999', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {text}
          </span>
        </div>
      );
    }
    const isNull = text === null || text === undefined;
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', padding: '0 6px', overflow: 'hidden' }}>
        <span
          onMouseEnter={showOverflowTitle}
          style={{ color: isNull ? '#999' : undefined, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {isNull ? 'NULL' : String(text)}
        </span>
      </div>
    );
  }, [detailPage, detailPageSize]);

  const renderLeadingHeader = useCallback(() => {
    if (compareType === 'same') return null;
    const checked = displayTotal > 0 && selectedDisplayCount === displayTotal;
    const indeterminate = selectedDisplayCount > 0 && selectedDisplayCount < displayTotal;
    return (
      <Checkbox
        checked={checked}
        indeterminate={indeterminate}
        onChange={e => handleSelectAllRows(selectedTable, e.target.checked, displayData, compareType)}
      />
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareType, displayTotal, selectedDisplayCount, displayData, selectedTable]);

  const renderLeadingCell = useCallback((record: any) => {
    if (compareType === 'same' || !currentResult) return null;
    const rowType = record._type as 'insert' | 'update' | 'delete';
    const key = String(record[currentResult.primaryKey]);
    const isSelected = selectedKeySets[rowType]?.has(key) ?? false;
    return (
      <Checkbox
        checked={isSelected}
        onChange={e => handleRowSelect(selectedTable, key, rowType, e.target.checked)}
      />
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareType, currentResult, selectedKeySets, selectedTable]);

  const tableColumns = [
    {
      title: '源表',
      dataIndex: 'sourceTable',
      key: 'sourceTable',
    },
    {
      title: '目标表',
      dataIndex: 'targetTable',
      key: 'targetTable',
    },
    {
      title: '插入',
      dataIndex: 'insertCount',
      key: 'insertCount',
      width: 80,
      render: (count: number, record: TableCompareResult) => {
        const status = getSelectedStatus(record.sourceTable, 'insert', count);
        return (
          <Checkbox
            checked={status === 'checked'}
            indeterminate={status === 'indeterminate'}
            disabled={count === 0}
            onChange={(e) => {
              handleTypeToggle(record.sourceTable, 'insert', e.target.checked);
              if (e.target.checked && count > 0) {
                setSelectedTable(record.sourceTable);
                setCompareType('insert');
              }
            }}
          >
            {count}
          </Checkbox>
        );
      },
    },
    {
      title: '更新',
      dataIndex: 'updateCount',
      key: 'updateCount',
      width: 80,
      render: (count: number, record: TableCompareResult) => {
        const status = getSelectedStatus(record.sourceTable, 'update', count);
        return (
          <Checkbox
            checked={status === 'checked'}
            indeterminate={status === 'indeterminate'}
            disabled={count === 0}
            onChange={(e) => {
              handleTypeToggle(record.sourceTable, 'update', e.target.checked);
              if (e.target.checked && count > 0) {
                setSelectedTable(record.sourceTable);
                setCompareType('update');
              }
            }}
          >
            {count}
          </Checkbox>
        );
      },
    },
    {
      title: '删除',
      dataIndex: 'deleteCount',
      key: 'deleteCount',
      width: 80,
      render: (count: number, record: TableCompareResult) => {
        const status = getSelectedStatus(record.sourceTable, 'delete', count);
        return (
          <Checkbox
            checked={status === 'checked'}
            indeterminate={status === 'indeterminate'}
            disabled={count === 0}
            onChange={(e) => {
              handleTypeToggle(record.sourceTable, 'delete', e.target.checked);
              if (e.target.checked && count > 0) {
                setSelectedTable(record.sourceTable);
                setCompareType('delete');
              }
            }}
          >
            {count}
          </Checkbox>
        );
      },
    },
    {
      title: '相同',
      dataIndex: 'sameCount',
      key: 'sameCount',
      width: 80,
      render: (count: number) => count,
    },
  ];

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

      {error && (
        <Alert
          title="错误"
          description={error}
          type="error"
          style={{ marginBottom: 24 }}
        />
      )}

      <div className="step_3">
        <Card title="表对比结果">
          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: 40, gap: 16 }}>
              <Spin />
              <div style={{ color: '#666' }}>{progressText || '正在对比...'}</div>
              <Button size="small" onClick={handleCancel}>取消</Button>
            </div>
          ) : (
            <Table
              dataSource={compareResults}
              columns={tableColumns}
              rowKey="sourceTable"
              pagination={false}
              scroll={{ y: 160 }}
              onRow={(record) => ({
                onClick: () => {
                  setSelectedTable(record.sourceTable);
                  setCompareType('all');
                },
                style: { cursor: 'pointer', backgroundColor: selectedTable === record.sourceTable ? '#e6f7ff' : 'white' },
              })}
            />
          )}
        </Card>

        <Card title="数据详情" className="mainCard">
          <div style={{ marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <Select
              value={compareType}
              onChange={(value) => setCompareType(value as CompareType)}
              style={{ width: 150 }}
              size="small"
              options={[
                { value: 'all', label: '全部' },
                { value: 'insert', label: '插入' },
                { value: 'update', label: '更新' },
                { value: 'delete', label: '删除' },
                { value: 'same', label: '相同' },
              ]}
            />
            {displayData.length > 0 && (
              <span style={{ fontSize: 12, color: '#999', whiteSpace: 'nowrap' }}>
                共 {displayData.length} 条
                {displayData.length > detailPageSize ? ` · 本页 ${pagedData.length} 条 · 第 ${detailPage}/${Math.ceil(displayData.length / detailPageSize)} 页` : ''}
                {compareType !== 'same' && displayData.length > 0 ? ` · 已选 ${selectedDisplayCount}/${displayData.length}` : ''}
              </span>
            )}
          </div>
          {displayData.length > 0 ? (
            <>
              <div style={isMaximized ? { flex: 1, minHeight: 240, height: 0, display: 'flex', flexDirection: 'column' } : { height: 360, display: 'flex', flexDirection: 'column' }}>
                <style>{`.data-sync-detail-grid .vg-leading-cell { background: #fafafa; }`}</style>
                <VirtualGrid
                  key={`${selectedTable}::${compareType}`}
                  className="data-sync-detail-grid"
                  columns={internalColumns}
                  data={pagedData}
                  rowHeight={28}
                  headerHeight={30}
                  leadingColumnWidth={compareType === 'same' ? 0 : 32}
                  columnWidthOverrides={columnWidthOverrides}
                  onColumnWidthChange={handleColumnWidthChange}
                  renderLeadingHeader={renderLeadingHeader}
                  renderLeadingCell={renderLeadingCell}
                  renderCell={renderCell}
                />
              </div>
              {displayData.length > detailPageSize && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                  <Pagination
                    size="small"
                    current={detailPage}
                    pageSize={detailPageSize}
                    total={displayData.length}
                    showSizeChanger
                    pageSizeOptions={['100', '500', '1000']}
                    showTotal={t => `共 ${t} 条`}
                    onChange={(p, ps) => {
                      setDetailPage(p);
                      setDetailPageSize(ps);
                    }}
                  />
                </div>
              )}
            </>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', ...(isMaximized ? { flex: 1, minHeight: 240 } : { height: 360 }), color: '#999' }}>
              暂无数据
            </div>
          )}
        </Card>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 24 }}>
        <Button onClick={onPrevious} disabled={loading}>
          上一步
        </Button>
        <div style={{ display: 'flex', gap: 12 }}>
          <Button onClick={compareData} loading={loading} disabled={loading}>
            重新比较
          </Button>
          <Button
            type="primary"
            onClick={onNext}
            disabled={loading || compareResults.length === 0 || !hasAnySelected()}
          >
            下一步
          </Button>
        </div>
      </div>
    </div>
  );
};

export default DataSyncStep3;