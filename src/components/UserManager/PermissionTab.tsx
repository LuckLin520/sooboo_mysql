import React, { useState } from 'react'
import { Table, Button, Checkbox } from 'antd'
import { PlusOutlined, DeleteOutlined, DatabaseOutlined, TableOutlined } from '@ant-design/icons'
import type { TableColumnsType } from 'antd'
import { UserPermission } from './sqlGenerator'
import AddPermissionModal from './AddPermissionModal'

interface PermissionTabProps {
  dataSourceId: string
  permissions: UserPermission[]
  onPermissionsChange: (permissions: UserPermission[]) => void
  dbPrivilegeNames: string[]
  tablePrivilegeNames: string[]
}

const PermissionTab: React.FC<PermissionTabProps> = ({
  dataSourceId,
  permissions,
  onPermissionsChange,
  dbPrivilegeNames,
  tablePrivilegeNames,
}) => {
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([])

  const handleTogglePrivilege = (permId: string, priv: string, checked: boolean) => {
    onPermissionsChange(
      permissions.map(p => {
        if (p.id !== permId) return p
        return {
          ...p,
          privileges: checked
            ? [...p.privileges, priv]
            : p.privileges.filter(v => v !== priv),
        }
      })
    )
  }

  const handleAddPermissions = (newPerms: UserPermission[]) => {
    onPermissionsChange([...permissions, ...newPerms])
    setAddModalOpen(false)
  }

  const handleDeleteSelected = () => {
    onPermissionsChange(permissions.filter(p => !selectedRowKeys.includes(p.id)))
    setSelectedRowKeys([])
  }

  // 获取当前行可用的权限列表（数据库级别用 dbPrivilegeNames，表级别用 tablePrivilegeNames）
  const getAvailablePrivs = (record: UserPermission): string[] => {
    return record.table === '*' ? dbPrivilegeNames : tablePrivilegeNames
  }

  const columns: TableColumnsType<UserPermission> = [
    {
      title: '类型',
      key: 'type',
      width: 50,
      align: 'center',
      fixed: 'left',
      render: (_, record: UserPermission) => (
        record.table === '*'
          ? <DatabaseOutlined title="数据库级别" />
          : <TableOutlined title="表级别" />
      ),
    },
    {
      title: '数据库',
      dataIndex: 'database',
      key: 'database',
      fixed: 'left',
    },
    {
      title: '名称',
      dataIndex: 'table',
      key: 'table',
      fixed: 'left',
      render: (val: string) => val === '*' ? '* (所有表)' : val,
    },
    ...dbPrivilegeNames.map(priv => ({
      title: priv,
      key: priv,
      align: 'center' as const,
      // onHeaderCell: () => ({ style: { whiteSpace: 'nowrap' } }),
      render: (_: unknown, record: UserPermission) => {
        const available = getAvailablePrivs(record)
        const disabled = !available.includes(priv)
        return (
          <Checkbox
            checked={record.privileges.includes(priv)}
            disabled={disabled}
            onChange={disabled ? undefined : (e) => handleTogglePrivilege(record.id, priv, e.target.checked)}
          />
        )
      },
    })),
  ]

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <Button icon={<PlusOutlined />} size="small" type="primary" ghost onClick={() => setAddModalOpen(true)}>
          添加权限
        </Button>
        <Button
          icon={<DeleteOutlined />}
          size="small"
          danger
          disabled={selectedRowKeys.length === 0}
          onClick={handleDeleteSelected}
        >
          删除权限
        </Button>
      </div>
      <Table
        dataSource={permissions}
        columns={columns}
        rowKey="id"
        pagination={false}
        scroll={{ x: 'max-content' }}
        size="small"
        rowSelection={{
          type: 'checkbox',
          selectedRowKeys,
          columnWidth: 30,
          onChange: (keys) => setSelectedRowKeys(keys as string[]),
        }}
      />
      <AddPermissionModal
        open={addModalOpen}
        dataSourceId={dataSourceId}
        existingPermissions={permissions}
        dbPrivilegeNames={dbPrivilegeNames}
        tablePrivilegeNames={tablePrivilegeNames}
        onOk={handleAddPermissions}
        onCancel={() => setAddModalOpen(false)}
      />
    </div>
  )
}

export default PermissionTab
