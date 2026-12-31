import React, { useState, useEffect, useCallback } from 'react'
import { Table, Button, Spin, Popconfirm, Tag } from 'antd'
import { PlusOutlined, DeleteOutlined } from '@ant-design/icons'
import type { TableColumnsType } from 'antd'
import MonacoEditor from '@/components/MonacoEditor'
import { format } from 'sql-formatter'
import dbService from '@/services/MysqlService'
import messageService from '@/services/messageService'
import useCommonStore from '@/store/common'

interface TriggerInfo {
  name: string
  table: string
  event: string
  timing: string
}

interface TriggerManagerProps {
  dataSourceId: string
  databaseName: string
}

const TriggerManager: React.FC<TriggerManagerProps> = ({ dataSourceId, databaseName }) => {
  const [triggers, setTriggers] = useState<TriggerInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedNames, setSelectedNames] = useState<string[]>([])
  const { setTabs, setActiveTab } = useCommonStore()

  const fetchTriggers = useCallback(async () => {
    if (!dataSourceId || !databaseName) return
    setLoading(true)
    try {
      const rows = await dbService.getTriggers(dataSourceId, databaseName)
      setTriggers(rows)
    } catch (error: any) {
      messageService.error(`获取触发器列表失败: ${error.message}`)
    } finally {
      setLoading(false)
    }
  }, [dataSourceId, databaseName])

  useEffect(() => {
    fetchTriggers()
  }, [fetchTriggers])

  const handleCreateTrigger = () => {
    const newTabKey = `query-${Date.now()}`
    const newTab: any = {
      key: newTabKey,
      label: `查询 ${useCommonStore.getState().tabs.filter(t => t.type === 'query').length + 1}`,
      closable: true,
      isModified: true,
      type: 'query',
      props: {
        initialSql: `CREATE TRIGGER \`${databaseName}\`.\`Untitled\`\nAFTER INSERT ON \`TABLE_NAME\`\nFOR EACH ROW\nBEGIN\n-- TODO\n\nEND;`,
        initialDataSource: dataSourceId,
        initialDatabase: databaseName,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  const handleDeleteTriggers = async () => {
    if (selectedNames.length === 0) return
    try {
      for (const name of selectedNames) {
        await dbService.execute(dataSourceId, `DROP TRIGGER \`${databaseName}\`.\`${name}\`;`, undefined, false, true)
      }
      messageService.success(`已删除 ${selectedNames.length} 个触发器`)
      setSelectedNames([])
      fetchTriggers()
    } catch (error: any) {
      messageService.error(`删除失败: ${error.message}`)
      fetchTriggers()
    }
  }

  const [expandedSql, setExpandedSql] = useState<Record<string, string>>({})

  const fetchTriggerSql = async (trigger: TriggerInfo) => {
    if (expandedSql[trigger.name] !== undefined) return
    try {
      const sql = await dbService.getCreateTriggerSql(dataSourceId, databaseName, trigger.name)
      setExpandedSql(prev => ({ ...prev, [trigger.name]: sql }))
    } catch {
      setExpandedSql(prev => ({ ...prev, [trigger.name]: '' }))
    }
  }

  const columns: TableColumnsType<TriggerInfo> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
    },
    {
      title: '表',
      dataIndex: 'table',
      key: 'table',
      width: 150,
    },
    {
      title: '时机',
      dataIndex: 'timing',
      key: 'timing',
      width: 100,
      align: 'center',
      render: (val: string) => <Tag color={val === 'BEFORE' ? 'orange' : 'blue'}>{val}</Tag>,
    },
    {
      title: '事件',
      dataIndex: 'event',
      key: 'event',
      width: 100,
      align: 'center',
      render: (val: string) => <Tag>{val}</Tag>,
    },
  ]

  return (
    <div style={{ padding: 12 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <Button icon={<PlusOutlined />} type="primary" onClick={handleCreateTrigger}>
          新建触发器
        </Button>
        <Popconfirm
          title={`确定删除选中的 ${selectedNames.length} 个触发器吗？`}
          onConfirm={handleDeleteTriggers}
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
          dataSource={triggers}
          columns={columns}
          rowKey={record => record.name}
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
              if (expanded) fetchTriggerSql(record)
            },
            expandedRowRender: (record) => {
              const rawSql = expandedSql[record.name]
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

export default TriggerManager
