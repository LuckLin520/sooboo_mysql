import React, { useState, useRef } from 'react';
import { Steps, Button } from 'antd';
import DataTransferStep1 from './DataTransferStep1';
import DataTransferStep2 from './DataTransferStep2';
import DataTransferStep3 from './DataTransferStep3';
import ResizableModal from '../ResizableModal/ResizableModal';
import { createStyles } from 'antd-style';

const useStyle = createStyles(({ css }) => ({
  modal: css`
    .ant-modal-body{
      display: flex;
      flex-direction: column;
      .step_wrap_full {
        flex: 1;
        display: flex;
        flex-direction: column;
        height: 0;
        .step_2 {
          flex: 1;
          display: flex;
          .ant-card {
            flex: 1;
            display: flex;
            flex-direction: column;
            .ant-card-body {
              flex: 1;
              display: flex;
              flex-direction: column;
              overflow: auto;
            }
          }
        }
        .step_3 {
          flex: 1;
          display: flex;
          flex-direction: column;
          .ant-card-body {
            flex: 1;
            display: flex;
            flex-direction: column;
            overflow: auto;
            min-height: 400px;
            section {
              flex: 1;
            }
          }
        }
      }
    }
  `,
  }));
interface DataTransferModalProps {
  visible: boolean;
  onCancel: () => void;
}

const DataTransferModal: React.FC<DataTransferModalProps> = ({ visible, onCancel }) => {
  const [currentStep, setCurrentStep] = useState(0);
  const [source, setSource] = useState({
    connectionId: '',
    databaseName: '',
  });
  const [target, setTarget] = useState({
    connectionId: '',
    databaseName: '',
  });
  const [selectedTables, setSelectedTables] = useState<string[]>([]);
  const [isMaximized, setIsMaximized] = useState(false);
  const [executing, setExecuting] = useState(false);
  // 是否已进入过第 2 步（选择对象）：该步骤常驻挂载，进入前不挂载以免提前拉取表清单
  const [inTransferFlow, setInTransferFlow] = useState(false);
  const inBackgroundRef = useRef(false);
  const {styles} = useStyle();


  // 更换数据库：之前库上选中的对象全部作废，重新进入选择对象步骤
  const resetForNewDatabase = () => {
    setInTransferFlow(false);
    setSelectedTables([]);
  };

  const handleSourceChange = (newSource: {
    connectionId: string;
    databaseName: string;
  }) => {
    if (
      newSource.connectionId !== source.connectionId ||
      newSource.databaseName !== source.databaseName
    ) {
      resetForNewDatabase();
    }
    setSource(newSource);
  };

  const handleTargetChange = (newTarget: {
    connectionId: string;
    databaseName: string;
  }) => {
    if (
      newTarget.connectionId !== target.connectionId ||
      newTarget.databaseName !== target.databaseName
    ) {
      resetForNewDatabase();
    }
    setTarget(newTarget);
  };

  const handleSelectedTablesChange = (tables: string[]) => {
    setSelectedTables(tables.filter(t => t !== 'TABLES_ROOT'));
  };

  const handleNext = () => {
    const nextStep = currentStep + 1;
    setCurrentStep(nextStep);
    if (nextStep >= 1) {
      setInTransferFlow(true);
    }
  };

  const handlePrevious = () => {
    // 仅回退步骤：保留已选对象，返回后不重新拉取表清单
    setCurrentStep(currentStep - 1);
  };

  const handleComplete = () => {
    onCancel();
  };

  const renderStep = () => {
    switch (currentStep) {
      case 0:
        return (
          <DataTransferStep1
            source={source}
            target={target}
            onSourceChange={handleSourceChange}
            onTargetChange={handleTargetChange}
            onNext={handleNext}
          />
        );
      case 2:
        return (
          <DataTransferStep3
            source={source}
            target={target}
            selectedTables={selectedTables}
            onPrevious={handlePrevious}
            onComplete={handleComplete}
            isMaximized={isMaximized}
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

  // 第 2 步常驻挂载、仅切换显隐：从第 3 步返回时保留已选对象与表清单，不重新加载
  const renderSelectStep = () => (
    <div style={{ display: currentStep === 1 ? 'contents' : 'none' }}>
      <DataTransferStep2
        isMaximized={isMaximized}
        source={source}
        target={target}
        selectedTables={selectedTables}
        onSelectedTablesChange={handleSelectedTablesChange}
        onPrevious={handlePrevious}
        onNext={handleNext}
      />
    </div>
  );

  const steps = [
    { title: '选择数据库' },
    { title: '选择对象' },
    { title: '执行传输' },
  ];

  const handleRunInBackground = () => {
    inBackgroundRef.current = true;
    onCancel();
  };

  return (
    <ResizableModal
      className={styles.modal}
      onMaximizeChange={(isMaximized) => setIsMaximized(isMaximized)}
      title="数据传输"
      open={visible}
      onCancel={onCancel}
      closable={!executing}
      mask={{ closable: !executing }}
      keyboard={!executing}
      footer={null}
      width={800}
    >
      <Steps
        current={currentStep}
        items={steps}
        style={{ marginBottom: 12 }}
      />
      {inTransferFlow && renderSelectStep()}
      {renderStep()}
    </ResizableModal>
  );
};

export default DataTransferModal;