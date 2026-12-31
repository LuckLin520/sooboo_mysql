import React, { useState } from 'react';
import { Card, Button, Typography } from 'antd';
import { dbService } from '@/services/MysqlService';
import { modalService } from '@/services/ModalService';
import { notify } from '@/services/NotifyService';
import useRequirePro from '@/hooks/useRequirePro';
import { getConnectionById } from '@/utils/connectionLookup';
import MonacoEditor from '@/components/MonacoEditor';

const { Text } = Typography;

interface DataTransferStep3Props {
  source: {
    connectionId: string;
    databaseName: string;
  };
  target: {
    connectionId: string;
    databaseName: string;
  };
  selectedTables: string[];
  onPrevious: () => void;
  onComplete: () => void;
  isMaximized: boolean;
  executing: boolean;
  onExecutingChange: (executing: boolean) => void;
  inBackgroundRef: React.MutableRefObject<boolean>;
  onRunInBackground: () => void;
}

const DataTransferStep3: React.FC<DataTransferStep3Props> = ({
  source,
  target,
  selectedTables,
  onPrevious,
  onComplete,
  isMaximized,
  executing,
  onExecutingChange,
  inBackgroundRef,
  onRunInBackground,
}) => {
  const [sql, setSql] = useState<string>('');
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState<number>(0);
  const [progressText, setProgressText] = useState<string>('');
  const [success, setSuccess] = useState<boolean | null>(null);
  const { requirePro } = useRequirePro();

  const sameServer = source.connectionId === target.connectionId;

  const generateSql = async () => {
    setGenerating(true);
    try {
      const sourceConnection = getConnectionById(source.connectionId);
      if (!sourceConnection) {
        setSql('-- 数据库连接信息不存在\n');
        return;
      }
      await dbService.ensureDataSource(source.connectionId);

      let generatedSql = '';
      if (!sameServer) {
        generatedSql += `-- 跨数据源传输：源端读取 → 目标端批量写入\n\n`;
      }

      for (const table of selectedTables) {
        generatedSql += `-- 传输表 ${table}\n`;
        generatedSql += `DROP TABLE IF EXISTS \`${target.databaseName}\`.\`${table}\`;\n`;

        try {
          const createTableSqlResult = await dbService.executeRaw(
            source.connectionId,
            `SHOW CREATE TABLE \`${source.databaseName}\`.\`${table}\``
          );
          if (createTableSqlResult && createTableSqlResult.length > 0) {
            const createTableSql = createTableSqlResult[0]['Create Table'];
            let targetCreateTableSql;
            if (createTableSql.includes('CREATE TABLE')) {
              const tableDefinition = createTableSql.replace(/CREATE TABLE.*?\(/, '');
              targetCreateTableSql = `CREATE TABLE \`${target.databaseName}\`.\`${table}\` (${tableDefinition}`;
            } else {
              targetCreateTableSql = createTableSql;
            }
            generatedSql += `${targetCreateTableSql};\n`;
          }
        } catch {
          generatedSql += `-- 获取表 ${table} 结构失败\n`;
        }

        if (sameServer) {
          generatedSql += `INSERT INTO \`${target.databaseName}\`.\`${table}\` SELECT * FROM \`${source.databaseName}\`.\`${table}\`;\n\n`;
        } else {
          generatedSql += `-- INSERT INTO \`${target.databaseName}\`.\`${table}\` (...) VALUES (...);  -- 每批最多1000行\n\n`;
        }
      }
      setSql(generatedSql);
    } catch (error) {
      setSql(`-- 生成SQL预览失败: ${error instanceof Error ? error.message : '未知错误'}\n`);
    } finally {
      setGenerating(false);
    }
  };

  // 执行传输
  const doExecuteTransfer = async () => {
    onExecutingChange(true);
    setProgress(0);
    setProgressText('准备中...');
    setSuccess(null);

    const ctxTableCount = selectedTables.length;
    const ctxSummary = `${source.databaseName} → ${target.databaseName}（${ctxTableCount} 个表）`;

    try {
      // 初始化连接
      const sourceConnection = getConnectionById(source.connectionId);
      const targetConnection = getConnectionById(target.connectionId);

      if (!sourceConnection || !targetConnection) {
        throw new Error('数据库连接信息不存在');
      }

      await dbService.ensureDataSource(source.connectionId);
      await dbService.ensureDataSource(target.connectionId);

      // 预先统计每张表行数，按行数加权进度
      setProgressText('统计行数...');
      const tableRowCounts: Record<string, number> = {};
      for (const table of selectedTables) {
        try {
          const r = await dbService.executeRaw(
            source.connectionId,
            `SELECT COUNT(*) AS c FROM \`${source.databaseName}\`.\`${table}\``
          );
          tableRowCounts[table] = Array.isArray(r) && r[0] ? Number(r[0].c) || 0 : 0;
        } catch {
          tableRowCounts[table] = 0;
        }
      }
      const totalRows = Object.values(tableRowCounts).reduce((s, n) => s + n, 0);
      // 行数为 0 时退化为按表均分
      const useRowWeight = totalRows > 0;
      let doneRows = 0;

      const updateProgress = (tableIndex: number, rowsInTable: number, tableName: string) => {
        if (useRowWeight) {
          const ratio = (doneRows + rowsInTable) / totalRows;
          setProgress(Math.min(100, Math.round(ratio * 100)));
          setProgressText(`${tableIndex + 1}/${ctxTableCount} · ${tableName} · ${doneRows + rowsInTable}/${totalRows} 行`);
        } else {
          setProgress(Math.round(((tableIndex + (rowsInTable > 0 ? 1 : 0)) / ctxTableCount) * 100));
          setProgressText(`${tableIndex + (rowsInTable > 0 ? 1 : 0)}/${ctxTableCount} · ${tableName}`);
        }
      };

      // 执行每个表的传输
      for (let i = 0; i < selectedTables.length; i++) {
        const table = selectedTables[i];
        const tableTotal = tableRowCounts[table] || 0;
        updateProgress(i, 0, table);

        // 1. 获取源表结构
        const createTableSqlResult = await dbService.executeRaw(source.connectionId, `SHOW CREATE TABLE \`${source.databaseName}\`.\`${table}\``);
        if (createTableSqlResult && createTableSqlResult.length > 0) {
          const createTableSql = createTableSqlResult[0]['Create Table'];

          // 2. 构建目标表的创建语句，确保指定目标数据库名
          let targetCreateTableSql;
          if (createTableSql.includes('CREATE TABLE')) {
            const tableDefinition = createTableSql.replace(/CREATE TABLE.*?\(/, '');
            targetCreateTableSql = `CREATE TABLE \`${target.databaseName}\`.\`${table}\` (${tableDefinition}`;
          } else {
            targetCreateTableSql = createTableSql;
          }

          // 3. 先尝试删除目标表（如果存在）
          try {
            await dbService.executeRaw(target.connectionId, `DROP TABLE IF EXISTS \`${target.databaseName}\`.\`${table}\``, undefined, true);
          } catch (dropError) {
            console.warn('删除表失败:', dropError);
          }

          // 4. 创建目标表
          await dbService.executeRaw(target.connectionId, targetCreateTableSql, undefined, true);
        }

        // 5. 数据传输：同库走 INSERT...SELECT 快路径；跨库分批读写
        if (sameServer) {
          const transferSql = `INSERT INTO \`${target.databaseName}\`.\`${table}\` SELECT * FROM \`${source.databaseName}\`.\`${table}\``;
          await dbService.executeRaw(source.connectionId, transferSql, undefined, true);
          doneRows += tableTotal;
          updateProgress(i, 0, table);
        } else {
          const BATCH = 1000;
          let offset = 0;
          let writtenInTable = 0;
          while (true) {
            const rows = await dbService.executeRaw(
              source.connectionId,
              `SELECT * FROM \`${source.databaseName}\`.\`${table}\` LIMIT ${BATCH} OFFSET ${offset}`
            );
            if (!Array.isArray(rows) || rows.length === 0) break;

            const cols = Object.keys(rows[0]);
            const colList = cols.map(c => `\`${c}\``).join(',');
            const placeholders = rows.map(() => `(${cols.map(() => '?').join(',')})`).join(',');
            const values = rows.flatMap((r: any) => cols.map(c => r[c]));

            await dbService.executeRaw(
              target.connectionId,
              `INSERT INTO \`${target.databaseName}\`.\`${table}\` (${colList}) VALUES ${placeholders}`,
              values,
              true
            );

            offset += rows.length;
            writtenInTable += rows.length;
            updateProgress(i, writtenInTable, table);
            if (rows.length < BATCH) break;
          }
          doneRows += writtenInTable;
        }
      }

      setProgress(100);
      setProgressText(`完成 · ${totalRows} 行`);
      setSuccess(true);
      if (inBackgroundRef.current) {
        notify.success({
          message: '数据传输成功',
          description: `${ctxSummary} 已完成`,
          duration: 0,
        });
      } else {
        modalService.success({
          title: '数据传输成功',
          content: `已成功传输 ${selectedTables.length} 个表的数据`,
          onOk: onComplete,
        });
      }
    } catch (error) {
      console.error('数据传输失败:', error);
      setSuccess(false);
      const msg = error instanceof Error ? error.message : '未知错误';
      if (inBackgroundRef.current) {
        notify.error({
          message: '数据传输失败',
          description: `${ctxSummary}：${msg}`,
          duration: 0,
        });
      } else {
        modalService.error({
          title: '数据传输失败',
          content: msg,
        });
      }
    } finally {
      onExecutingChange(false);
    }
  };

  const executeTransfer = () => {
    requirePro('dataTransfer', () => {
      void doExecuteTransfer()
    })
  };

  React.useEffect(() => {
    generateSql();
  }, [source, target, selectedTables]);

  return (
    <div className="step_wrap_full">
      <Card title="SQL预览" className="step_3">
        {/* <div style={{ whiteSpace: 'pre-wrap', fontFamily: 'monospace', fontSize: 14, lineHeight: 1.5, maxHeight: 300, overflow: 'auto', backgroundColor: '#f5f5f5', padding: 16, borderRadius: 4 }}>
          {sql || ''}
        </div> */}
         <MonacoEditor
            key={isMaximized.toString()}
            value={sql || ''}
            language="mysql"
            options={{
              automaticLayout: true,
              readOnly: true, 
              minimap: { enabled: false },
              folding: false,
              scrollBeyondLastLine: false,
              contextmenu: false,
            }}
          />
      </Card>

      <div style={{ marginTop: 12 }}>
        <div style={{ marginBottom: 16 }}>
          <Text>传输进度: {progress}%{progressText ? `  ${progressText}` : ''}</Text>
          <div style={{ width: '100%', height: 8, backgroundColor: '#f0f0f0', borderRadius: 4, marginTop: 8 }}>
            <div
              style={{
                width: `${progress}%`,
                height: '100%',
                backgroundColor: success === true ? '#52c41a' : success === false ? '#ff4d4f' : '#1890ff',
                borderRadius: 4,
                transition: 'width 0.3s ease',
              }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <Button onClick={onPrevious} disabled={executing}>
            上一步
          </Button>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button
              type="primary"
              onClick={executeTransfer}
              loading={executing}
              disabled={executing || generating || selectedTables.length === 0}
            >
              开始
            </Button>
            {executing && (
              <Button onClick={onRunInBackground}>
                后台运行
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default DataTransferStep3;