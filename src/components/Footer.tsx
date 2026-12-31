import React from 'react'
import { Badge, Breadcrumb, Popconfirm } from 'antd'
import { LinkOutlined, DatabaseOutlined, SyncOutlined, TableOutlined } from '@ant-design/icons'

import pkg from '../../package.json'
import useUpdateStore from '@/store/update'
import useCommonStore from '@/store/common'
import { getConnectionById } from '@/utils/connectionLookup'

const ObjectBreadcrumb: React.FC = () => {
  const { selectedDataSource, selectedDatabase, activeTab, tabs } = useCommonStore()
  const activeTabItem = tabs.find(tab => tab.key === activeTab)
  const tableInfo = activeTabItem?.tableInfo

  const dataSourceId = tableInfo?.dataSourceId || selectedDataSource
  const connection = dataSourceId ? getConnectionById(dataSourceId) : undefined

  if (!dataSourceId || !connection) {
    return <span style={{ fontSize: 12, color: 'var(--ant-color-text-secondary)' }}>未选择数据源</span>
  }

  const items: { title: React.ReactNode }[] = [
    {
      title: (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <LinkOutlined />
          {connection.name}
        </span>
      ),
    },
  ]

  const databaseName = tableInfo?.databaseName || selectedDatabase
  if (databaseName) {
    items.push({
      title: (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <DatabaseOutlined />
          {databaseName}
        </span>
      ),
    })
  }

  if (tableInfo?.tableName) {
    items.push({
      title: (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <TableOutlined />
          {tableInfo.tableName}
        </span>
      ),
    })
  }

  return <Breadcrumb items={items} separator=">" style={{ fontSize: 12 }} />
}

const Footer: React.FC = () => {
  const hasUpdate = useUpdateStore((s) => s.hasDownloadedUpdate)
  const newVersion = useUpdateStore((s) => s.newVersion)

  // 有更新 → 确认后退出并安装
  const handleConfirm = () => {
    window.ipcRenderer?.invoke('update:install')
  }

  return (
    <div style={{ padding: '0 12px', backgroundColor: '#fafafa', borderTop: '1px solid #e8e8e8', height: 26, flexShrink: 0 }}>
      <div className="flex align-center justify-between h-full">
        <div className="flex items-center">
          <ObjectBreadcrumb />
        </div>
        <div className="text-sm text-gray-500 flex items-center gap-1">
          <Badge dot={hasUpdate}>
            <span>v{pkg.version}</span>
          </Badge>
          {hasUpdate && (
            <Popconfirm
              title={`新版本v${newVersion}已就绪，是否立即安装并重启？`}
              description="请确保当前工作区没有需要保存的内容！"
              okText="确定"
              cancelText="取消"
              onConfirm={handleConfirm}
              placement="topRight"
            >
              <SyncOutlined className="text-[12px]"/>
            </Popconfirm>
          )}
        </div>
      </div>
    </div>
  )
}

export default Footer
