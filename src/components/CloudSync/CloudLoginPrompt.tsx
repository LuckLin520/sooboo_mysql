import React from 'react'
import { Button, Space, Typography } from 'antd'
import { CloudSyncOutlined, LoginOutlined, UserAddOutlined } from '@ant-design/icons'

const { Text } = Typography

interface CloudLoginPromptProps {
  onLogin: () => void
  onRegister: () => void
}

/**
 * 云端 tab 未登录时的简洁引导：登录/注册按钮 + 一句同步说明。
 * （区别于 CloudSyncPromptCard —— 那个是“保存连接后”的引导，语境不同）
 */
const CloudLoginPrompt: React.FC<CloudLoginPromptProps> = ({ onLogin, onRegister }) => {
  return (
    <div style={{
      margin: '16px 8px',
      padding: 20,
      borderRadius: 6,
      border: '1px solid #d8e9f5',
      background: 'linear-gradient(145deg, #f7fbff 0%, #ffffff 55%, #f2fbf6 100%)',
      textAlign: 'center',
    }}>
      <div style={{
        width: 40,
        height: 40,
        borderRadius: 4,
        display: 'grid',
        placeItems: 'center',
        margin: '0 auto 12px',
        color: '#fff',
        background: 'linear-gradient(135deg, #00b96b, #2f80ed)',
      }}>
        <CloudSyncOutlined style={{ fontSize: 22 }} />
      </div>
      <Text type="secondary" style={{ display: 'block', marginBottom: 16, fontSize: 13, whiteSpace: 'wrap' }}>
        登录同步数据源连接信息<br/>更换设备快速恢复工作区
      </Text>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Button type="primary" icon={<LoginOutlined />} block onClick={onLogin}>登录</Button>
        <Button icon={<UserAddOutlined />} block onClick={onRegister}>注册</Button>
      </Space>
    </div>
  )
}

export default CloudLoginPrompt
