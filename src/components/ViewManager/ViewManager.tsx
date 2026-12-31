import React, { useState, useEffect, useCallback } from 'react'
import { Table, Button, Spin, Popconfirm } from 'antd'
import { PlusOutlined, DeleteOutlined } from '@ant-design/icons'
import type { TableColumnsType } from 'antd'
import MonacoEditor from '@/components/MonacoEditor'
import { format } from 'sql-formatter'
import dbService from '@/services/MysqlService'
import messageService from '@/services/messageService'
import useCommonStore from '@/store/common'

interface ViewInfo {
  name: string
  isUpdatable: string
}

interface ViewManagerProps {
  dataSourceId: string
  databaseName: string
}

const ViewManager: React.FC<ViewManagerProps> = ({ dataSourceId, databaseName }) => {
  const [views, setViews] = useState<ViewInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedViewNames, setSelectedViewNames] = useState<string[]>([])
  const { setTabs, setActiveTab } = useCommonStore()

  const fetchViews = useCallback(async () => {
    if (!dataSourceId || !databaseName) return
    setLoading(true)
    try {
      const rows = await dbService.execute(
        dataSourceId,
        `SELECT TABLE_NAME AS \`name\`, IS_UPDATABLE AS isUpdatable FROM information_schema.VIEWS WHERE TABLE_SCHEMA = '${databaseName.replace(/'/g, "''")}';`
      )
      setViews(Array.isArray(rows) ? rows : [])
    } catch (error: any) {
      messageService.error(`获取视图列表失败: ${error.message}`)
    } finally {
      setLoading(false)
    }
  }, [dataSourceId, databaseName])

  useEffect(() => {
    fetchViews()
  }, [fetchViews])

  const handleCreateView = () => {
    const newTabKey = `query-${Date.now()}`
    const newTab: any = {
      key: newTabKey,
      label: `查询 ${useCommonStore.getState().tabs.filter(t => t.type === 'query').length + 1}`,
      closable: true,
      isModified: true,
      type: 'query',
      props: {
        initialSql: `CREATE VIEW \`${databaseName}\`.\`Untitled\` AS\n-- TODO\n\n;`,
        initialDataSource: dataSourceId,
        initialDatabase: databaseName,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  const handleDeleteViews = async () => {
    if (selectedViewNames.length === 0) return
    try {
      for (const viewName of selectedViewNames) {
        await dbService.execute(dataSourceId, `DROP VIEW \`${databaseName}\`.\`${viewName}\`;`, undefined, false, true)
      }
      messageService.success(`已删除 ${selectedViewNames.length} 个视图`)
      setSelectedViewNames([])
      fetchViews()
    } catch (error: any) {
      messageService.error(`删除视图失败: ${error.message}`)
      fetchViews()
    }
  }

  const openViewData = (viewName: string, isUpdatable: string) => {
    const newTabKey = `table-data-${Date.now()}`
    const newTab = {
      key: newTabKey,
      label: viewName,
      closable: true,
      isModified: false,
      type: 'table-data' as const,
      tableInfo: {
        dataSourceId,
        databaseName,
        tableName: viewName,
      },
      props: {
        dataSourceId,
        databaseName,
        tableName: viewName,
        readOnly: isUpdatable !== 'YES',
      },
    }
    setTabs(prevTabs => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  const [expandedViewSql, setExpandedViewSql] = useState<Record<string, string>>({})

  const fetchViewSql = async (viewName: string) => {
    if (expandedViewSql[viewName] !== undefined) return
    try {
      const sql = await dbService.getCreateTableSql(dataSourceId, databaseName, viewName)
      setExpandedViewSql(prev => ({ ...prev, [viewName]: sql }))
    } catch {
      setExpandedViewSql(prev => ({ ...prev, [viewName]: '' }))
    }
  }

  const columns: TableColumnsType<ViewInfo> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (val: string, record: ViewInfo) => (
        <span style={{ cursor: 'pointer' }} onClick={() => openViewData(val, record.isUpdatable)}>
          {val}
        </span>
      )
    },
    {
      title: '可以更新',
      dataIndex: 'isUpdatable',
      key: 'isUpdatable',
      width: 100,
      align: 'center',
      render: (val: string) => val === 'YES'
        ? <span style={{ color: '#52c41a' }}>YES</span>
        : <span style={{ color: '#999' }}>NO</span>,
    },
  ]

  return (
    <div style={{ padding: 12 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <Button icon={<PlusOutlined />} type="primary" onClick={handleCreateView}>
          新建视图
        </Button>
        <Popconfirm
          title={`确定删除选中的 ${selectedViewNames.length} 个视图吗？`}
          onConfirm={handleDeleteViews}
          okText="确定"
          cancelText="取消"
        >
          <Button
            icon={<DeleteOutlined />}
            danger
            disabled={selectedViewNames.length === 0}
          >
            删除视图
          </Button>
        </Popconfirm>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
      ) : (
        <Table
          dataSource={views}
          columns={columns}
          rowKey="name"
          pagination={false}
          scroll={{ y: 'calc(100vh - 250px)' }}
          size="small"
          rowSelection={{
            type: 'checkbox',
            selectedRowKeys: selectedViewNames,
            onChange: (keys) => setSelectedViewNames(keys as string[]),
          }}
          expandable={{
            onExpand: (expanded, record) => {
              if (expanded) fetchViewSql(record.name)
            },
            expandedRowRender: (record) => {
              const rawSql = expandedViewSql[record.name]
              if (rawSql === undefined) return <Spin size="small" />
              const formatted = rawSql ? format(rawSql, { language: 'mysql' }) : ''
              const lineCount = formatted ? formatted.split('\n').length : 1
              const height = Math.max(lineCount * 19 + 16, 40)
              return (
                <div style={{ height }}>
                  <MonacoEditor
                    language="mysql"
                    value={formatted}
                    options={{
                      readOnly: true,
                      automaticLayout: true,
                      minimap: { enabled: false },
                      folding: false,
                      scrollBeyondLastLine: false,
                      lineNumbers: 'off',
                      glyphMargin: false,
                      overviewRulerBorder: false,
                      contextmenu: false,
                      scrollbar: { vertical: 'hidden', horizontal: 'hidden', handleMouseWheel: false },
                    }}
                  />
                </div>
              )
            },
          }}
        />
      )}
    </div>
  )
}

export default ViewManager
