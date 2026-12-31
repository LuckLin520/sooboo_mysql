import React from 'react'
import { Image, Modal, Typography } from 'antd'
import { GlobalOutlined, WechatOutlined } from '@ant-design/icons'
import pkg from '../../package.json'
import wechatQr from '@/assets/wechat-qr.png'

const { Text, Title, Link } = Typography

const OFFICIAL_WEBSITE = 'https://mysql.sooboo.top'

interface AboutModalProps {
  open: boolean
  onClose: () => void
}

const AboutModal: React.FC<AboutModalProps> = ({ open, onClose }) => {
  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={520}
      title={null}
      centered
    >
      <div style={{ padding: 12 }}>
        <div style={{
          display: 'flex',
          gap: 24,
          alignItems: 'flex-start',
        }}>
          <div style={{
            flexShrink: 0,
            width: 180,
            padding: 14,
            borderRadius: 4,
            background: '#f4f8fb',
            border: '1px solid #d8e0e7',
            textAlign: 'center',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 10 }}>
              <WechatOutlined style={{ color: '#00b96b' }} />
              <Text strong>客服微信</Text>
            </div>
            <Image
              src={wechatQr}
              width={152}
              height={152}
              preview={false}
              style={{ borderRadius: 4, background: '#fff', border: '1px solid #d8e0e7' }}
            />

          </div>

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 4 }}>
            <div>
              <Title level={4} style={{ margin: 0 }}>SooBoo MySQL Client</Title>
              <Text type="secondary">轻量高效的桌面 MySQL 管理工具</Text>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text type="secondary">当前版本</Text>
                <Text strong>v{pkg.version}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text type="secondary">更新日期</Text>
                <Text>{pkg.releaseDate}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text type="secondary">官方网站</Text>
                <Link
                  href={OFFICIAL_WEBSITE}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                  onClick={(event) => {
                    // Tauri 没有 Electron 的 setWindowOpenHandler，外链统一交给系统浏览器
                    event.preventDefault()
                    window.ipcRenderer.invoke('app:openExternal', OFFICIAL_WEBSITE).catch(() => {})
                  }}
                >
                  <GlobalOutlined />
                  {OFFICIAL_WEBSITE}
                </Link>
              </div>
            </div>

            <div style={{
              marginTop: 'auto',
              paddingTop: 14,
              borderTop: '1px solid #f0f0f0',
              textAlign: 'right',
            }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                © {new Date().getFullYear()} SooBoo Team. All rights reserved.
              </Text>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}

export default AboutModal
