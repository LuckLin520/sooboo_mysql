import React, { useEffect, useState } from 'react'
import { Button, Form, Input, Modal, Space, Tabs, Typography } from 'antd'
import { CloudSyncOutlined, LockOutlined, MailOutlined, SafetyOutlined } from '@ant-design/icons'
import authService from '@/services/authService'
import useUserStore from '@/store/user'
import { Storage } from '@/utils/Storage'

const { Text, Title } = Typography

// 上次登录邮箱的本地存储 key，用于下次打开弹窗时回显
const LAST_LOGIN_EMAIL_KEY = 'lastLoginEmail'

interface AuthFormValues {
  email: string
  password: string
  confirmPassword?: string
  emailCode?: string
}

const AuthModal: React.FC = () => {
  // 登录/注册各自独立的 Form 实例 —— 数据天然隔离，切换互不串扰，切回来恢复各自输入
  const [loginForm] = Form.useForm<AuthFormValues>()
  const [registerForm] = Form.useForm<AuthFormValues>()
  const open = useUserStore(state => state.authModalOpen)
  const mode = useUserStore(state => state.authModalMode)
  const loading = useUserStore(state => state.loading)
  const closeAuthModal = useUserStore(state => state.closeAuthModal)
  const openLogin = useUserStore(state => state.openLogin)
  const openRegister = useUserStore(state => state.openRegister)
  const login = useUserStore(state => state.login)
  const register = useUserStore(state => state.register)

  const [countdown, setCountdown] = useState(0)
  const [sending, setSending] = useState(false)

  // 弹窗打开时回显上次登录邮箱（仅当登录表单邮箱为空，避免覆盖用户当前输入）
  useEffect(() => {
    if (!open) return
    const lastEmail = Storage.get(LAST_LOGIN_EMAIL_KEY)
    if (lastEmail && !loginForm.getFieldValue('email')) {
      loginForm.setFieldsValue({ email: lastEmail })
    }
  }, [open, loginForm])

  // 验证码倒计时
  useEffect(() => {
    if (countdown <= 0) return
    const timer = setTimeout(() => setCountdown(c => c - 1), 1000)
    return () => clearTimeout(timer)
  }, [countdown])

  const handleSendCode = async () => {
    try {
      await registerForm.validateFields(['email'])
    } catch {
      return
    }
    const email = registerForm.getFieldValue('email')
    setSending(true)
    try {
      const ok = await authService.sendCode(email)
      if (ok) setCountdown(60)
    } finally {
      setSending(false)
    }
  }

  const handleLogin = async () => {
    try {
      const values = await loginForm.validateFields()
      const ok = await login(values.email, values.password)
      // 仅成功才清空表单 —— 接口失败时保留输入，方便用户改后重试
      if (ok) {
        // 登录成功后记住邮箱，下次打开弹窗时回显（不含密码）
        Storage.set(LAST_LOGIN_EMAIL_KEY, values.email)
        loginForm.resetFields()
      }
    } catch {
      // 表单校验错误由 antd 表单项内联展示；接口错误由 http 全局提示
    }
  }

  const handleRegister = async () => {
    try {
      const values = await registerForm.validateFields()
      const ok = await register(values.email, values.password, values.emailCode || '')
      if (ok) {
        registerForm.resetFields()
        setCountdown(0)
      }
    } catch {
      // 表单校验错误由 antd 表单项内联展示；接口错误由 http 全局提示
    }
  }

  // 表单实例天然隔离，切换只需切 mode，无需任何数据搬运
  const handleModeChange = (key: string) => {
    if (key === 'register') openRegister()
    else openLogin()
  }

  return (
    <Modal
      open={open}
      onCancel={closeAuthModal}
      footer={null}
      width={480}
      destroyOnHidden
      title={null}
      styles={{ body: { padding: 0 } }}
    >
      <div style={{ padding: 24, background: 'linear-gradient(145deg, #f7fbff 0%, #ffffff 48%, #f3fbf7 100%)' }}>
        <Space orientation="vertical" size={18} style={{ width: '100%' }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <div style={{
              width: 42,
              height: 42,
              borderRadius: 4,
              display: 'grid',
              placeItems: 'center',
              background: 'linear-gradient(135deg, #00b96b 0%, #2f80ed 100%)',
              color: '#fff',
              boxShadow: '0 10px 24px rgba(0, 185, 107, 0.2)',
            }}>
              <CloudSyncOutlined style={{ fontSize: 24 }} />
            </div>
            <div>
              <Title level={4} style={{ margin: 0, color: '#102033' }}>登录 SooBoo Cloud</Title>
              <Text type="secondary">同步数据源连接，保留你的数据库工作环境。</Text>
            </div>
          </div>

          <Tabs
            activeKey={mode}
            onChange={handleModeChange}
            items={[
              {
                key: 'login',
                label: '登录',
                children: (
                  <Form form={loginForm} layout="vertical" requiredMark={false} onFinish={handleLogin}>
                    <Form.Item
                      name="email"
                      label="邮箱"
                      rules={[{ required: true, message: '请输入邮箱' }, { type: 'email', message: '邮箱格式不正确' }]}
                    >
                      <Input prefix={<MailOutlined />} placeholder="name@example.com" autoComplete="email" />
                    </Form.Item>
                    <Form.Item
                      name="password"
                      label="密码"
                      rules={[
                        { required: true, message: '请输入密码' },
                        { min: 6, max: 16, message: '密码长度为 6-16 位' },
                      ]}
                    >
                      <Input.Password prefix={<LockOutlined />} placeholder="6-16 位密码" autoComplete="current-password" />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" block loading={loading}>
                      登录
                    </Button>
                  </Form>
                ),
              },
              {
                key: 'register',
                label: '注册',
                children: (
                  <Form form={registerForm} layout="vertical" requiredMark={false} onFinish={handleRegister}>
                    <Form.Item
                      name="email"
                      label="邮箱"
                      rules={[{ required: true, message: '请输入邮箱' }, { type: 'email', message: '邮箱格式不正确' }]}
                    >
                      <Input prefix={<MailOutlined />} placeholder="name@example.com" autoComplete="email" />
                    </Form.Item>
                    <Form.Item
                      name="password"
                      label="密码"
                      rules={[
                        { required: true, message: '请输入密码' },
                        { min: 6, max: 16, message: '密码长度为 6-16 位' },
                      ]}
                    >
                      <Input.Password prefix={<LockOutlined />} placeholder="6-16 位密码" autoComplete="new-password" />
                    </Form.Item>
                    <Form.Item
                      name="confirmPassword"
                      label="确认密码"
                      dependencies={['password']}
                      rules={[
                        { required: true, message: '请再次输入密码' },
                        ({ getFieldValue }) => ({
                          validator(_, value) {
                            if (!value || getFieldValue('password') === value) return Promise.resolve()
                            return Promise.reject(new Error('两次输入的密码不一致'))
                          },
                        }),
                      ]}
                    >
                      <Input.Password prefix={<LockOutlined />} placeholder="再次输入密码" autoComplete="new-password" />
                    </Form.Item>
                    <Form.Item
                      name="emailCode"
                      label="邮箱验证码"
                      rules={[{ required: true, message: '请输入邮箱验证码' }]}
                    >
                      <Input
                        prefix={<SafetyOutlined />}
                        placeholder="请输入邮箱验证码"
                        autoComplete="one-time-code"
                        suffix={
                          <Button
                            type="link"
                            size="small"
                            style={{ padding: 0 }}
                            disabled={countdown > 0 || sending}
                            onClick={handleSendCode}
                          >
                            {countdown > 0 ? `${countdown}s 后重发` : '发送验证码'}
                          </Button>
                        }
                      />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" block loading={loading}>
                      创建账号
                    </Button>
                  </Form>
                ),
              },
            ]}
          />
        </Space>
      </div>
    </Modal>
  )
}

export default AuthModal
