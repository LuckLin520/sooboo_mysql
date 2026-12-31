import React, { useState } from 'react';
import { Card, Button, Typography } from 'antd';
import { dbService } from '@/services/MysqlService';
import { modalService } from '@/services/ModalService';
import { notify } from '@/services/NotifyService';
import useRequirePro from '@/hooks/useRequirePro';
import { getConnectionById } from '@/utils/connectionLookup';
import MonacoEditor from '@/components/MonacoEditor';

const { Text } = Typography;

interface StrucSyncStep3Props {
  isMaximized: boolean;
  target: {
    connectionId: string;
    databaseName: string;
  };
  syncSql: string;
  onPrevious: () => void;
  onComplete: () => void;
  executing: boolean;
  onExecutingChange: (executing: boolean) => void;
  inBackgroundRef: React.MutableRefObject<boolean>;
  onRunInBackground: () => void;
}

const StrucSyncStep3: React.FC<StrucSyncStep3Props> = ({
  isMaximized,
  target,
  syncSql,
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

      // 执行SQL语句
      const sqlStatements = syncSql.split(';').filter(sql => sql.trim());
      const total = sqlStatements.length;
      let completed = 0;

      const summarize = (sql: string): string => {
        const trimmed = sql.trim().replace(/\s+/g, ' ');
        const m = trimmed.match(/^(CREATE TABLE|ALTER TABLE|DROP TABLE|CREATE INDEX|DROP INDEX)\s+`?([\w.]+)`?/i);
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
          message: '结构同步成功',
          description: `${ctxTargetDb} 已同步 ${total} 条 SQL`,
          duration: 0,
        });
      } else {
        modalService.success({
          title: '结构同步成功',
          content: `已成功执行 ${total} 条SQL语句`,
          onOk: onComplete,
        });
      }
    } catch (error) {
      console.error('结构同步失败:', error);
      setSuccess(false);
      const msg = error instanceof Error ? error.message : '未知错误';
      if (inBackgroundRef.current) {
        notify.error({ message: '结构同步失败', description: `${ctxTargetDb}：${msg}`, duration: 0 });
      } else {
        modalService.error({
          title: '结构同步失败',
          content: msg,
        });
      }
    } finally {
      onExecutingChange(false);
    }
  };

  const executeSync = () => {
    requirePro('structureSync', () => {
      void doExecuteSync()
    })
  };

  return (
    <div className="step_wrap">
      <Card title="SQL预览" className="step_wrap_full min-h-[400px]">
        {/* <div style={{ whiteSpace: 'pre-wrap', fontFamily: 'monospace', fontSize: 14, lineHeight: 1.5, maxHeight: 300, overflow: 'auto', backgroundColor: '#f5f5f5', padding: 16, borderRadius: 4 }}>
          {syncSql || ''}
        </div> */}
        <MonacoEditor
          key={isMaximized.toString()}
          language="mysql"
          value={syncSql || ''}
          options={{
            readOnly: true,
            automaticLayout: true,
            minimap: { enabled: false },
            folding: false,
            scrollBeyondLastLine: false,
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

export default StrucSyncStep3;