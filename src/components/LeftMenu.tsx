import React, { useState, useEffect } from 'react'
import { Layout, Tabs } from 'antd'
import dbConnectionService from '@/services/dbConnectionService'
import cloudConnectionService from '@/services/cloudConnectionService'
import messageService from '@/services/messageService'
import useCommonStore from '@/store/common'
import useUserStore from '@/store/user'
import ConnectionTree from './ConnectionTree'
import CloudLoginPrompt from './CloudSync/CloudLoginPrompt'
import { isConnectionNameExists } from '@/utils/connectionName'

const { Sider } = Layout

const LeftMenu: React.FC = () => {
  const connections = useCommonStore(state => state.connections)
  const setConnections = useCommonStore(state => state.setConnections)
  const cloudConnections = useCommonStore(state => state.cloudConnections)
  const setCloudConnections = useCommonStore(state => state.setCloudConnections)
  const refreshConnectedIds = useCommonStore(state => state.refreshConnectedIds)
  const user = useUserStore(state => state.user)
  const openLogin = useUserStore(state => state.openLogin)
  const openRegister = useUserStore(state => state.openRegister)

  const [menuTab, setMenuTab] = useState<'local' | 'cloud'>('local')

  useEffect(() => {
    refreshConnectedIds()
  }, [refreshConnectedIds])

  // 本地 → 云端：复制连接到云端（生成新 id，互不影响）
  const copyToCloud = async (conn: import('@/services/dbConnectionService').DbConnection) => {
    if (isConnectionNameExists(conn.name, 'cloud')) {
      messageService.warning('云端已存在同名数据源')
      return
    }
    const { id: _id, ...rest } = conn
    await cloudConnectionService.add(rest)
    setCloudConnections(cloudConnectionService.getAll())
    messageService.success('已复制到云端')
  }

  // 云端 → 本地：复制连接到本地
  const copyToLocal = async (conn: import('@/services/dbConnectionService').DbConnection) => {
    if (isConnectionNameExists(conn.name, 'local')) {
      messageService.warning('本地已存在同名数据源')
      return
    }
    const { id: _id, ...rest } = conn
    dbConnectionService.add(rest)
    setConnections(dbConnectionService.getAll())
    messageService.success('已复制到本地')
  }

  return (
    <Sider style={{ userSelect: 'none', WebkitUserSelect: 'none' }}>
      <Tabs
        activeKey={menuTab}
        onChange={(key) => setMenuTab(key as 'local' | 'cloud')}
        size="small"
        style={{ height: '100%' }}
        tabBarStyle={{ marginBottom: 0}}
        items={[
          {
            key: 'local',
            label: '本地',
            children: (
              <div className="pt-[3px] h-full overflow-auto">
                <ConnectionTree
                  connections={connections}
                  connectionService={dbConnectionService}
                  scope="local"
                  setStoreConnections={setConnections}
                  copyTo={user ? { label: '复制到云端', onCopy: copyToCloud } : undefined}
                />
              </div>
            ),
          },
          {
            key: 'cloud',
            label: '云端',
            children: user ? (
              <div className="pt-[3px] h-full overflow-auto">
                <ConnectionTree
                  connections={cloudConnections}
                  connectionService={cloudConnectionService}
                  scope="cloud"
                  setStoreConnections={setCloudConnections}
                  copyTo={{ label: '复制到本地', onCopy: copyToLocal }}
                />
              </div>
            ) : (
              <CloudLoginPrompt onLogin={openLogin} onRegister={openRegister} />
            ),
          },
        ]}
      />
    </Sider>
  )
}

export default LeftMenu
