import React, { useState, useEffect } from 'react';
import { Button, Card, Divider } from 'antd';
import DatabaseSelect from '../DatabaseSelect';
import { dbService } from '@/services/MysqlService';
import { getConnectionById } from '@/utils/connectionLookup';

interface DataTransferStep1Props {
  source: {
    connectionId: string;
    databaseName: string;
  };
  target: {
    connectionId: string;
    databaseName: string;
  };
  onSourceChange: (source: {
    connectionId: string;
    databaseName: string;
  }) => void;
  onTargetChange: (target: {
    connectionId: string;
    databaseName: string;
  }) => void;
  onNext: () => void;
}

const DataTransferStep1: React.FC<DataTransferStep1Props> = ({
  source,
  target,
  onSourceChange,
  onTargetChange,
  onNext,
}) => {
  const [sourceInfo, setSourceInfo] = useState<any>(null);
  const [targetInfo, setTargetInfo] = useState<any>(null);

  useEffect(() => {
    if (source.connectionId && source.databaseName) {
      loadDatabaseInfo(source.connectionId, source.databaseName, setSourceInfo);
    } else {
      setSourceInfo(null);
    }
  }, [source.connectionId, source.databaseName]);

  useEffect(() => {
    if (target.connectionId && target.databaseName) {
      loadDatabaseInfo(target.connectionId, target.databaseName, setTargetInfo);
    } else {
      setTargetInfo(null);
    }
  }, [target.connectionId, target.databaseName]);

  const loadDatabaseInfo = async (
    connectionId: string,
    _databaseName: string,
    setInfo: (info: any) => void
  ) => {
    try {
      // 本地 / 云端统一查找，云端数据源也能取到连接信息
      const connection = getConnectionById(connectionId);
      if (connection) {
        await dbService.ensureDataSource(connectionId);
        const serverInfo = await dbService.getServerInfo(connectionId);
        setInfo({
          ...connection,
          serverVersion: serverInfo?.version || '',
        });
      }
    } catch (error) {
      console.error('加载数据库信息失败:', error);
      setInfo(null);
    }
  };

  const renderInfo = (info: any) => {
    return (
      <div>
        <div>连接类型: {info?.type || '-'}</div>
        <div>连接名称: {info?.name || '-'}</div>
        <div>主机: {info?.host || '-'}</div>
        <div>端口: {info?.port || '-'}</div>
        <div>服务器版本: {info?.serverVersion || '-'}</div>
      </div>
    );
  };

  return (
    <div className="step_wrap_full">
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ marginRight: 16 }}>
            <div style={{ textAlign: 'center', marginBottom: 8 }}>源</div>
            <div style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#52c41a', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white' }}>
              <span>DB</span>
            </div>
          </div>
          <div style={{ marginRight: 16, fontSize: 24 }}>→</div>
          <div>
            <div style={{ textAlign: 'center', marginBottom: 8 }}>目标</div>
            <div style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#1890ff', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white' }}>
              <span>DB</span>
            </div>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 24, flex: 1 }}>
        <Card title="源" style={{ flex: 1 }}>
          <DatabaseSelect
            label=""
            value={source}
            onChange={onSourceChange}
          />
          <Divider style={{ margin: '16px 0' }} />
          <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 8 }}>信息</div>
          {renderInfo(sourceInfo)}
        </Card>

        <Card title="目标" style={{ flex: 1 }}>
          <DatabaseSelect
            label=""
            value={target}
            onChange={onTargetChange}
          />
          <Divider style={{ margin: '16px 0' }} />
          <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 8 }}>信息</div>
          {renderInfo(targetInfo)}
        </Card>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 24 }}>
        <Button
          onClick={onNext}
          disabled={!source.connectionId || !source.databaseName || !target.connectionId || !target.databaseName}
        >
          下一步
        </Button>
      </div>
    </div>
  );
};

export default DataTransferStep1;