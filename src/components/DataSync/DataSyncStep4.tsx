import React, { useState, useEffect, useRef } from 'react';
import { Button, Card, Typography } from 'antd';
import { dbService } from '@/services/MysqlService';
import { modalService } from '@/services/ModalService';
import { notify } from '@/services/NotifyService';
import { getConnectionById } from '@/utils/connectionLookup';
import MonacoEditor from '@/components/MonacoEditor';
import { SyncTable, TableCompareResult, SelectedState } from './DataSyncModal';
import useRequirePro from '@/hooks/useRequirePro';

const { Text } = Typography;

interface DataSyncStep4Props {
  source: {
    connectionId: string;
    databaseName: string;
  };
  target: {
    connectionId: string;
    databaseName: string;
  };
  selectedTables: SyncTable[];
  isMaximized: boolean;
  compareResults: TableCompareResult[];
  selectedRows: SelectedState;
  syncSql: string;
  onSyncSqlChange: (sql: string) => void;
  onPrevious: () => void;
  onComplete: () => void;
  executing: boolean;
  onExecutingChange: (executing: boolean) => void;
  inBackgroundRef: React.MutableRefObject<boolean>;
  onRunInBackground: () => void;
}

const DataSyncStep4: React.FC<DataSyncStep4Props> = ({
  source,
  target,
  selectedTables,
  isMaximized,
  compareResults,
  selectedRows,
  syncSql,
  onSyncSqlChange,
  onPrevious,
  onComplete,
  executing,
  onExecutingChange,
  inBackgroundRef,
  onRunInBackground,
}) => {
  const [progress, setProgress] = useState<number>(0);
  const [progressText, setProgressText] = useState<string>('');
  const [success, setSuccess] = useState<boolean | null>(null);
  const { requirePro } = useRequirePro();
  // 缓存生成好的、可逐条执行的 SQL 语句数组。执行时遍历它，而不是用 split(';') 拆字符串——
  // 字符串字面量内部可能含有分号（如 Nacos config_info 的 content 配置文本），split 会把
  // 语句拦腰截断，导致单引号未闭合、MySQL 报语法错误。预览用的 syncSql 字符串仅用于 Monaco 显示。
  const statementsRef = useRef<string[]>([]);

  const escapeValue = (value: any): string => {
    if (value === null || value === undefined) {
      return 'NULL';
    }
    if (typeof value === 'string') {
      // 先转义反斜杠再转义单引号：MySQL 默认把 \ 当转义符，若不处理，含 \ 的值
      // （Windows 路径、正则、JSON 转义等）会让字符串错位。
      return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
    }
    return String(value);
  };

  const generateSql = async () => {
    let sql = '';
    const statements: string[] = [];
    // 去掉 SQL 末尾的分号：每条语句作为数组元素时不带分号，执行时整条发给 MySQL，
    // 避免 split(';') 把字符串字面量内部的分号误判为语句结束符。
    const stripTrailingSemicolon = (s: string) => s.replace(/;\s*$/, '').trim();

    for (const table of selectedTables) {
      if (!table.selected) continue;

      const result = compareResults.find(r => r.sourceTable === table.sourceName);
      if (!result) continue;

      const { targetTable, primaryKey, insertRows, updateRows, deleteRows } = result;

      // 获取当前表的选中状态
      const tableSelected = selectedRows[table.sourceName] || { insert: [], update: [], delete: [] };

      // 如果目标表不存在（需要新建）
      if (!table.targetName) {
        // 生成 INSERT 语句（只对选中的行）
        const selectedInsertRows = insertRows.filter(row => tableSelected.insert.includes(String(row[primaryKey])));

        // 只有当有选中的插入数据时才生成 CREATE TABLE 和 INSERT 语句
        if (selectedInsertRows.length > 0) {
          // 获取源表的创建语句
          const createTableSql = await dbService.getCreateTableSql(source.connectionId, source.databaseName, table.sourceName);
          // 将源数据库名和表名替换为目标数据库名和表名（保持表名一致）
          const newCreateTableSql = createTableSql
            .replace(
              new RegExp(`\`${source.databaseName}\`\\.\`${table.sourceName}\``, 'g'),
              `\`${target.databaseName}\`.\`${table.sourceName}\``
            )
            .replace(
              new RegExp(`CREATE TABLE \`${table.sourceName}\``, 'g'),
              `CREATE TABLE \`${target.databaseName}\`.\`${table.sourceName}\``
            );
          sql += `-- 创建新表 \`${target.databaseName}\`.\`${table.sourceName}\`\n`;
          sql += `${newCreateTableSql};\n\n`;
          statements.push(stripTrailingSemicolon(newCreateTableSql));

          sql += `-- 插入数据到 \`${target.databaseName}\`.\`${table.sourceName}\`\n`;
          const columns = Object.keys(selectedInsertRows[0]).filter(k => !k.startsWith('_'));
          let insertStmt = `INSERT INTO \`${target.databaseName}\`.\`${table.sourceName}\` (${columns.map(c => `\`${c}\``).join(', ')}) VALUES\n`;
          selectedInsertRows.forEach((row, index) => {
            const values = columns.map(col => escapeValue(row[col]));
            insertStmt += `  (${values.join(', ')})${index < selectedInsertRows.length - 1 ? ',' : ''}\n`;
          });
          sql += `${insertStmt};\n\n`;
          statements.push(insertStmt.trim());
        }
      } else {
        // 生成 INSERT 语句（只对选中的行）
        const selectedInsertRows = insertRows.filter(row => tableSelected.insert.includes(String(row[primaryKey])));
        if (selectedInsertRows.length > 0) {
          sql += `-- 插入数据到 ${targetTable}\n`;
          const columns = Object.keys(selectedInsertRows[0]).filter(k => !k.startsWith('_'));
          let insertStmt = `INSERT INTO \`${target.databaseName}\`.\`${targetTable}\` (${columns.map(c => `\`${c}\``).join(', ')}) VALUES\n`;
          selectedInsertRows.forEach((row, index) => {
            const values = columns.map(col => escapeValue(row[col]));
            insertStmt += `  (${values.join(', ')})${index < selectedInsertRows.length - 1 ? ',' : ''}\n`;
          });
          sql += `${insertStmt};\n\n`;
          statements.push(insertStmt.trim());
        }

        // 生成 UPDATE 语句（只对选中的行）
        const selectedUpdateRows = updateRows.filter(row => tableSelected.update.includes(String(row.source[primaryKey])));
        if (selectedUpdateRows.length > 0) {
          sql += `-- 更新 ${targetTable} 数据\n`;
          selectedUpdateRows.forEach(({ source: sourceRow }) => {
            const columns = Object.keys(sourceRow).filter(k => !k.startsWith('_') && k !== primaryKey);
            const setClause = columns.map(col => `\`${col}\` = ${escapeValue(sourceRow[col])}`).join(', ');
            const updateStmt = `UPDATE \`${target.databaseName}\`.\`${targetTable}\` SET ${setClause} WHERE \`${primaryKey}\` = ${escapeValue(sourceRow[primaryKey])}`;
            sql += `${updateStmt};\n`;
            statements.push(updateStmt);
          });
          sql += '\n';
        }

        // 生成 DELETE 语句（只对选中的行）
        const selectedDeleteRows = deleteRows.filter(row => tableSelected.delete.includes(String(row[primaryKey])));
        if (selectedDeleteRows.length > 0) {
          sql += `-- 删除 ${targetTable} 数据\n`;
          selectedDeleteRows.forEach((row, index) => {
            const deleteStmt = `DELETE FROM \`${target.databaseName}\`.\`${targetTable}\` WHERE \`${primaryKey}\` = ${escapeValue(row[primaryKey])}`;
            sql += `${deleteStmt};${index < selectedDeleteRows.length - 1 ? '\n' : ''}`;
            statements.push(deleteStmt);
          });
          sql += '\n\n';
        }
      }
    }

    statementsRef.current = statements;
    onSyncSqlChange(sql);
    return sql;
  };

  const doExecuteSync = async () => {
    onExecutingChange(true);
    setProgress(0);
    setProgressText('准备中...');
    setSuccess(null);

    const ctxTargetDb = target.databaseName;

    try {
      const targetConnection = getConnectionById(target.connectionId);

      if (!targetConnection) {
        throw new Error('数据库连接信息不存在');
      }

      await dbService.ensureDataSource(target.connectionId);

      // 直接遍历生成好的语句数组，不再用 split(';') 拆字符串
      if (statementsRef.current.length === 0) {
        await generateSql();
      }
      const sqlStatements = statementsRef.current.filter(s => s.trim());
      const total = sqlStatements.length;
      let completed = 0;

      const summarize = (sql: string): string => {
        const trimmed = sql.trim().replace(/\s+/g, ' ');
        const m = trimmed.match(/^(INSERT INTO|UPDATE|DELETE FROM|CREATE TABLE|ALTER TABLE|DROP TABLE)\s+`?([\w.]+)`?/i);
        if (m) return `${m[1].toUpperCase()} ${m[2]}`;
        return trimmed.slice(0, 40);
      };

      for (const sql of sqlStatements) {
        if (sql.trim()) {
          setProgressText(`${completed + 1}/${total} · ${summarize(sql)}`);
          await dbService.executeRaw(target.connectionId, sql, undefined, true);
          completed++;
          setProgress(Math.round((completed / total) * 100));
        }
      }

      setProgressText(`完成 · ${total} 条 SQL`);
      setSuccess(true);
      if (inBackgroundRef.current) {
        notify.success({
          message: '数据同步成功',
          description: `${ctxTargetDb} 已同步 ${total} 条 SQL`,
          duration: 0,
        });
      } else {
        modalService.success({
          title: '数据同步成功',
          content: `已成功执行 ${total} 条SQL语句`,
          onOk: onComplete,
        });
      }
    } catch (error) {
      console.error('数据同步失败:', error);
      setSuccess(false);
      const msg = error instanceof Error ? error.message : '未知错误';
      if (inBackgroundRef.current) {
        notify.error({ message: '数据同步失败', description: `${ctxTargetDb}：${msg}`, duration: 0 });
      } else {
        modalService.error({
          title: '数据同步失败',
          content: msg,
        });
      }
    } finally {
      onExecutingChange(false);
    }
  };

  const executeSync = () => {
    requirePro('dataSync', () => {
      void doExecuteSync()
    })
  };

  useEffect(() => {
    const initSql = async () => {
      await generateSql();
    };
    initSql();
  }, [selectedTables, compareResults, selectedRows]);

  return (
    <div className="step_wrap_full">
      <Card title="SQL预览" className="step_4 min-h-[400px]">
        <MonacoEditor
          key={isMaximized.toString()}
          value={syncSql || ''}
          language="mysql"
          options={{
            automaticLayout: true,
            readOnly: true,
            minimap: { enabled: false },
            folding: false,
            scrollBeyondLastLine: false,
            wordWrap: 'off',
            contextmenu: false,
          }}
        />
      </Card>

      <div style={{ marginTop: 12 }}>
        <div style={{ marginBottom: 16 }}>
          <Text>同步进度: {progress}%{progressText ? `  ${progressText}` : ''}</Text>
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
              onClick={executeSync}
              loading={executing}
              disabled={executing || !syncSql}
            >
              开始同步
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

export default DataSyncStep4;