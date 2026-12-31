import React, { useState, useEffect, useCallback } from 'react'
import { Table, Button, Spin, Popconfirm, Tag, ConfigProvider } from 'antd'
import { ClusterOutlined, FunctionOutlined, DeleteOutlined } from '@ant-design/icons'
import type { TableColumnsType } from 'antd'
import MonacoEditor from '@/components/MonacoEditor'
import { format } from 'sql-formatter'
import dbService from '@/services/MysqlService'
import messageService from '@/services/messageService'
import useCommonStore from '@/store/common'

interface RoutineInfo {
  name: string
  type: 'PROCEDURE' | 'FUNCTION'
}

interface FunctionManagerProps {
  dataSourceId: string
  databaseName: string
}

const FunctionManager: React.FC<FunctionManagerProps> = ({ dataSourceId, databaseName }) => {
  const [routines, setRoutines] = useState<RoutineInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedNames, setSelectedNames] = useState<string[]>([])
  const { setTabs, setActiveTab } = useCommonStore()

  const fetchRoutines = useCallback(async () => {
    if (!dataSourceId || !databaseName) return
    setLoading(true)
    try {
      const rows = await dbService.getRoutines(dataSourceId, databaseName)
      setRoutines(rows)
    } catch (error: any) {
      messageService.error(`获取函数/存储过程列表失败: ${error.message}`)
    } finally {
      setLoading(false)
    }
  }, [dataSourceId, databaseName])

  useEffect(() => {
    fetchRoutines()
  }, [fetchRoutines])

  const handleCreateProcedure = () => {
    const newTabKey = `query-${Date.now()}`
    const newTab: any = {
      key: newTabKey,
      label: `查询 ${useCommonStore.getState().tabs.filter(t => t.type === 'query').length + 1}`,
      closable: true,
      isModified: true,
      type: 'query',
      props: {
        initialSql: `CREATE PROCEDURE \`${databaseName}\`.\`Untitled\`() BEGIN\n-- TODO\n\nEND;`,
        initialDataSource: dataSourceId,
        initialDatabase: databaseName,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  const handleCreateFunction = () => {
    const newTabKey = `query-${Date.now()}`
    const newTab: any = {
      key: newTabKey,
      label: `查询 ${useCommonStore.getState().tabs.filter(t => t.type === 'query').length + 1}`,
      closable: true,
      isModified: true,
      type: 'query',
      props: {
        initialSql: `CREATE FUNCTION \`${databaseName}\`.\`Untitled\` () RETURNS INT DETERMINISTIC BEGIN\n-- TODO\n\nEND;`,
        initialDataSource: dataSourceId,
        initialDatabase: databaseName,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  const handleDeleteRoutines = async () => {
    if (selectedNames.length === 0) return
    try {
      for (const key of selectedNames) {
        const [type, name] = key.split('::')
        if (type === 'PROCEDURE') {
          await dbService.execute(dataSourceId, `DROP PROCEDURE \`${databaseName}\`.\`${name}\`;`, undefined, false, true)
        } else {
          await dbService.execute(dataSourceId, `DROP FUNCTION \`${databaseName}\`.\`${name}\`;`, undefined, false, true)
        }
      }
      messageService.success(`已删除 ${selectedNames.length} 个对象`)
      setSelectedNames([])
      fetchRoutines()
    } catch (error: any) {
      messageService.error(`删除失败: ${error.message}`)
      fetchRoutines()
    }
  }

  const [expandedSql, setExpandedSql] = useState<Record<string, string>>({})

  const fetchRoutineSql = async (routine: RoutineInfo) => {
    const key = `${routine.type}::${routine.name}`
    if (expandedSql[key] !== undefined) return
    try {
      const sql = await dbService.getCreateRoutineSql(dataSourceId, databaseName, routine.name, routine.type)
      setExpandedSql(prev => ({ ...prev, [key]: sql }))
    } catch {
      setExpandedSql(prev => ({ ...prev, [key]: '' }))
    }
  }

  const columns: TableColumnsType<RoutineInfo> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (val: string) => <span style={{ cursor: 'pointer' }}>{val}</span>,
    },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      width: 120,
      align: 'center',
      render: (val: string) => val === 'PROCEDURE'
        ? <Tag icon={<ClusterOutlined />} color="blue">存储过程</Tag>
        : <Tag icon={<FunctionOutlined />} color="green">函数</Tag>,
    },
  ]

  return (
    <div style={{ padding: 12 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <Button icon={<FunctionOutlined />} type="primary" ghost onClick={handleCreateFunction}>
          新建函数
        </Button>
        <Button
          icon={<ClusterOutlined />}
          ghost
          style={{ color: '#0958d9', borderColor: '#0958d9' }}
          onClick={handleCreateProcedure}
        >新建存储过程</Button>
        <Popconfirm
          title={`确定删除选中的 ${selectedNames.length} 个对象吗？`}
          onConfirm={handleDeleteRoutines}
          okText="确定"
          cancelText="取消"
        >
          <Button
            icon={<DeleteOutlined />}
            danger
            disabled={selectedNames.length === 0}
          >
            删除
          </Button>
        </Popconfirm>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
      ) : (
        <Table
          dataSource={routines}
          columns={columns}
          rowKey={record => `${record.type}::${record.name}`}
          pagination={false}
          scroll={{ y: 'calc(100vh - 250px)' }}
          size="small"
          rowSelection={{
            type: 'checkbox',
            selectedRowKeys: selectedNames,
            onChange: (keys) => setSelectedNames(keys as string[]),
          }}
          expandable={{
            onExpand: (expanded, record) => {
              if (expanded) fetchRoutineSql(record)
            },
            expandedRowRender: (record) => {
              const key = `${record.type}::${record.name}`
              const rawSql = expandedSql[key]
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

export default FunctionManager
