import React, { useState, useEffect, useCallback } from 'react'
import { Table, Button, Spin, Popconfirm, Switch } from 'antd'
import { PlusOutlined, DeleteOutlined } from '@ant-design/icons'
import type { TableColumnsType } from 'antd'
import MonacoEditor from '@/components/MonacoEditor'
import { format } from 'sql-formatter'
import dbService from '@/services/MysqlService'
import messageService from '@/services/messageService'
import useCommonStore from '@/store/common'

interface EventInfo {
  name: string
  status: string
  intervalValue: string
  intervalField: string
}

interface EventManagerProps {
  dataSourceId: string
  databaseName: string
}

const EventManager: React.FC<EventManagerProps> = ({ dataSourceId, databaseName }) => {
  const [events, setEvents] = useState<EventInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedNames, setSelectedNames] = useState<string[]>([])
  const { setTabs, setActiveTab } = useCommonStore()

  const fetchEvents = useCallback(async () => {
    if (!dataSourceId || !databaseName) return
    setLoading(true)
    try {
      const rows = await dbService.getEvents(dataSourceId, databaseName)
      setEvents(rows)
    } catch (error: any) {
      messageService.error(`获取事件列表失败: ${error.message}`)
    } finally {
      setLoading(false)
    }
  }, [dataSourceId, databaseName])

  useEffect(() => {
    fetchEvents()
  }, [fetchEvents])

  const handleCreateEvent = () => {
    const newTabKey = `query-${Date.now()}`
    const newTab: any = {
      key: newTabKey,
      label: `查询 ${useCommonStore.getState().tabs.filter(t => t.type === 'query').length + 1}`,
      closable: true,
      isModified: true,
      type: 'query',
      props: {
        initialSql: `CREATE EVENT \`${databaseName}\`.\`Untitled\`\nON SCHEDULE EVERY 1 DAY\nSTARTS '1949-10-01 00:00:00'\nDO\nBEGIN\n-- TODO\n\nEND;`,
        initialDataSource: dataSourceId,
        initialDatabase: databaseName,
      },
    }
    setTabs((prevTabs: any[]) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  const handleDeleteEvents = async () => {
    if (selectedNames.length === 0) return
    try {
      for (const name of selectedNames) {
        await dbService.execute(dataSourceId, `DROP EVENT \`${databaseName}\`.\`${name}\`;`, undefined, false, true)
      }
      messageService.success(`已删除 ${selectedNames.length} 个事件`)
      setSelectedNames([])
      fetchEvents()
    } catch (error: any) {
      messageService.error(`删除失败: ${error.message}`)
      fetchEvents()
    }
  }

  const handleToggleEvent = async (eventName: string, currentStatus: string) => {
    try {
      const sql = currentStatus === 'ENABLED'
        ? `ALTER EVENT \`${databaseName}\`.\`${eventName}\` DISABLE;`
        : `ALTER EVENT \`${databaseName}\`.\`${eventName}\` ENABLE;`
      await dbService.execute(dataSourceId, sql, undefined, false, true)
      messageService.success(`${eventName} 已${currentStatus === 'ENABLED' ? '禁用' : '启用'}`)
      fetchEvents()
    } catch (error: any) {
      messageService.error(`操作失败: ${error.message}`)
    }
  }

  const [expandedSql, setExpandedSql] = useState<Record<string, string>>({})

  const fetchEventSql = async (event: EventInfo) => {
    if (expandedSql[event.name] !== undefined) return
    try {
      const sql = await dbService.getCreateEventSql(dataSourceId, databaseName, event.name)
      setExpandedSql(prev => ({ ...prev, [event.name]: sql }))
    } catch {
      setExpandedSql(prev => ({ ...prev, [event.name]: '' }))
    }
  }

  const columns: TableColumnsType<EventInfo> = [
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      align: 'center',
      render: (val: string, record: EventInfo) => (
        <Switch
          size="small"
          checked={val === 'ENABLED'}
          onChange={() => handleToggleEvent(record.name, val)}
          checkedChildren="启用"
          unCheckedChildren="禁用"
        />
      ),
    },
    {
      title: '调度',
      key: 'schedule',
      width: 200,
      render: (_: any, record: EventInfo) => {
        if (record.intervalValue && record.intervalField) {
          return <span>每 {record.intervalValue} {record.intervalField}</span>
        }
        return '-'
      },
    },
  ]

  return (
    <div style={{ padding: 12 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <Button icon={<PlusOutlined />} type="primary" onClick={handleCreateEvent}>
          新建事件
        </Button>
        <Popconfirm
          title={`确定删除选中的 ${selectedNames.length} 个事件吗？`}
          onConfirm={handleDeleteEvents}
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
          dataSource={events}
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
              if (expanded) fetchEventSql(record)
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

export default EventManager
