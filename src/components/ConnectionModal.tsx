import React, { useState, useEffect } from 'react'
import { Modal, Form, Input, Checkbox, Button, Tabs, Space } from 'antd'
import { FolderOpenOutlined, PlusOutlined, CloseOutlined } from '@ant-design/icons'
import { DbConfig, DbSslConfig } from '@/types/db'

import { DbConnection } from '@/services/dbConnectionService'

interface ConnectionModalProps {
  visible: boolean
  onCancel: () => void
  onComplete: (data: DbConfig) => void
  onTest: (config: DbConfig) => void
  editingConnection?: DbConnection | null
}

// 证书文件选择 filter,常见扩展名优先
const CERT_FILE_FILTERS: { name: string; extensions: string[] }[] = [
  { name: '证书文件', extensions: ['pem', 'crt', 'cer', 'key'] },
  { name: '所有文件', extensions: ['*'] },
]

const ConnectionModal: React.FC<ConnectionModalProps> = ({ visible, onCancel, onComplete, onTest, editingConnection }) => {
  const [form] = Form.useForm()
  const [connectionType] = useState('host')
  const [databaseValue, setDatabaseValue] = useState('')
  // 控制是否显示 SSL Tab。打开 SSL Tab 即视为"在该连接上启用 SSL 配置入口",
  // 实际是否启用还取决于 SSL Tab 内的"启用 SSL"勾选框
  const [sslEnabled, setSslEnabled] = useState(false)
  // 当前激活的 Tab,新增/关闭 SSL Tab 时需要切换
  const [activeKey, setActiveKey] = useState<string>('main')

  useEffect(() => {
    if (visible && editingConnection) {
      setDatabaseValue(editingConnection.database || '');
      const ssl: DbSslConfig | undefined = editingConnection.ssl;
      setSslEnabled(!!ssl);
      // 重新打开弹窗时,默认聚焦"主要"Tab,不要停留在上次关闭时的 Tab
      setActiveKey('main');
      form.setFieldsValue({
        name: editingConnection.name,
        host: editingConnection.host,
        port: String(editingConnection.port),
        user: editingConnection.user,
        password: editingConnection.isSave ? editingConnection.password : '',
        database: editingConnection.database,
        isShowAll: editingConnection.isShowAll,
        isSave: editingConnection.isSave,
        sslEnabled: ssl?.enabled ?? true,
        sslVerifyServerCert: ssl?.verifyServerCert ?? true,
        sslCa: ssl?.ca || '',
        sslCert: ssl?.cert || '',
        sslKey: ssl?.key || '',
      });
    } else if (visible && !editingConnection) {
      setDatabaseValue('');
      setSslEnabled(false);
      setActiveKey('main');
      form.resetFields();
      form.setFieldsValue({
        host: 'localhost',
        port: '3306',
        isShowAll: true,
        sslEnabled: true,
        sslVerifyServerCert: true,
        sslCa: '',
        sslCert: '',
        sslKey: '',
      });
    }
  }, [visible, editingConnection, form]);

  const handleDatabaseChange = (value: string) => {
    setDatabaseValue(value);
    if (value) {
      form.setFieldsValue({ isShowAll: false });
    } else {
      form.setFieldsValue({ isShowAll: true });
    }
  };

  /**
   * 把表单字段平铺式的 sslXxx 字段聚合成 DbConfig.ssl 对象;
   * 未打开 SSL Tab 或未勾选"启用 SSL"时返回 undefined,DbConfig 上不带 ssl 字段。
   */
  const buildSslPayload = (values: Record<string, unknown>): DbSslConfig | undefined => {
    if (!sslEnabled || !values.sslEnabled) return undefined;
    return {
      enabled: true,
      verifyServerCert: !!values.sslVerifyServerCert,
      ca: (values.sslCa as string) || '',
      cert: (values.sslCert as string) || '',
      key: (values.sslKey as string) || '',
    };
  };

  /**
   * 剥离表单中临时的 sslXxx 字段,转换成最终 DbConfig
   * 注:返回值还会带上 `name` 字段(host 兜底),由上层 dbConnectionService 消费
   */
  const toDbConfig = (values: Record<string, unknown>): DbConfig => {
    const { sslEnabled, sslVerifyServerCert, sslCa, sslCert, sslKey, ...rest } = values;
    void sslEnabled; void sslVerifyServerCert; void sslCa; void sslCert; void sslKey;
    const r = rest as Record<string, unknown>;
    return {
      ...(r as unknown as DbConfig),
      name: (r.name as string) || (r.host as string),
      ssl: buildSslPayload(values),
    } as DbConfig & { name: string };
  };

  const handleComplete = () => {
    form.validateFields().then(values => {
      // 编辑模式下密码没改(留空) → 沿用旧密码,避免覆盖
      if (editingConnection && !values.password) {
        values.password = editingConnection.password || ''
      }
      onComplete(toDbConfig(values))
    })
  }

  const handleTest = () => {
    form.validateFields().then(values => {
      // 编辑测试时密码为空 → 用旧密码
      if (editingConnection && !values.password) {
        values.password = editingConnection.password || ''
      }
      onTest(toDbConfig(values))
    })
  }

  /**
   * 通过主进程 dialog:pickFile 让用户选择证书文件,选中后回填到对应表单字段
   */
  const pickCertFile = async (fieldName: 'sslCa' | 'sslCert' | 'sslKey') => {
    try {
      const filePath: string = await window.ipcRenderer.invoke('dialog:pickFile', { filters: CERT_FILE_FILTERS })
      if (filePath) {
        form.setFieldValue(fieldName, filePath);
      }
    } catch (e) {
      console.error('选择证书文件失败:', e)
    }
  };

  /** 点击 +SSL 按钮 → 显示 SSL Tab 并自动跳转到 SSL 页 */
  const handleAddSsl = () => {
    setSslEnabled(true);
    setActiveKey('ssl');
  };

  /** 点击 SSL Tab 上的 × 关闭按钮 → 切回"主要"并隐藏 SSL Tab */
  const handleRemoveSsl = (e: React.MouseEvent) => {
    e.stopPropagation();
    setSslEnabled(false);
    setActiveKey('main');
  };

  return (
    <Modal
      title={editingConnection ? "编辑数据源" : "连接到数据库"}
      open={visible}
      onCancel={onCancel}
      footer={null}
      width={600}
    >
      <div className="mb-4">
        <h3>MySQL 连接设置</h3>
      </div>

      <Tabs
        activeKey={activeKey}
        onChange={setActiveKey}
        // +SSL 按钮只在未显示 SSL Tab 时出现,已显示则隐藏;SSL Tab 自带 × 关闭按钮
        tabBarExtraContent={{
          right: !sslEnabled ? (
            <Button size="small" type="primary" ghost icon={<PlusOutlined />} onClick={handleAddSsl}>
              SSL
            </Button>
          ) : null,
        }}
        items={[
          {
            key: 'main',
            label: <span>&nbsp;主要&nbsp;</span>,
            children: (
              <Form form={form} layout="horizontal" labelAlign="left">
                <div className="mb-2">
                  <h4 style={{ fontWeight: 'bold' }}>Server</h4>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
                  <Form.Item
                    label="连接名称:"
                    name="name"
                    colon={false}
                    style={{ marginBottom: 0, flex: 1, alignItems: 'center' }}
                    labelCol={{ style: { width: 92 } }}
                    wrapperCol={{ flex: 1 }}
                  >
                    <Input style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item
                    label=" "
                    colon={false}
                    style={{ marginBottom: 0, marginLeft: '16px', alignItems: 'center' }}
                    labelCol={{ style: { width: 52 } }}
                    wrapperCol={{ style: { width: 100 } }}
                  >
                  </Form.Item>
                </div>

                {connectionType === 'url' && (
                  <Form.Item
                    label="URL:"
                    name="url"
                    initialValue="jdbc:mysql://localhost:3306"
                    colon={false}
                    style={{ marginBottom: '8px', alignItems: 'center' }}
                    labelCol={{ style: { width: 92 } }}
                    wrapperCol={{ flex: 1 }}
                  >
                    <Input style={{ width: '100%' }} />
                  </Form.Item>
                )}

                {connectionType === 'host' && (
                  <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
                    <Form.Item
                      label="服务器地址:"
                      name="host"
                      initialValue="localhost"
                      colon={false}
                      style={{ marginBottom: 0, flex: 1, alignItems: 'center' }}
                      labelCol={{ style: { width: 92 } }}
                      wrapperCol={{ flex: 1 }}
                    >
                      <Input style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item
                      label="端口:"
                      name="port"
                      initialValue="3306"
                      colon={false}
                      style={{ marginBottom: 0, marginLeft: '16px', alignItems: 'center' }}
                      labelCol={{ style: { width: 52 } }}
                      wrapperCol={{ style: { width: 100 } }}
                    >
                      <Input style={{ width: '100%' }} />
                    </Form.Item>
                  </div>
                )}

                <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
                  <Form.Item
                    label="数据库:"
                    name="database"
                    colon={false}
                    style={{ marginBottom: 0, flex: 1, alignItems: 'center' }}
                    labelCol={{ style: { width: 92 } }}
                    wrapperCol={{ flex: 1 }}
                  >
                    <Input style={{ flex: 1 }} onChange={(e) => handleDatabaseChange(e.target.value)} />
                  </Form.Item>
                  <Form.Item
                    label=" "
                    name="isShowAll"
                    initialValue={true}
                    valuePropName='checked'
                    colon={false}
                    style={{ marginBottom: 0, marginLeft: '16px', alignItems: 'center' }}
                    labelCol={{ style: { width: 52 } }}
                    wrapperCol={{ style: { width: 100 } }}
                  >
                    <Checkbox style={{ marginLeft: '-52px', whiteSpace: 'nowrap' }} disabled={!!databaseValue}>Show all databases</Checkbox>
                  </Form.Item>
                </div>




                <div className="mt-3 mb-2">
                  <h4 style={{ fontWeight: 'bold' }}>认证</h4>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
                  <Form.Item
                    label="用户名:"
                    name="user"
                    colon={false}
                    style={{ marginBottom: 0, flex: 1, alignItems: 'center' }}
                    labelCol={{ style: { width: 92 } }}
                    wrapperCol={{ flex: 1 }}
                  >
                    <Input style={{ flex: 1 }} />
                  </Form.Item>
                  <Form.Item
                    label=" "
                    colon={false}
                    style={{ marginBottom: 0, marginLeft: '16px', alignItems: 'center' }}
                    labelCol={{ style: { width: 52 } }}
                    wrapperCol={{ style: { width: 100 } }}
                  >
                  </Form.Item>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
                  <Form.Item
                    label="密码:"
                    name="password"
                    colon={false}
                    style={{ marginBottom: 0, flex: 1, alignItems: 'center' }}
                    labelCol={{ style: { width: 92 } }}
                    wrapperCol={{ flex: 1 }}
                  >
                    <Input.Password style={{ flex: 1 }} />
                  </Form.Item>
                  <Form.Item
                    label=" "
                    name="isSave"
                    valuePropName='checked'
                    colon={false}
                    style={{ marginBottom: 0, marginLeft: '16px', alignItems: 'center' }}
                    labelCol={{ style: { width: 52 } }}
                    wrapperCol={{ style: { width: 100 } }}
                  >
                    <Checkbox style={{ marginLeft: '-52px' }}>保存密码</Checkbox>
                  </Form.Item>
                </div>

              </Form>
            ),
          },
          ...(sslEnabled ? [{
            key: 'ssl',
            label: (
              <span>
                &nbsp;
                SSL
                <CloseOutlined
                  onClick={handleRemoveSsl}
                  style={{ marginLeft: 6, fontSize: 10, color: '#999', cursor: 'pointer' }}
                />
              </span>
            ),
            children: (
              <Form form={form} layout="horizontal" labelAlign="left">
                <div className="mb-2">
                  <h4 style={{ fontWeight: 'bold' }}>SSL/TLS</h4>
                  <div style={{ color: '#999', fontSize: 12, marginBottom: 8 }}>
                    所有SSL参数都是可选的，如果服务器配置需要SSL证书，则必须指定SSL证书。
                  </div>
                </div>

                <Form.Item
                  label=" "
                  name="sslEnabled"
                  valuePropName="checked"
                  colon={false}
                  style={{ marginBottom: 8 }}
                  labelCol={{ style: { width: 92 } }}
                  wrapperCol={{ flex: 1 }}
                >
                  <Checkbox>启用 SSL</Checkbox>
                </Form.Item>

                <Form.Item
                  label=" "
                  name="sslVerifyServerCert"
                  valuePropName="checked"
                  colon={false}
                  style={{ marginBottom: 16 }}
                  labelCol={{ style: { width: 92 } }}
                  wrapperCol={{ flex: 1 }}
                >
                  <Checkbox>验证服务器证书</Checkbox>
                </Form.Item>

                <Form.Item
                  label="CA 证书:"
                  name="sslCa"
                  colon={false}
                  style={{ marginBottom: 8 }}
                  labelCol={{ style: { width: 102 } }}
                  wrapperCol={{ flex: 1 }}
                >
                  <Input
                    placeholder="选择 CA 证书文件 (如 ca.pem)"
                    addonAfter={
                      <FolderOpenOutlined onClick={() => pickCertFile('sslCa')} style={{ cursor: 'pointer' }} />
                    }
                  />
                </Form.Item>

                <Form.Item
                  label="客户端证书:"
                  name="sslCert"
                  colon={false}
                  style={{ marginBottom: 8 }}
                  labelCol={{ style: { width: 102 } }}
                  wrapperCol={{ flex: 1 }}
                  tooltip="仅 mTLS 双向认证需要"
                >
                  <Input
                    placeholder="可选"
                    addonAfter={
                      <FolderOpenOutlined onClick={() => pickCertFile('sslCert')} style={{ cursor: 'pointer' }} />
                    }
                  />
                </Form.Item>

                <Form.Item
                  label="客户端密钥:"
                  name="sslKey"
                  colon={false}
                  style={{ marginBottom: 8 }}
                  labelCol={{ style: { width: 102 } }}
                  wrapperCol={{ flex: 1 }}
                  tooltip="仅 mTLS 双向认证需要"
                >
                  <Input
                    placeholder="可选"
                    addonAfter={
                      <FolderOpenOutlined onClick={() => pickCertFile('sslKey')} style={{ cursor: 'pointer' }} />
                    }
                  />
                </Form.Item>
              </Form>
            ),
          }] : []),
        ]}
      />

      <div className="mt-6 flex justify-between">
        <Button onClick={handleTest}>测试连接</Button>
        <Space>
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" onClick={handleComplete}>完成</Button>
        </Space>
      </div>
    </Modal>
  )
}

export default ConnectionModal
