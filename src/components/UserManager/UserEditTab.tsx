import React, { useState, useEffect, useMemo, useRef } from 'react'
import { Input, InputNumber, Checkbox, Tabs, Button, Select, Spin } from 'antd'
import { SaveOutlined } from '@ant-design/icons'
import PermissionTab from './PermissionTab'
import {
  UserData,
  UserPermission,
  MySQLUser,
  PrivilegeInfo,
  isDbLevelPrivilege,
  isTableLevelPrivilege,
  generateCreateUserSQL,
  generateAlterUserSQL,
} from './sqlGenerator'
import userService from '@/services/UserService'
import dbService from '@/services/MysqlService'
import messageService from '@/services/messageService'

interface UserEditTabProps {
  dataSourceId: string
  editUser?: MySQLUser | null
  onModified: (isModified: boolean) => void
  onSave: () => void
}

const defaultUserData: UserData = {
  user: '',
  host: '%',
  plugin: '',
  password: '',
  confirmPassword: '',
  maxQuestions: 0,
  maxUpdates: 0,
  maxConnections: 0,
  maxUserConnections: 0,
  sslType: '',
  sslCipher: '',
  x509Issuer: '',
  x509Subject: '',
  serverPrivileges: [],
  permissions: [],
}

const UserEditTab: React.FC<UserEditTabProps> = ({
  dataSourceId,
  editUser,
  onModified,
  onSave,
}) => {
  const [activeTab, setActiveTab] = useState('general')
  const [formData, setFormData] = useState<UserData>({ ...defaultUserData })
  const [originalServerPrivileges, setOriginalServerPrivileges] = useState<string[]>([])
  const [originalPermissions, setOriginalPermissions] = useState<UserPermission[]>([])
  const [originalPlugin, setOriginalPlugin] = useState('')
  const [originalResourceLimits, setOriginalResourceLimits] = useState({
    maxQuestions: 0,
    maxUpdates: 0,
    maxConnections: 0,
    maxUserConnections: 0,
  })
  const [originalSsl, setOriginalSsl] = useState({
    sslType: '',
    sslCipher: '',
    x509Issuer: '',
    x509Subject: '',
  })
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [authPlugins, setAuthPlugins] = useState<string[]>([])
  const [privilegeInfos, setPrivilegeInfos] = useState<PrivilegeInfo[]>([])
  const initialized = useRef(false)

  const isEditMode = !!editUser

  const serverPrivilegeNames = privilegeInfos.map(p => p.name)
  const dbPrivilegeNames = privilegeInfos.filter(isDbLevelPrivilege).map(p => p.name)
  const tablePrivilegeNames = privilegeInfos.filter(isTableLevelPrivilege).map(p => p.name)

  useEffect(() => {
    if (initialized.current) return
    initialized.current = true

    const fetchPlugins = async () => {
      try {
        const serverInfo = await dbService.getServerInfo(dataSourceId)
        const version = serverInfo?.version || ''
        const majorVersion = parseInt(version.split('.')[0], 10) || 5

        let plugins: string[] = []
        try {
          const rows = await dbService.execute(dataSourceId,
            `SELECT PLUGIN_NAME FROM information_schema.PLUGINS WHERE PLUGIN_TYPE = 'AUTHENTICATION' ORDER BY PLUGIN_NAME;`,
            undefined,
            false
          )
          if (Array.isArray(rows) && rows.length > 0) {
            plugins = rows.map((r: Record<string, string>) => r.PLUGIN_NAME || r.plugin_name || '')
            .filter(Boolean)
          }
        } catch {
          // 查询失败保持空列表
        }

        setAuthPlugins(plugins)

        if (!editUser && plugins.length > 0) {
          const defaultPlugin = majorVersion >= 8 ? 'caching_sha2_password' : 'mysql_native_password'
          setFormData(prev => ({ ...prev, plugin: plugins.includes(defaultPlugin) ? defaultPlugin : plugins[0] }))
        }
      } catch {
        setAuthPlugins([])
      }
    }

    fetchPlugins()

    if (editUser) {
      // mysql2 对 BIGINT/IFNULL 列可能返回字符串，统一归一化为数字
      const mq = Number(editUser.maxQuestions) || 0
      const mu = Number(editUser.maxUpdates) || 0
      const mc = Number(editUser.maxConnections) || 0
      const muc = Number(editUser.maxUserConnections) || 0
      // mysql.user.ssl_type 取值: ''(无) | 'ANY' | 'X509' | 'SPECIFIED'
      const sslType = (editUser.sslType || '').toUpperCase()
      const sslCipher = editUser.sslCipher || ''
      const x509Issuer = editUser.x509Issuer || ''
      const x509Subject = editUser.x509Subject || ''
      const initData: UserData = {
        user: editUser.user,
        host: editUser.host,
        plugin: editUser.plugin,
        password: '',
        confirmPassword: '',
        maxQuestions: mq,
        maxUpdates: mu,
        maxConnections: mc,
        maxUserConnections: muc,
        sslType,
        sslCipher,
        x509Issuer,
        x509Subject,
        serverPrivileges: [],
        permissions: [],
      }
      setFormData(initData)
      setOriginalPlugin(editUser.plugin)
      setOriginalResourceLimits({
        maxQuestions: mq,
        maxUpdates: mu,
        maxConnections: mc,
        maxUserConnections: muc,
      })
      setOriginalSsl({ sslType, sslCipher, x509Issuer, x509Subject })
      setActiveTab('general')

      setLoading(true)
      userService.getPrivileges(dataSourceId).then(privs => {
        setPrivilegeInfos(privs)
        const allPrivNames = privs.map(p => p.name)
        const dbPrivNames = privs.filter(isDbLevelPrivilege).map(p => p.name)
        return Promise.all([
          userService.getUserServerPrivileges(dataSourceId, editUser.user, editUser.host, allPrivNames),
          userService.getUserDbPrivileges(dataSourceId, editUser.user, editUser.host, dbPrivNames),
        ] as [Promise<string[]>, Promise<UserPermission[]>])
      }).then(([serverPrivs, dbPerms]: [string[], UserPermission[]]) => {
        setFormData(prev => ({
          ...prev,
          serverPrivileges: serverPrivs,
          permissions: dbPerms,
        }))
        setOriginalServerPrivileges(serverPrivs)
        setOriginalPermissions(dbPerms)
        setLoading(false)
      }).catch(() => {
        setLoading(false)
      })
    } else {
      // 新建模式：只需拉权限元数据
      userService.getPrivileges(dataSourceId).then(privs => {
        setPrivilegeInfos(privs)
      }).catch(() => {
        setPrivilegeInfos([])
      })
      setFormData({ ...defaultUserData })
      setOriginalServerPrivileges([])
      setOriginalPermissions([])
      setOriginalPlugin('')
      setOriginalResourceLimits({
        maxQuestions: 0,
        maxUpdates: 0,
        maxConnections: 0,
        maxUserConnections: 0,
      })
      setOriginalSsl({ sslType: '', sslCipher: '', x509Issuer: '', x509Subject: '' })
      setActiveTab('general')
    }
  }, [dataSourceId, editUser])

  const updateField = <K extends keyof UserData>(key: K, value: UserData[K]) => {
    setFormData(prev => ({ ...prev, [key]: value }))
  }

  const handleToggleServerPrivilege = (priv: string, checked: boolean) => {
    setFormData(prev => ({
      ...prev,
      serverPrivileges: checked
        ? [...prev.serverPrivileges, priv]
        : prev.serverPrivileges.filter(p => p !== priv),
    }))
  }

  const sqlPreview = useMemo(() => {
    try {
      if (isEditMode && editUser) {
        return generateAlterUserSQL(
          editUser.user, editUser.host, originalPlugin,
          formData,
          originalServerPrivileges,
          originalPermissions,
          originalResourceLimits,
          originalSsl,
        )
      }
      return generateCreateUserSQL(formData)
    } catch (e) {
      return `-- SQL 生成错误: ${(e as Error).message}`
    }
  }, [formData, isEditMode, editUser, originalServerPrivileges, originalPermissions, originalPlugin, originalResourceLimits, originalSsl])

  // 追踪修改状态
  const isFormModified = useMemo(() => {
    if (isEditMode) {
      return sqlPreview.trim().length > 0
    }
    return true
  }, [sqlPreview, isEditMode])

  useEffect(() => {
    onModified(isFormModified)
  }, [isFormModified, onModified])

  const handleSave = async () => {
    if (!formData.user.trim()) {
      messageService.warning('请输入用户名')
      return
    }
    if (!isEditMode) {
      if (!formData.password) {
        messageService.warning('请输入密码')
        return
      }
      if (formData.password !== formData.confirmPassword) {
        messageService.warning('两次输入的密码不一致')
        return
      }
    } else if (formData.password && formData.password !== formData.confirmPassword) {
      messageService.warning('两次输入的密码不一致')
      return
    }
    // 编辑模式下若没有任何变更，直接提示并退出，避免误显示「修改成功」
    if (isEditMode && !sqlPreview.trim()) {
      messageService.info('没有需要保存的修改')
      return
    }

    try {
      setSaving(true)
      await userService.executeStatements(dataSourceId, sqlPreview)
      messageService.success(isEditMode ? '用户修改成功' : '用户创建成功')
      onModified(false)
      onSave()
    } catch (error) {
      messageService.error(`操作失败: ${(error as Error).message}`)
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', justifyContent: 'flex-start', padding: '8px 12px', borderBottom: '1px solid #f0f0f0', flexShrink: 0 }}>
        <Button type="primary" icon={<SaveOutlined />} onClick={handleSave} loading={saving}>
          保存
        </Button>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: '12px' }}>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'general',
              label: '常规',
              children: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 500 }}>
                  <div style={{ display: 'flex', gap: 12 }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>用户名</label>
                      <Input
                        value={formData.user}
                        onChange={e => updateField('user', e.target.value)}
                        placeholder="用户名"
                      />
                    </div>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>主机</label>
                      <Input
                        value={formData.host}
                        onChange={e => updateField('host', e.target.value)}
                        onBlur={() => {
                          // 失焦时若 host 为空，回退为 '%'，避免生成 'user'@'' 这种语义不明的账户
                          if (!formData.host.trim()) updateField('host', '%')
                        }}
                        placeholder="%"
                      />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 12 }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>密码</label>
                      <Input.Password
                        value={formData.password}
                        onChange={e => updateField('password', e.target.value)}
                        placeholder={isEditMode ? '留空则不修改' : '请输入密码'}
                      />
                    </div>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>确认密码</label>
                      <Input.Password
                        value={formData.confirmPassword}
                        onChange={e => updateField('confirmPassword', e.target.value)}
                        placeholder="请再次输入密码"
                      />
                    </div>
                  </div>
                  <div>
                    <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>插件</label>
                    <Select
                      value={formData.plugin}
                      onChange={v => updateField('plugin', v)}
                      style={{ width: '100%' }}
                      options={authPlugins.map(p => ({ value: p, label: p }))}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>密码过期策略</label>
                    <Input value="DEFAULT" disabled />
                  </div>
                </div>
              ),
            },
            {
              key: 'advanced',
              label: '高级',
              children: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 500 }}>
                  <div style={{ display: 'flex', gap: 12 }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>每小时最大查询数</label>
                      <InputNumber
                        value={formData.maxQuestions}
                        onChange={v => updateField('maxQuestions', v ?? 0)}
                        min={0}
                        style={{ width: '100%' }}
                      />
                    </div>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>每小时最大更新数</label>
                      <InputNumber
                        value={formData.maxUpdates}
                        onChange={v => updateField('maxUpdates', v ?? 0)}
                        min={0}
                        style={{ width: '100%' }}
                      />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 12 }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>每小时最大连接数</label>
                      <InputNumber
                        value={formData.maxConnections}
                        onChange={v => updateField('maxConnections', v ?? 0)}
                        min={0}
                        style={{ width: '100%' }}
                      />
                    </div>
                    <div style={{ flex: 1 }}>
                      <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>最大用户连接数</label>
                      <InputNumber
                        value={formData.maxUserConnections}
                        onChange={v => updateField('maxUserConnections', v ?? 0)}
                        min={0}
                        style={{ width: '100%' }}
                      />
                    </div>
                  </div>
                  <div>
                    <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>SSL 类型</label>
                    <Select
                      value={formData.sslType || ''}
                      onChange={v => updateField('sslType', v)}
                      style={{ width: '100%' }}
                      options={[
                        { value: '', label: '无（不要求 SSL）' },
                        { value: 'ANY', label: 'ANY（要求 SSL 连接）' },
                        { value: 'X509', label: 'X509（要求 X509 证书）' },
                        { value: 'SPECIFIED', label: 'SPECIFIED（指定证书属性）' },
                      ]}
                    />
                  </div>
                  {formData.sslType === 'SPECIFIED' && (
                    <>
                      <div>
                        <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>证书 Subject</label>
                        <Input
                          value={formData.x509Subject}
                          onChange={e => updateField('x509Subject', e.target.value)}
                          placeholder="/C=CN/ST=.../CN=..."
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>证书 Issuer</label>
                        <Input
                          value={formData.x509Issuer}
                          onChange={e => updateField('x509Issuer', e.target.value)}
                          placeholder="/C=CN/ST=.../CN=..."
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', marginBottom: 4, fontSize: 13 }}>Cipher</label>
                        <Input
                          value={formData.sslCipher}
                          onChange={e => updateField('sslCipher', e.target.value)}
                          placeholder="例如 EDH-RSA-DES-CBC3-SHA"
                        />
                      </div>
                    </>
                  )}
                </div>
              ),
            },
            {
              key: 'serverPrivileges',
              label: '服务器权限',
              children: (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 4 }}>
                  {serverPrivilegeNames.map(priv => (
                    <Checkbox
                      key={priv}
                      checked={formData.serverPrivileges.includes(priv)}
                      onChange={(e) => handleToggleServerPrivilege(priv, e.target.checked)}
                    >
                      {priv}
                    </Checkbox>
                  ))}
                </div>
              ),
            },
            {
              key: 'permissions',
              label: '权限',
              children: (
                <PermissionTab
                  dataSourceId={dataSourceId}
                  permissions={formData.permissions}
                  onPermissionsChange={(perms) => updateField('permissions', perms)}
                  dbPrivilegeNames={dbPrivilegeNames}
                  tablePrivilegeNames={tablePrivilegeNames}
                />
              ),
            },
            {
              key: 'sql',
              label: 'SQL 预览',
              children: (
                <pre style={{
                  backgroundColor: '#f5f5f5',
                  padding: 12,
                  borderRadius: 4,
                  whiteSpace: 'pre-wrap',
                  fontSize: 13,
                  maxHeight: 500,
                  overflow: 'auto',
                }}>
                  {sqlPreview}
                </pre>
              ),
            },
          ]}
        />
      </div>
    </div>
  )
}

export default UserEditTab
