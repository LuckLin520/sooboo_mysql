import React, { useState, useEffect, useCallback } from 'react'
import { Table, Button, Spin, Popconfirm } from 'antd'
import { PlusOutlined, EditOutlined, DeleteOutlined, SafetyOutlined, UserOutlined } from '@ant-design/icons'
import type { TableColumnsType } from 'antd'
import userService from '@/services/UserService'
import messageService from '@/services/messageService'
import { MySQLUser } from './sqlGenerator'
import useCommonStore, { TabItem } from '@/store/common'

interface UserManagerProps {
  dataSourceId: string
}

const UserManager: React.FC<UserManagerProps> = ({ dataSourceId }) => {
  const [users, setUsers] = useState<MySQLUser[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedUsers, setSelectedUsers] = useState<MySQLUser[]>([])
  const { setTabs, setActiveTab, userManagerRefreshTrigger } = useCommonStore()

  const fetchUsers = useCallback(async () => {
    if (!dataSourceId) return
    setLoading(true)
    try {
      const data = await userService.getAllUsers(dataSourceId)
      setUsers(data)
    } catch (error) {
      messageService.error(`获取用户列表失败: ${(error as Error).message}`)
    } finally {
      setLoading(false)
    }
  }, [dataSourceId])

  useEffect(() => {
    fetchUsers()
  }, [fetchUsers])

  // 监听刷新触发器
  useEffect(() => {
    if (userManagerRefreshTrigger > 0) {
      fetchUsers()
    }
  }, [userManagerRefreshTrigger, fetchUsers])

  const openUserEditTab = (user?: MySQLUser | null) => {
    const newTabKey = `user-edit-${Date.now()}`
    const isEdit = !!user
    // 注：TabItem.label 在类型上是 string，但项目内多处实际传入 ReactNode（沿用既有用法）
    const newTab = {
      key: newTabKey,
      label: isEdit
        ? <span><UserOutlined /> {user!.user}</span>
        : <span><UserOutlined /> 新建用户</span>,
      closable: true,
      isModified: false,
      type: 'user-edit',
      props: {
        dataSourceId,
        editUser: user || null,
      },
    } as unknown as TabItem
    setTabs((prevTabs) => [...prevTabs, newTab])
    setActiveTab(newTabKey)
  }

  const handleNewUser = () => openUserEditTab(null)

  const handleEditUser = () => {
    if (selectedUsers.length === 0) {
      messageService.warning('请先选择一个用户')
      return
    }
    openUserEditTab(selectedUsers[0])
  }

  const handleDeleteUser = async () => {
    if (selectedUsers.length === 0) return
    try {
      for (const user of selectedUsers) {
        await userService.dropUser(dataSourceId, user.user, user.host)
      }
      messageService.success(`已删除 ${selectedUsers.length} 个用户`)
      setSelectedUsers([])
      fetchUsers()
    } catch (error) {
      messageService.error(`删除用户失败: ${(error as Error).message}`)
    }
  }

  const handleToggleSuperUser = async () => {
    if (selectedUsers.length === 0) {
      messageService.warning('请先选择一个用户')
      return
    }
    messageService.info('该功能暂未实现')
  }

  const columns: TableColumnsType<MySQLUser> = [
    {
      title: '名称',
      key: 'name',
      render: (_, record) => (
        <span style={{ cursor: 'pointer' }} onClick={() => openUserEditTab(record)}>
          {record.user}@{record.host}
        </span>
      )
    },
    {
      title: 'SSL 类型',
      dataIndex: 'sslType',
      key: 'sslType',
      // width: 100,
    },
    {
      title: '每小时最大查询数',
      dataIndex: 'maxQuestions',
      key: 'maxQuestions',
      // width: 140,
    },
    {
      title: '每小时最大更新数',
      dataIndex: 'maxUpdates',
      key: 'maxUpdates',
      // width: 140,
    },
    {
      title: '每小时最大连接数',
      dataIndex: 'maxConnections',
      key: 'maxConnections',
      // width: 140,
    },
    {
      title: '最大用户连接数',
      dataIndex: 'maxUserConnections',
      key: 'maxUserConnections',
      // width: 130,
    },
    {
      title: '超级用户',
      dataIndex: 'isSuper',
      key: 'isSuper',
      width: 90,
      align: 'center',
      render: (val: number | string) => Number(val) === 1 ? <SafetyOutlined style={{ color: '#faad14' }} /> : <span style={{ color: '#d9d9d9' }}>-</span>,
    },
  ]

  return (
    <div style={{ padding: 12 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <Button icon={<PlusOutlined />} type="primary" onClick={handleNewUser}>
          新建用户
        </Button>
        <Button
          icon={<EditOutlined />}
          onClick={handleEditUser}
          disabled={selectedUsers.length !== 1}
        >
          编辑用户
        </Button>
        <Popconfirm
          title={`确定删除选中的 ${selectedUsers.length} 个用户吗？`}
          onConfirm={handleDeleteUser}
          okText="确定"
          cancelText="取消"
        >
          <Button
            icon={<DeleteOutlined />}
            danger
            disabled={selectedUsers.length === 0}
          >
            删除用户
          </Button>
        </Popconfirm>
        {/* <Button
          icon={<SafetyOutlined />}
          onClick={handleToggleSuperUser}
          disabled={selectedUsers.length !== 1}
        >
          权限管理员
        </Button> */}
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
      ) : (
        <Table
          dataSource={users}
          columns={columns}
          rowKey={(record) => `${record.user}@${record.host}`}
          pagination={false}
          scroll={{ y: 'calc(100vh - 250px)' }}
          size="small"
          rowSelection={{
            type: 'checkbox',
            selectedRowKeys: selectedUsers.map(u => `${u.user}@${u.host}`),
            onChange: (_, rows) => {
              setSelectedUsers(rows)
            },
          }}
          onRow={() => ({})}
        />
      )}
    </div>
  )
}

export default UserManager
