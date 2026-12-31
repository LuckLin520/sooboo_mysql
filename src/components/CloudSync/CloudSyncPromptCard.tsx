import React from 'react'
import { Button, Card, Space, Typography } from 'antd'
import { CloudSyncOutlined, LoginOutlined } from '@ant-design/icons'

const { Text, Title } = Typography

interface CloudSyncPromptCardProps {
  onLogin: () => void
  onDismiss: () => void
}

const CloudSyncPromptCard: React.FC<CloudSyncPromptCardProps> = ({ onLogin, onDismiss }) => {
  return (
    <Card
      style={{
        borderRadius: 4,
        border: '1px solid #d8e9f5',
        background: 'linear-gradient(145deg, #f7fbff 0%, #ffffff 55%, #f2fbf6 100%)',
      }}
      styles={{ body: { padding: 20 } }}
    >
      <Space orientation="vertical" size={14} style={{ width: '100%' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <div style={{
            width: 40,
            height: 40,
            borderRadius: 4,
            display: 'grid',
            placeItems: 'center',
            color: '#fff',
            background: 'linear-gradient(135deg, #00b96b, #2f80ed)',
          }}>
            <CloudSyncOutlined style={{ fontSize: 22 }} />
          </div>
          <div>
            <Title level={4} style={{ margin: 0, color: '#102033' }}>连接已保存，要把它加入云端工作区吗？</Title>
            <Text type="secondary">登录后可以同步数据源连接信息，更换设备快速恢复工作区。</Text>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 36px 1fr 36px 1fr', alignItems: 'center', gap: 8 }}>
          {['本机连接', '动态混合加密', '云端工作区'].map((label, index) => (
            <React.Fragment key={label}>
              {index > 0 && <div style={{ height: 1, background: 'linear-gradient(90deg, #00b96b, #2f80ed)' }} />}
              <div style={{ textAlign: 'center', padding: '8px 4px', borderRadius: 4, background: 'rgba(255,255,255,0.72)', border: '1px solid #e4edf4' }}>
                <div style={{ width: 9, height: 9, borderRadius: '50%', background: index === 1 ? '#d89b22' : '#00b96b', margin: '0 auto 5px' }} />
                <Text style={{ fontSize: 12, color: '#52677a' }}>{label}</Text>
              </div>
            </React.Fragment>
          ))}
        </div>

        <div style={{ padding: 12, borderRadius: 4, background: '#f4f8fb', border: '1px solid #d8e0e7' }}>
          <Text style={{ display: 'block', color: '#52677a' }}>同步本地数据源连接信息到云端工作区</Text>
          <Text style={{ display: 'block', color: '#52677a' }}>使用HTTPS+动态混合加密(AES+RSA)安全同步</Text>
        </div>

        <Space>
          <Button type="primary" icon={<LoginOutlined />} onClick={onLogin}>登录并开启同步</Button>
          <Button onClick={onDismiss}>暂不登录</Button>
        </Space>
      </Space>
    </Card>
  )
}

export default CloudSyncPromptCard
