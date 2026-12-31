import React, { useEffect, useState } from 'react'
import { Button, Input, Select, Space, Spin, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import ResizableModal from '@/components/ResizableModal/ResizableModal'
import messageService from '@/services/messageService'
import dbService from '@/services/MysqlService'
import useCommonStore from '@/store/common'
import { ModelRelation, ModelTable } from '@/types/model'
import { parseSqlToModel } from '@/utils/modelSqlUtils'

export interface ImportFromDbModalProps {
  open: boolean
  onCancel: () => void
  /** 确认导入（已解析为模型结构，坐标未排布，由调用方安排位置） */
  onImport: (tables: ModelTable[], relations: ModelRelation[], notes: string[]) => void
}

interface TableRow {
  key: string
  name: string
  comment: string
  engine: string
  rows: number
}

const ImportFromDbModal: React.FC<ImportFromDbModalProps> = ({ open, onCancel, onImport }) => {
  const connections = useCommonStore(state => state.connections)
  const cloudConnections = useCommonStore(state => state.cloudConnections)
  const selectedDataSource = useCommonStore(state => state.selectedDataSource)
  const selectedDatabase = useCommonStore(state => state.selectedDatabase)

  const allConnections = [...connections, ...cloudConnections]

  const [dataSourceId, setDataSourceId] = useState<string>('')
  const [database, setDatabase] = useState<string>('')
  const [databases, setDatabases] = useState<string[]>([])
  const [tables, setTables] = useState<TableRow[]>([])
  const [selectedTables, setSelectedTables] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [importing, setImporting] = useState(false)
  const [keyword, setKeyword] = useState('')

  useEffect(() => {
    if (!open) return
    setDataSourceId(selectedDataSource || allConnections[0]?.id || '')
    setDatabase(selectedDatabase || '')
    setDatabases([])
    setTables([])
    setSelectedTables([])
    setKeyword('')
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

  // 加载表列表
  useEffect(() => {
    if (!open || !dataSourceId || !database) return
    let cancelled = false
    ;(async () => {
      setLoading(true)
      try {
        const list = await dbService.getAllTables(dataSourceId, database, allConnections)
        if (!cancelled) {
          setTables(list.map((t: { name: string; comment?: string; engine?: string; rows?: number }) => ({
            key: t.name,
            name: t.name,
            comment: t.comment || '',
            engine: t.engine || '',
            rows: t.rows ?? 0,
          })))
          setSelectedTables([])
        }
      } catch (error) {
        if (!cancelled) {
          setTables([])
          messageService.error(`获取表列表失败: ${error instanceof Error ? error.message : String(error)}`)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dataSourceId, database])

  const filteredTables = keyword
    ? tables.filter(t => t.name.toLowerCase().includes(keyword.toLowerCase()) || t.comment.includes(keyword))
    : tables

  const handleImport = async () => {
    if (selectedTables.length === 0) {
      messageService.warning('请至少选择一张表')
      return
    }
    setImporting(true)
    try {
      // 逐表取 SHOW CREATE TABLE 后合并解析（外键需要跨表解析）
      const ddlParts: string[] = []
      for (const name of selectedTables) {
        const ddl = await dbService.getCreateTableSql(dataSourceId, database, name)
        if (ddl) ddlParts.push(ddl)
      }
      const result = parseSqlToModel(ddlParts.join('\n\n'))
      if (!result || result.tables.length === 0) {
        messageService.error('解析表结构失败')
        return
      }
      onImport(result.tables, result.relations, result.notes)
    } catch (error) {
      messageService.error(`导入表结构失败: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setImporting(false)
    }
  }

  const columns: ColumnsType<TableRow> = [
    { title: '表名', dataIndex: 'name', key: 'name' },
    { title: '引擎', dataIndex: 'engine', key: 'engine', width: 90 },
    { title: '行数', dataIndex: 'rows', key: 'rows', width: 90 },
    { title: '注释', dataIndex: 'comment', key: 'comment', ellipsis: true },
  ]

  return (
    <ResizableModal
      title="从数据源导入表"
      open={open}
      onCancel={onCancel}
      width={760}
      footer={
        <Space>
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" loading={importing} onClick={handleImport} disabled={selectedTables.length === 0}>
            导入 {selectedTables.length > 0 ? `(${selectedTables.length})` : ''}
          </Button>
        </Space>
      }
    >
      <div className="flex flex-col gap-3" style={{ height: '100%' }}>
        <div className="flex items-center gap-2">
          <Select
            style={{ width: 220 }}
            placeholder="选择数据源"
            value={dataSourceId || undefined}
            showSearch
            optionFilterProp="label"
            options={allConnections.map(c => ({ value: c.id, label: c.name }))}
            onChange={v => { setDataSourceId(v); setDatabase('') }}
          />
          <Select
            style={{ width: 220 }}
            placeholder="选择数据库"
            value={database || undefined}
            showSearch
            optionFilterProp="label"
            options={databases.map(d => ({ value: d, label: d }))}
            onChange={v => setDatabase(v)}
            disabled={!dataSourceId}
          />
          <Input
            style={{ width: 180 }}
            placeholder="搜索表名/注释"
            value={keyword}
            allowClear
            onChange={e => setKeyword(e.target.value)}
            disabled={tables.length === 0}
          />
          <Tag color="green">{selectedTables.length}/{tables.length}</Tag>
        </div>
        <div className="flex-1 overflow-hidden">
          {loading ? (
            <div className="flex h-full items-center justify-center">
              <Spin />
            </div>
          ) : (
            <Table
              size="small"
              rowKey="key"
              dataSource={filteredTables}
              columns={columns}
              pagination={false}
              scroll={{ y: 'calc(100vh - 460px)' }}
              rowSelection={{
                type: 'checkbox',
                selectedRowKeys: selectedTables,
                onChange: keys => setSelectedTables(keys as string[]),
              }}
              locale={{ emptyText: dataSourceId && database ? '暂无表' : '请先选择数据源和数据库' }}
            />
          )}
        </div>
      </div>
    </ResizableModal>
  )
}

export default ImportFromDbModal
