import React, { useEffect, useState } from 'react'
import { Alert, Button, Select, Space, Spin, Table, Tabs, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { CheckCircleOutlined, CloseCircleOutlined } from '@ant-design/icons'
import ResizableModal from '@/components/ResizableModal/ResizableModal'
import messageService from '@/services/messageService'
import dbService from '@/services/MysqlService'
import metadataService from '@/services/metadataService'
import modalService from '@/services/ModalService'
import useCommonStore from '@/store/common'
import { ModelDoc } from '@/types/model'
import {
  diffTableForSync,
  escapeIdentifier,
  generateCreateTableSql,
  generateRelationSqlByNames,
  parseCreateTables,
  ParsedTable,
  relationExistsInParsed,
} from '@/utils/modelSqlUtils'

export interface SyncToDbModalProps {
  open: boolean
  doc: ModelDoc
  onCancel: () => void
  onSynced?: () => void
}

interface SyncTablePlan {
  key: string
  name: string
  /** 库中已存在则走 ALTER，否则 CREATE */
  exists: boolean
  statements: string[]
  destructive: boolean
  parsed?: ParsedTable
}

interface FkPlan {
  key: string
  name: string
  statement: string
  fromTableId: string
  toTableId: string
}

type ExecResult = { statement: string; ok: boolean; error?: string }

type PreviewTab = 'all' | 'create' | 'alter' | 'unchanged' | 'fk'

const SyncToDbModal: React.FC<SyncToDbModalProps> = ({ open, doc, onCancel, onSynced }) => {
  const connections = useCommonStore(state => state.connections)
  const cloudConnections = useCommonStore(state => state.cloudConnections)
  const selectedDataSource = useCommonStore(state => state.selectedDataSource)
  const selectedDatabase = useCommonStore(state => state.selectedDatabase)
  const allConnections = [...connections, ...cloudConnections]

  const [step, setStep] = useState<'config' | 'preview' | 'result'>('config')
  const [dataSourceId, setDataSourceId] = useState('')
  const [database, setDatabase] = useState('')
  const [databases, setDatabases] = useState<string[]>([])
  /** 第二步中勾选要同步的表（对比后默认全选） */
  const [syncTableIds, setSyncTableIds] = useState<string[]>([])
  /** 预览分类 Tab，默认「全部」 */
  const [previewTab, setPreviewTab] = useState<PreviewTab>('all')
  const [loading, setLoading] = useState(false)
  const [comparing, setComparing] = useState(false)
  const [tablePlans, setTablePlans] = useState<SyncTablePlan[]>([])
  const [fkPlans, setFkPlans] = useState<FkPlan[]>([])
  const [execResults, setExecResults] = useState<ExecResult[]>([])
  const [executing, setExecuting] = useState(false)
  const [execError, setExecError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setStep('config')
    setDataSourceId(selectedDataSource || allConnections[0]?.id || '')
    setDatabase(selectedDatabase || '')
    setDatabases([])
    setSyncTableIds([])
    setPreviewTab('all')
    setTablePlans([])
    setFkPlans([])
    setExecResults([])
    setExecError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // 加载数据库列表
  useEffect(() => {
    if (!open || !dataSourceId) return
    let cancelled = false
    ;(async () => {
      setLoading(true)
      try {
        const conn = allConnections.find(c => c.id === dataSourceId)
        if (conn) await dbService.initDataSource(dataSourceId, conn)
        const list = await dbService.getAllDatabases(dataSourceId, allConnections)
        if (!cancelled) setDatabases(list)
      } catch (error) {
        if (!cancelled) {
          setDatabases([])
          messageService.error(`获取数据库列表失败: ${error instanceof Error ? error.message : String(error)}`)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dataSourceId])

  /** 第一步→第二步：对比模型全部表与目标库，生成执行计划 */
  const handleCompare = async () => {
    if (!dataSourceId || !database) {
      messageService.warning('请选择数据源和数据库')
      return
    }
    if (doc.tables.length === 0) {
      messageService.warning('模型中没有表')
      return
    }
    setComparing(true)
    try {
      await dbService.execute(dataSourceId, `USE ${escapeIdentifier(database)}`, undefined, false, false)
      const parsedByTable = new Map<string, ParsedTable>()
      for (const table of doc.tables) {
        try {
          const ddl = await dbService.getCreateTableSql(dataSourceId, database, table.name)
          if (ddl) {
            const parsed = parseCreateTables(ddl)
            if (parsed && parsed[0]) parsedByTable.set(table.name, parsed[0])
          }
        } catch {
          // 表不存在 → 走 CREATE
        }
      }

      const plans: SyncTablePlan[] = doc.tables.map(table => {
        const existing = parsedByTable.get(table.name)
        if (!existing) {
          return { key: table.id, name: table.name, exists: false, statements: [generateCreateTableSql(table)], destructive: false }
        }
        const diff = diffTableForSync(table, existing)
        return {
          key: table.id,
          name: table.name,
          exists: true,
          statements: diff.statements,
          destructive: diff.destructive,
          parsed: existing,
        }
      })

      // 外键：模型有而库中没有的（只增不删，避免误删已有约束）
      const fkStatementPlans: FkPlan[] = []
      for (const rel of doc.relations) {
        const fromTable = doc.tables.find(t => t.id === rel.fromTableId)
        const toTable = doc.tables.find(t => t.id === rel.toTableId)
        if (!fromTable || !toTable) continue
        const existing = parsedByTable.get(fromTable.name)
        if (existing && relationExistsInParsed(rel, toTable.name, existing)) continue
        // 约束名如与现有冲突则加后缀
        let name = rel.name || `fk_${fromTable.name}_${rel.fromColumns.join('_')}`
        const takenNames = new Set((existing?.foreignKeys || []).map(fk => fk.name).filter(Boolean))
        let i = 1
        while (takenNames.has(name)) name = `${name}_${i++}`
        fkStatementPlans.push({
          key: rel.id,
          name,
          statement: generateRelationSqlByNames({ ...rel, name }, fromTable.name, toTable.name),
          fromTableId: rel.fromTableId,
          toTableId: rel.toTableId,
        })
      }

      setTablePlans(plans)
      setFkPlans(fkStatementPlans)
      setSyncTableIds(plans.map(p => p.key))
      setPreviewTab('all')
      setStep('preview')
    } catch (error) {
      messageService.error(`对比失败: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setComparing(false)
    }
  }

  /** 实际执行的语句：勾选的表 + 两端表均勾选的外键 */
  const selectedPlans = tablePlans.filter(p => syncTableIds.includes(p.key))
  const selectedFkPlans = fkPlans.filter(p => syncTableIds.includes(p.fromTableId) && syncTableIds.includes(p.toTableId))
  const allStatements = [
    ...selectedPlans.flatMap(p => p.statements.map(s => ({ key: `${p.key}-${s}`, statement: s, table: p.name }))),
    ...selectedFkPlans.map(p => ({ key: p.key, statement: p.statement, table: '外键' })),
  ]

  const hasDestructive = selectedPlans.some(p => p.destructive)

  const handleExecute = () => {
    if (allStatements.length === 0) return
    modalService.confirm({
      title: '确认同步',
      content: hasDestructive
        ? `将执行 ${allStatements.length} 条语句，其中包含删除列/删除主键等破坏性操作，修改列或删列可能导致数据丢失且不可恢复。确定继续吗？`
        : `将执行 ${allStatements.length} 条语句。确定同步到数据库吗？`,
      okText: '执行',
      okType: hasDestructive ? 'danger' : 'primary',
      cancelText: '取消',
      onOk: async () => {
        setStep('result')
        setExecuting(true)
        setExecError(null)
        const results: ExecResult[] = []
        try {
          for (const item of allStatements) {
            try {
              await dbService.execute(dataSourceId, item.statement, undefined, false, true)
              results.push({ statement: item.statement, ok: true })
            } catch (error) {
              const msg = error instanceof Error ? error.message : String(error)
              results.push({ statement: item.statement, ok: false, error: msg })
              setExecResults([...results])
              setExecError(msg)
              return
            }
            setExecResults([...results])
          }
          dbService.clearTablesCacheForDb(dataSourceId, database)
          metadataService.refresh(dataSourceId)
          messageService.success('同步完成')
          onSynced?.()
        } finally {
          setExecuting(false)
        }
      },
    })
  }

  const planColumns: ColumnsType<SyncTablePlan> = [
    { title: '表', dataIndex: 'name', key: 'name' },
    {
      title: '状态',
      key: 'status',
      width: 100,
      render: (_, plan) => {
        if (!plan.exists) return <Tag color="green">新建</Tag>
        if (plan.statements.length === 0) return <Tag>无变化</Tag>
        return <Tag color="orange">需更新 ({plan.statements.length})</Tag>
      },
    },
    {
      title: '风险',
      key: 'risk',
      width: 90,
      render: (_, plan) => plan.destructive ? <Tag color="red">删列/删键</Tag> : <Tag>无</Tag>,
    },
    {
      title: 'SQL',
      key: 'sql',
      width: 80,
      render: (_, plan) => plan.statements.length > 0
        ? <Typography.Text code>{plan.statements.length} 条</Typography.Text>
        : <span style={{ color: '#999' }}>-</span>,
    },
  ]

  const resultColumns: ColumnsType<ExecResult & { key: string }> = [
    {
      title: '结果',
      key: 'status',
      width: 60,
      render: (_, r) => r.ok
        ? <CheckCircleOutlined style={{ color: '#52c41a' }} />
        : <CloseCircleOutlined style={{ color: '#ff4d4f' }} />,
    },
    {
      title: '语句',
      dataIndex: 'statement',
      render: (_, r) => (
        <div>
          <div style={{ fontFamily: 'Consolas, monospace', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
            {r.statement}
          </div>
          {r.error && <div style={{ color: '#ff4d4f', fontSize: 12 }}>{r.error}</div>}
        </div>
      ),
    },
  ]

  const createCount = tablePlans.filter(p => !p.exists).length
  const alterCount = tablePlans.filter(p => p.exists && p.statements.length > 0).length
  const unchangedCount = tablePlans.filter(p => p.exists && p.statements.length === 0).length

  const filteredPlans = previewTab === 'all'
    ? tablePlans
    : previewTab === 'create'
      ? tablePlans.filter(p => !p.exists)
      : previewTab === 'alter'
        ? tablePlans.filter(p => p.exists && p.statements.length > 0)
        : tablePlans.filter(p => p.exists && p.statements.length === 0)

  return (
    <ResizableModal
      title="同步模型到数据库"
      open={open}
      onCancel={onCancel}
      width={880}
      footer={
        step === 'config' ? (
          <Space>
            <Button onClick={onCancel}>取消</Button>
            <Button type="primary" loading={comparing} onClick={handleCompare} disabled={!dataSourceId || !database || doc.tables.length === 0}>
              下一步（对比）
            </Button>
          </Space>
        ) : step === 'preview' ? (
          <Space>
            <Button onClick={() => setStep('config')}>上一步</Button>
            <Button type="primary" danger={hasDestructive} onClick={handleExecute} disabled={allStatements.length === 0}>
              {allStatements.length === 0 ? (syncTableIds.length === 0 ? '请勾选要同步的表' : '无变更') : `执行 (${allStatements.length} 条语句)`}
            </Button>
          </Space>
        ) : (
          <Button type="primary" onClick={onCancel} disabled={executing}>完成</Button>
        )
      }
    >
      {step === 'config' && (
        <div className="flex flex-col gap-4 py-4">
          <div className="flex items-center gap-3">
            <span className="w-16 text-right text-sm">数据源</span>
            {loading ? <Spin size="small" /> : (
              <Select
                style={{ width: 260 }}
                placeholder="选择数据源"
                value={dataSourceId || undefined}
                showSearch
                optionFilterProp="label"
                options={allConnections.map(c => ({ value: c.id, label: c.name }))}
                onChange={v => { setDataSourceId(v); setDatabase('') }}
              />
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="w-16 text-right text-sm">数据库</span>
            <Select
              style={{ width: 260 }}
              placeholder="选择数据库"
              value={database || undefined}
              showSearch
              optionFilterProp="label"
              options={databases.map(d => ({ value: d, label: d }))}
              onChange={v => setDatabase(v)}
              disabled={!dataSourceId || loading}
            />
          </div>
          <Alert
            type="info"
            showIcon
            message="同步规则"
            description={
              <ul className="list-disc pl-4 text-xs leading-5">
                <li>库中不存在的表将执行 CREATE TABLE；已存在的表按列/主键/索引差异生成 ALTER 语句</li>
                <li>模型中缺失的列会被 DROP（执行前会再次确认），请谨慎操作生产库</li>
                <li>外键只增不删：模型中的外键若库中不存在才追加，不会删除库中已有约束</li>
              </ul>
            }
          />
        </div>
      )}

      {step === 'preview' && (
        <div className="flex flex-col gap-3">
          <Tabs
            activeKey={previewTab}
            onChange={k => setPreviewTab(k as PreviewTab)}
            size="small"
            items={[
              { key: 'all', label: `全部 (${tablePlans.length})` },
              { key: 'create', label: `新建 (${createCount})` },
              { key: 'alter', label: `需更新 (${alterCount})` },
              { key: 'unchanged', label: `无变化 (${unchangedCount})` },
              ...(fkPlans.length > 0 ? [{ key: 'fk', label: `外键 (${fkPlans.length})` }] : []),
            ]}
          />
          {hasDestructive && (
            <Alert
              type="warning"
              showIcon
              message="包含破坏性操作"
              description="勾选的表中存在 DROP COLUMN / DROP PRIMARY KEY 语句，对应列的数据将丢失且不可恢复，请展开核对 SQL。"
            />
          )}
          {previewTab === 'fk' ? (
            <pre className="m-0 whitespace-pre-wrap" style={{ fontFamily: 'Consolas, monospace', fontSize: 12 }}>
              {fkPlans.map(p => p.statement).join('\n')}
            </pre>
          ) : (
            <Table
              size="small"
              rowKey="key"
              dataSource={filteredPlans}
              columns={planColumns}
              pagination={false}
              rowSelection={{
                type: 'checkbox',
                selectedRowKeys: syncTableIds,
                onChange: keys => setSyncTableIds(keys as string[]),
              }}
              expandable={{
                rowExpandable: plan => plan.statements.length > 0,
                expandedRowRender: plan => (
                  <pre className="m-0 whitespace-pre-wrap" style={{ fontFamily: 'Consolas, monospace', fontSize: 12, color: plan.destructive ? '#cf1322' : '#333' }}>
                    {plan.statements.join('\n')}
                  </pre>
                ),
              }}
              scroll={{ y: 'calc(100vh - 460px)' }}
            />
          )}
          <div className="text-xs text-[#8c8c8c]">
            已勾选 {syncTableIds.length}/{tablePlans.length} 张表，将执行 {allStatements.length} 条语句（未勾选的表跳过，展开行查看 SQL）
          </div>
        </div>
      )}

      {step === 'result' && (
        <div className="flex flex-col gap-3">
          {executing ? (
            <Alert type="info" showIcon message={`正在执行... ${execResults.length}/${allStatements.length}`} />
          ) : execError ? (
            <Alert type="error" showIcon message="执行中断" description={`${execError}（已执行 ${execResults.length} 条，后续语句未执行）`} />
          ) : (
            <Alert type="success" showIcon message={`同步完成，共执行 ${execResults.length} 条语句`} />
          )}
          <Table
            size="small"
            rowKey="key"
            dataSource={execResults.map((r, i) => ({ ...r, key: String(i) }))}
            columns={resultColumns}
            pagination={false}
            scroll={{ y: 'calc(100vh - 480px)' }}
          />
        </div>
      )}
    </ResizableModal>
  )
}

export default SyncToDbModal
