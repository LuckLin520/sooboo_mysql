import React, { useState } from 'react'
import { Modal, Checkbox, Tooltip, Typography } from 'antd'
import { CloudOutlined, HddOutlined, CheckCircleFilled } from '@ant-design/icons'

const { Text, Title } = Typography

export type SaveTarget = 'local' | 'cloud'

interface SaveTargetModalProps {
  open: boolean
  title: string
  description?: string
  /** 是否允许选云端；false 时云端卡片置灰（如查询云同步未 Pro） */
  allowCloud?: boolean
  /** 云端不可选时的提示文案 */
  cloudDisabledReason?: string
  onChoose: (target: SaveTarget, remember: boolean) => void
  onCancel: () => void
}

/**
 * 保存目标选择弹窗：让用户选"本地"还是"云端"，可勾选"记住选择"。
 * 用于新建数据源 / 保存查询。风格参考 AuthModal / CloudSyncPromptCard 的渐变卡片。
 */
const SaveTargetModal: React.FC<SaveTargetModalProps> = ({
  open,
  title,
  description,
  allowCloud = true,
  cloudDisabledReason,
  onChoose,
  onCancel,
}) => {
  const [target, setTarget] = useState<SaveTarget>('local')
  const [remember, setRemember] = useState(false)

  const handleOk = () => {
    if (target === 'cloud' && !allowCloud) return
    onChoose(target, remember)
  }

  const renderCard = (value: SaveTarget) => {
    const isCloud = value === 'cloud'
    const disabled = isCloud && !allowCloud
    const selected = target === value

    const card = (
      <div
        onClick={() => !disabled && setTarget(value)}
        style={{
          position: 'relative',
          flex: 1,
          padding: '18px 16px',
          borderRadius: 6,
          border: `1px solid ${selected ? '#00b96b' : disabled ? '#e4edf4' : '#d8e9f5'}`,
          background: disabled
            ? '#fafafa'
            : selected
              ? 'linear-gradient(145deg, #f0fbf5 0%, #ffffff 60%)'
              : 'linear-gradient(145deg, #f7fbff 0%, #ffffff 60%)',
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.6 : 1,
          transition: 'all 0.15s',
        }}
      >
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6 }}>
          <div style={{
            width: 32,
            height: 32,
            borderRadius: 4,
            display: 'grid',
            placeItems: 'center',
            color: '#fff',
            background: isCloud
              ? 'linear-gradient(135deg, #2f80ed, #00b96b)'
              : 'linear-gradient(135deg, #52c41a, #00b96b)',
          }}>
            {isCloud ? <CloudOutlined /> : <HddOutlined />}
          </div>
          <Text strong style={{ fontSize: 15, color: '#102033' }}>
            {isCloud ? '云端' : '本地'}
          </Text>
          {selected && (
            <CheckCircleFilled style={{ color: '#00b96b', marginLeft: 'auto', fontSize: 16 }} />
          )}
        </div>
        <Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
          {isCloud
            ? '保存到云端工作区，登录后多设备共享'
            : '仅保存到本机，不随账号同步'}
        </Text>
      </div>
    )

    return disabled && cloudDisabledReason
      ? <Tooltip title={cloudDisabledReason}>{card}</Tooltip>
      : card
  }

  return (
    <Modal
      open={open}
      onCancel={onCancel}
      onOk={handleOk}
      okText="保存"
      cancelText="取消"
      width={520}
      destroyOnHidden
      styles={{ body: { padding: 20 } }}
    >
      <div style={{ marginBottom: 16 }}>
        <Title level={5} style={{ margin: 0, color: '#102033' }}>{title}</Title>
        {description && <Text type="secondary" style={{ fontSize: 13 }}>{description}</Text>}
      </div>

      <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
        {renderCard('local')}
        {renderCard('cloud')}
      </div>

      <Checkbox checked={remember} onChange={(e) => setRemember(e.target.checked)}>
        记住选择，下次不再询问
      </Checkbox>
    </Modal>
  )
}

export default SaveTargetModal
