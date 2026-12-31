import React, { useState, useRef } from 'react';
import { Steps, Button } from 'antd';
import StrucSyncStep1 from './StrucSyncStep1';
import StrucSyncStep2 from './StrucSyncStep2';
import StrucSyncStep3 from './StrucSyncStep3';
import ResizableModal from '../ResizableModal/ResizableModal';
import { createStyles } from 'antd-style';

const useStyle = createStyles(({ css }) => ({
  modal: css`
    .ant-modal-body{
      display: flex;
      flex-direction: column;
      .step_wrap {
        flex: 1;
        display: flex;
        flex-direction: column;
        .step_wrap_full {
          flex: 1;
          display: flex;
          flex-direction: column;
          .ant-card-body {
            flex: 1;
            display: flex;
            flex-direction: column;
            section {
              flex: 1;
            }
            .ant-tabs {
              height: 100%;
              min-height: 320px;
              .ant-tabs-content-holder{
                height: 0;
              }
            }
          }
        }
      }
    }
  `,
  }));

interface StrucSyncModalProps {
  visible: boolean;
  onCancel: () => void;
}

const StrucSyncModal: React.FC<StrucSyncModalProps> = ({ visible, onCancel }) => {
  const [currentStep, setCurrentStep] = useState(0);
  const [source, setSource] = useState({
    connectionId: '',
    databaseName: '',
  });
  const [target, setTarget] = useState({
    connectionId: '',
    databaseName: '',
  });
  const [syncSql, setSyncSql] = useState<string>('');
  const [createTables, setCreateTables] = useState<any[]>([]);
  const [modifyTables, setModifyTables] = useState<any[]>([]);
  const [deleteTables, setDeleteTables] = useState<any[]>([]);
  const [selectedCreateTables, setSelectedCreateTables] = useState<string[]>([]);
  const [selectedModifyTables, setSelectedModifyTables] = useState<string[]>([]);
  const [selectedDeleteTables, setSelectedDeleteTables] = useState<string[]>([]);
  const {styles} = useStyle();
  const [isMaximized, setIsMaximized] = useState(false);
  const [executing, setExecuting] = useState(false);
  const inBackgroundRef = useRef(false);

  const handleSourceChange = (newSource: {
    connectionId: string;
    databaseName: string;
  }) => {
    setSource(newSource);
  };

  const handleTargetChange = (newTarget: {
    connectionId: string;
    databaseName: string;
  }) => {
    setTarget(newTarget);
  };

  const handleSyncSqlChange = (newSyncSql: string) => {
    setSyncSql(newSyncSql);
  };

  const handleNext = () => {
    setCurrentStep(currentStep + 1);
  };

  const handlePrevious = () => {
    setCurrentStep(currentStep - 1);
  };

  const handleComplete = () => {
    // 重置状态
    setCurrentStep(0);
    setSource({ connectionId: '', databaseName: '' });
    setTarget({ connectionId: '', databaseName: '' });
    setSyncSql('');
    setCreateTables([]);
    setModifyTables([]);
    setDeleteTables([]);
    setSelectedCreateTables([]);
    setSelectedModifyTables([]);
    setSelectedDeleteTables([]);
    onCancel();
  };

  const renderStep = () => {
    switch (currentStep) {
      case 0:
        return (
          <StrucSyncStep1
            source={source}
            target={target}
            onSourceChange={handleSourceChange}
            onTargetChange={handleTargetChange}
            onNext={handleNext}
          />
        );
      case 2:
        return (
          <StrucSyncStep3
            isMaximized={isMaximized}
            target={target}
            syncSql={syncSql}
            onPrevious={handlePrevious}
            onComplete={handleComplete}
            executing={executing}
            onExecutingChange={setExecuting}
            inBackgroundRef={inBackgroundRef}
            onRunInBackground={handleRunInBackground}
          />
        );
      default:
        return null;
    }
  };

  // 第 2 步常驻挂载、仅切换显隐：从第 3 步返回时保留此前的比较结果与选择，不重新比较。
  // key 绑定源/目标库，更换数据库时重建，避免沿用上一个库的比较状态
  const renderCompareStep = () => (
    <div style={{ display: currentStep === 1 ? 'contents' : 'none' }}>
      <StrucSyncStep2
        key={`${source.connectionId}|${source.databaseName}|${target.connectionId}|${target.databaseName}`}
        source={source}
        target={target}
        onSyncSqlChange={handleSyncSqlChange}
        onPrevious={handlePrevious}
        onNext={handleNext}
        createTables={createTables}
        setCreateTables={setCreateTables}
        modifyTables={modifyTables}
        setModifyTables={setModifyTables}
        deleteTables={deleteTables}
        setDeleteTables={setDeleteTables}
        selectedCreateTables={selectedCreateTables}
        setSelectedCreateTables={setSelectedCreateTables}
        selectedModifyTables={selectedModifyTables}
        setSelectedModifyTables={setSelectedModifyTables}
        selectedDeleteTables={selectedDeleteTables}
        setSelectedDeleteTables={setSelectedDeleteTables}
      />
    </div>
  );

  const steps = [
    { title: '选择数据库' },
    { title: '比较结构' },
    { title: '执行同步' },
  ];

  const handleRunInBackground = () => {
    inBackgroundRef.current = true;
    onCancel();
  };

  return (
    <ResizableModal
      onMaximizeChange={(isMaximized) => setIsMaximized(isMaximized)}
      className={styles.modal}
      title="结构同步"
      open={visible}
      onCancel={onCancel}
      closable={!executing}
      mask={{ closable: !executing }}
      keyboard={!executing}
      footer={null}
      width={1000}
    >
      <Steps
        current={currentStep}
        items={steps}
        style={{ marginBottom: 12 }}
      />
      {visible && currentStep >= 1 && renderCompareStep()}
      {renderStep()}
    </ResizableModal>
  );
};

export default StrucSyncModal;