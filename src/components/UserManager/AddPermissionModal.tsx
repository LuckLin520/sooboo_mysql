import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { Modal, Tree, Checkbox, Spin } from 'antd'
import type { TreeProps } from 'antd'
import { DatabaseOutlined, TableOutlined, LinkOutlined } from '@ant-design/icons'
import dbService from '@/services/MysqlService'
import dbConnectionService from '@/services/dbConnectionService'
import { UserPermission } from './sqlGenerator'

interface AddPermissionModalProps {
  open: boolean
  dataSourceId: string
  existingPermissions: UserPermission[]
  dbPrivilegeNames: string[]
  tablePrivilegeNames: string[]
  onOk: (permissions: UserPermission[]) => void
  onCancel: () => void
}

const AddPermissionModal: React.FC<AddPermissionModalProps> = ({
  open,
  dataSourceId,
  existingPermissions,
  dbPrivilegeNames,
  tablePrivilegeNames,
  onOk,
  onCancel,
}) => {
  const [treeData, setTreeData] = useState<TreeProps['treeData']>([])
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [checkedPrivileges, setCheckedPrivileges] = useState<string[]>([])
  const [loading, setLoading] = useState(false)

  // 已存在的权限 key 集合，用于禁用
  const existingKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const p of existingPermissions) {
      if (p.table === '*') {
        keys.add(`db:${p.database}`)
      } else {
        keys.add(`db:${p.database}:table:${p.table}`)
      }
    }
    return keys
  }, [existingPermissions])

  // 数据源名称
  const dataSourceName = dbConnectionService.getById(dataSourceId)?.name || dataSourceId

  // 判断当前选中的是否都是数据库级别（用于决定显示哪些权限），排除已存在的
  const newSelectedKeys = selectedKeys.filter(key => !existingKeys.has(key) && !key.startsWith('source:'))
  const isAllDbLevel = newSelectedKeys.length === 0 || newSelectedKeys.every(key => !key.includes(':table:'))

  // 默认展示数据库级别权限
  const currentPrivNames = isAllDbLevel ? dbPrivilegeNames : tablePrivilegeNames

  const fetchTreeData = useCallback(async () => {
    setLoading(true)
    try {
      const databases = await dbService.getAllDatabases(dataSourceId)
      // 并发拉取每个库的表，避免库数量多时串行等待
      const dbResults = await Promise.all(
        databases.map(async (db) => {
          try {
            const tables = await dbService.getAllTables(dataSourceId, db)
            return { db, tables }
          } catch {
            return { db, tables: [] as Awaited<ReturnType<typeof dbService.getAllTables>> }
          }
        })
      )

      const dbNodes: NonNullable<TreeProps['treeData']> = []
      for (const { db, tables } of dbResults) {
        const dbDisabled = existingKeys.has(`db:${db}`)
        dbNodes.push({
          key: `db:${db}`,
          title: db,
          icon: <DatabaseOutlined />,
          disabled: dbDisabled,
          children: tables.map((table) => {
            const tableKey = `db:${db}:table:${table.name}`
            return {
              key: tableKey,
              title: table.name,
              icon: <TableOutlined />,
              // 父级数据库已经被授予则整张表也不允许单独勾选
              disabled: dbDisabled || existingKeys.has(tableKey),
            }
          }),
        })
      }

      // 最外层为数据源名称，不显示 checkbox，用图标替代
      setTreeData([{
        key: `source:${dataSourceId}`,
        title: dataSourceName,
        icon: <LinkOutlined style={{ color: 'var(--ant-color-primary)' }} />,
        checkable: false,
        children: dbNodes,
      }])
    } catch {
      setTreeData([])
    } finally {
      setLoading(false)
    }
  }, [dataSourceId, dataSourceName, existingKeys])

  useEffect(() => {
    if (open) {
      setCheckedPrivileges([])
      setSelectedKeys([])
      fetchTreeData()
    }
  }, [open, fetchTreeData])

  const handleOk = () => {
    const newPermissions: UserPermission[] = []
    let idCounter = Date.now()

    for (const key of newSelectedKeys) {
      const dbMatch = key.match(/^db:([^:]+)$/)
      const tableMatch = key.match(/^db:([^:]+):table:(.+)$/)

      let database = ''
      let table = ''

      if (tableMatch) {
        database = tableMatch[1]
        table = tableMatch[2]
      } else if (dbMatch) {
        database = dbMatch[1]
        table = '*'
      } else {
        continue
      }

      // 根据级别过滤权限
      const availablePrivs = table === '*' ? dbPrivilegeNames : tablePrivilegeNames
      const filteredPrivs = checkedPrivileges.filter(p => availablePrivs.includes(p))

      newPermissions.push({
        id: `new_${idCounter++}`,
        database,
        table,
        privileges: filteredPrivs,
      })
    }

    onOk(newPermissions)
  }

  const handlePrivilegeChange = (priv: string, checked: boolean) => {
    setCheckedPrivileges(prev =>
      checked ? [...prev, priv] : prev.filter(p => p !== priv)
    )
  }

  const handleCheckAll = (checked: boolean) => {
    setCheckedPrivileges(checked ? [...currentPrivNames] : [])
  }

  return (
    <Modal
      title="添加权限"
      open={open}
      onOk={handleOk}
      onCancel={onCancel}
      width={900}
      okButtonProps={{ disabled: newSelectedKeys.length === 0 }}
    >
      <div style={{ display: 'flex', gap: 16, height: 400 }}>
        <div style={{ flex: 1, border: '1px solid #e8e8e8', borderRadius: 4, overflow: 'auto', padding: 8 }}>
          {loading ? (
            <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
          ) : (
            <Tree
              checkable
              showIcon
              checkedKeys={selectedKeys}
              selectedKeys={[]}
              onCheck={(checked) => {
                const keys = (checked as { checked: string[] }).checked
                setSelectedKeys(keys)
              }}
              onSelect={(_keys, info) => {
                // 点击节点名称时也触发选中/取消
                if (info.node.key.toString().startsWith('source:')) return
                // 禁用节点（已授予权限的库/表）不允许选中
                if ((info.node as { disabled?: boolean }).disabled) return
                const key = info.node.key as string
                setSelectedKeys(prev =>
                  prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
                )
              }}
              treeData={treeData}
              defaultExpandedKeys={[`source:${dataSourceId}`]}
              checkStrictly
              style={{ fontSize: 13 }}
            />
          )}
        </div>
        <div style={{ flex: 1, border: '1px solid #e8e8e8', borderRadius: 4, overflow: 'auto', padding: 8 }}>
          <div style={{ marginBottom: 8, borderBottom: '1px solid #e8e8e8', paddingBottom: 4 }}>
            <Checkbox
              checked={currentPrivNames.length > 0 && checkedPrivileges.filter(p => currentPrivNames.includes(p)).length === currentPrivNames.length}
              indeterminate={checkedPrivileges.filter(p => currentPrivNames.includes(p)).length > 0 && checkedPrivileges.filter(p => currentPrivNames.includes(p)).length < currentPrivNames.length}
              onChange={(e) => handleCheckAll(e.target.checked)}
            >
              全选
            </Checkbox>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
            {currentPrivNames.map(priv => (
              <Checkbox
                key={priv}
                checked={checkedPrivileges.includes(priv)}
                onChange={(e) => handlePrivilegeChange(priv, e.target.checked)}
              >
                {priv}
              </Checkbox>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}

export default AddPermissionModal
