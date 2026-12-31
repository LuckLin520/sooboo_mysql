import React, { useMemo, useState } from 'react'
import { Avatar, Button, Divider, Popover, Space, Tag, Typography } from 'antd'
import { LoginOutlined, LogoutOutlined, UserOutlined, CrownOutlined, ReloadOutlined } from '@ant-design/icons'
import avator from '@/assets/avator.png'
import useUserStore from '@/store/user'

const { Text } = Typography

const formatExpiry = (value?: string) => {
  if (!value) return '-'
  if (new Date(value).getFullYear() === 2099) return '永久'
  return value
}

const getRegisteredDays = (createdAt?: string) => {
  if (!createdAt) return 0
  const diff = Date.now() - new Date(createdAt).getTime()
  return Math.max(1, Math.ceil(diff / 86400000))
}

const UserAvatarPopover: React.FC = () => {
  const user = useUserStore(state => state.user)
  const openLogin = useUserStore(state => state.openLogin)
  const openRegister = useUserStore(state => state.openRegister)
  const logout = useUserStore(state => state.logout)
  const openUpgradeContact = useUserStore(state => state.openUpgradeContact)
  const refreshUserInfo = useUserStore(state => state.refreshUserInfo)

  const [refreshing, setRefreshing] = useState(false)
  const isPro = user?.plan.tier === 'pro'
  const fetchFailed = !!user?.plan.fetchFailed
  // toAuthUser 拉取时已用服务器时间把过期用户降为 free，proExpiresAt 保留 ——
  // 用「tier 为 pro 或存在到期时间」区分"开通过"（含已过期）与"从未开通"
  const hasProHistory = isPro || !!user?.plan.proExpiresAt
  // Pro 状态：获取失败（网络异常，权益按未开通处理） / 未开通 / 已过期（开通过但到期） / 已开通
  const proStatus = fetchFailed
    ? '获取失败'
    : isPro ? '已开通' : (hasProHistory ? '已过期' : '未开通')
  const registeredDays = useMemo(() => getRegisteredDays(user?.createdAt), [user?.createdAt])

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await refreshUserInfo()
    } finally {
      setRefreshing(false)
    }
  }

  const handleUpgrade = () => {
    openUpgradeContact()
  }

  const handleLogin = () => {
    openLogin()
  }

  const handleRegister = () => {
    openRegister()
  }

  const tagProps = useMemo(() => {
    return {
      color: isPro ? 'gold' : 'blue',
      icon: isPro ? <CrownOutlined /> : undefined,
      children: isPro ? 'Pro' : 'Free',
    }
  }, [isPro])

  const content = user ? (
    <div style={{ width: 260 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <Avatar  src={avator} size={42} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <Text strong style={{ display: 'block', color: '#102033' }} ellipsis>{user.email}</Text>
          <Space size={6}>
            {user && <Tag {...tagProps} />}
            <Text type="secondary" style={{ fontSize: 12 }}>已注册 {registeredDays} 天</Text>
          </Space>
        </div>
      </div>

      <div style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text type="secondary">Pro 状态</Text>
          <Space size={6} align="center">
            <Text>{proStatus}</Text>
            <ReloadOutlined onClick={handleRefresh} spin={refreshing} style={{fontSize:12}}/>
          </Space>
        </div>
        {hasProHistory && !fetchFailed && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
            <Text type="secondary">到期时间</Text>
            <Text>{formatExpiry(user.plan.proExpiresAt)}</Text>
          </div>
        )}
      </div>

      <Divider style={{ margin: '12px 0' }} />
      <Button type="primary" ghost icon={<CrownOutlined />} block style={{ marginBottom: 8 }} onClick={handleUpgrade}>
        {isPro ? '续费 Pro' : '升级 Pro'}
      </Button>
      <Button icon={<LogoutOutlined />} block onClick={() => { logout() }}>
        退出登录
      </Button>
    </div>
  ) : (
    <div style={{ width: 280 }}>
      <Text strong style={{ display: 'block', color: '#102033', marginBottom: 6 }}>未登录</Text>
      <Text type="secondary">
        登录后可同步数据源连接信息，换设备也能快速恢复工作环境。
      </Text>
      <Space style={{ width: '100%', marginTop: 12 }}>
        <Button type="primary" icon={<LoginOutlined />} onClick={handleLogin}>登录</Button>
        <Button onClick={handleRegister}>注册账号</Button>
      </Space>
    </div>
  )

  return (
    <Popover
      content={content}
      trigger={['hover']}
      placement="bottomRight"
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {user && <Tag {...tagProps} />}
        <Avatar
          size={28}
          src={user ? avator : undefined}
          icon={!user ? <UserOutlined /> : undefined}
          style={{ background: user ? '#fff' : '#eef3f7', color: '#52677a', border: user ? '1px solid #00b96b' : '1px solid #d8e0e7' }}
        />
      </div>
    </Popover>
  )
}

export default UserAvatarPopover
