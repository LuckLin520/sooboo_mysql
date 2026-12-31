import React, { useState, useRef } from 'react';
import { Steps, Button } from 'antd';
import DataSyncStep1 from './DataSyncStep1';
import DataSyncStep2 from './DataSyncStep2';
import DataSyncStep3 from './DataSyncStep3';
import DataSyncStep4 from './DataSyncStep4';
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
        .step_2{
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
        .step_3 {
          flex: 1;
          display: flex;
          flex-direction: column;
          height: 0;
          .mainCard{
            flex: 1;
            display: flex;
            flex-direction: column;
            height: 0;
            .ant-card-body {
              flex: 1;
              display: flex;
              flex-direction: column;
              height: 0;
            }
          }
        }
        .step_4 {
          flex: 1;
          display: flex;
          flex-direction: column;
          height: 0;
          .ant-card-body {
            flex: 1;
            display: flex;
            flex-direction: column;
            overflow: auto;
            section {
              flex: 1;
            }
          }
        }
      }
    }
  `,
  }));

export interface SyncTable {
  sourceName: string;
  targetName: string;
  selected: boolean;
  syncInsert: boolean;
  syncUpdate: boolean;
  syncDelete: boolean;
}

export interface TableCompareResult {
  sourceTable: string;
  targetTable: string;
  insertCount: number;
  updateCount: number;
  deleteCount: number;
  sameCount: number;
  insertRows: any[];
  updateRows: { source: any; target: any }[];
  deleteRows: any[];
  sameRows: any[];
  primaryKey: string;
}

export interface SelectedState {
  [tableName: string]: {
    insert: string[];
    update: string[];
    delete: string[];
  };
}

interface DataSyncModalProps {
  visible: boolean;
  onCancel: () => void;
}

const DataSyncModal: React.FC<DataSyncModalProps> = ({ visible, onCancel }) => {
  const [currentStep, setCurrentStep] = useState(0);
  const [source, setSource] = useState({
    connectionId: '',
    databaseName: '',
  });
  const [target, setTarget] = useState({
    connectionId: '',
    databaseName: '',
  });
  const [selectedTables, setSelectedTables] = useState<SyncTable[]>([]);
  const [compareResults, setCompareResults] = useState<TableCompareResult[]>([]);
  const [selectedRows, setSelectedRows] = useState<SelectedState>({});
  const [syncSql, setSyncSql] = useState<string>('');
  const [isMaximized, setIsMaximized] = useState(false);
  const [executing, setExecuting] = useState(false);
  // 是否已进入过第 2 步（选择表）：第 2、3 步常驻挂载，进入前不挂载以免提前加载表清单 / 提前对比
  const [inCompareFlow, setInCompareFlow] = useState(false);
  const inBackgroundRef = useRef(false);
  const { styles } = useStyle();

  // 更换数据库：整条流程重来，之前库上的表选择与对比结果全部作废
  const resetForNewDatabase = () => {
    setInCompareFlow(false);
    setSelectedTables([]);
    setCompareResults([]);
    setSelectedRows({});
    setSyncSql('');
  };

  // 表选择变化：对比结果与据此生成的 SQL 失效，但选择本身保留
  const invalidateCompareResults = () => {
    setCompareResults([]);
    setSelectedRows({});
    setSyncSql('');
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

  const handleSelectedTablesChange = (tables: SyncTable[]) => {
    setSelectedTables(tables);
    invalidateCompareResults();
  };

  const handleCompareResultsChange = (results: TableCompareResult[]) => {
    setCompareResults(results);
  };

  const handleSelectedRowsChange = (rows: SelectedState) => {
    setSelectedRows(rows);
  };

  const handleSyncSqlChange = (sql: string) => {
    setSyncSql(sql);
  };

  const handleNext = () => {
    const nextStep = currentStep + 1;
    setCurrentStep(nextStep);
    if (nextStep >= 1) {
      setInCompareFlow(true);
    }
  };

  const handlePrevious = () => {
    // 仅回退步骤：保留此前的表选择、对比结果与勾选行，返回后不重新加载与比较
    setCurrentStep(currentStep - 1);
  };

  const handleComplete = () => {
    // setCurrentStep(0);
    // setSource({ connectionId: '', databaseName: '' });
    // setTarget({ connectionId: '', databaseName: '' });
    // setSelectedTables([]);
    // setCompareResults([]);
    // setSyncSql('');
    onCancel();
  };

  const renderStep = () => {
    switch (currentStep) {
      case 0:
        return (
          <DataSyncStep1
            source={source}
            target={target}
            onSourceChange={handleSourceChange}
            onTargetChange={handleTargetChange}
            onNext={handleNext}
          />
        );
      case 3:
        return (
          <DataSyncStep4
            source={source}
            target={target}
            selectedTables={selectedTables}
            compareResults={compareResults}
            selectedRows={selectedRows}
            syncSql={syncSql}
            isMaximized={isMaximized}
            onSyncSqlChange={handleSyncSqlChange}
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

  // 第 2、3 步常驻挂载、仅切换显隐：返回上一步时保留内部状态（表清单、当前查看的表、过滤与分页等），
  // 也不重复加载表清单与数据对比。Step3 用 active 标记，未真正展示时不触发对比
  const renderCompareSteps = () => (
    <>
      <div style={{ display: currentStep === 1 ? 'contents' : 'none' }}>
        <DataSyncStep2
          source={source}
          target={target}
          selectedTables={selectedTables}
          onSelectedTablesChange={handleSelectedTablesChange}
          onPrevious={handlePrevious}
          onNext={handleNext}
        />
      </div>
      <div style={{ display: currentStep === 2 ? 'contents' : 'none' }}>
        <DataSyncStep3
          active={currentStep === 2}
          isMaximized={isMaximized}
          source={source}
          target={target}
          selectedTables={selectedTables}
          compareResults={compareResults}
          selectedRows={selectedRows}
          onCompareResultsChange={handleCompareResultsChange}
          onSelectedRowsChange={handleSelectedRowsChange}
          onPrevious={handlePrevious}
          onNext={handleNext}
        />
      </div>
    </>
  );

  const steps = [
    { title: '选择数据库' },
    { title: '选择表' },
    { title: '数据对比' },
    { title: '执行同步' },
  ];

  const handleRunInBackground = () => {
    inBackgroundRef.current = true;
    onCancel();
  };

  return (
    <ResizableModal
      className={styles.modal}
      onMaximizeChange={(isMaximized) => setIsMaximized(isMaximized)}
      title="数据同步"
      open={visible}
      onCancel={handleComplete}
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
      {inCompareFlow && renderCompareSteps()}
      {renderStep()}
    </ResizableModal>
  );
};

export default DataSyncModal;