import React, { useCallback, useEffect, useMemo } from 'react'
import { Button, Modal, Tag, Typography } from 'antd'
import { CrownOutlined } from '@ant-design/icons'
import useUserStore, { getCapabilityLabel } from '@/store/user'
import messageService from '@/services/messageService'

const { Text, Title } = Typography

// 价格页地址：开发环境为本地 file:// 协议，生产环境为官网域名（.env.* 配置）
const PRICE_PAGE_URL = import.meta.env.VITE_PRICE_PAGE_URL

const benefits = [
  '数据传输：跨数据源迁移表与数据',
  '结构同步：比较并生成结构变更 SQL',
  '数据同步：对比行级差异并执行同步',
  '查询脚本备份：本地查询脚本备份至账号云端，换设备一键还原',
  '后续所有新增功能',
]

const ProUpgradeModal: React.FC = () => {
  const open = useUserStore(state => state.upgradeModalOpen)
  const reason = useUserStore(state => state.upgradeReason)
  const contactOnly = useUserStore(state => state.upgradeContactOnly)
  const closeUpgradeModal = useUserStore(state => state.closeUpgradeModal)
  const user = useUserStore(state => state.user)
  const openLogin = useUserStore(state => state.openLogin)

  const isRenew = reason?.reason === 'pro_expired' || (contactOnly && user?.plan.tier === 'pro')
  const primaryText = isRenew ? '续费 Pro' : '升级 Pro'

  const featureTitle = useMemo(() => {
    return reason?.title || `${getCapabilityLabel(reason?.capability)}需要 Pro`
  }, [reason?.capability, reason?.title])

  /**
   * 打开独立价格窗口（Tauri 2 没有 Electron 的 <webview> 标签）。
   * 直接拉起窗口，不再经过“价格页面已在新窗口打开”的中间弹窗。
   */
  const openPricePage = useCallback(async () => {
    try {
      const ok = await window.ipcRenderer.invoke('app:openPriceWindow', PRICE_PAGE_URL)
      if (!ok) throw new Error('价格窗口未能创建')
    } catch (error) {
      console.error('打开价格窗口失败:', error)
      messageService.error('价格页面打开失败，请检查网络后重试')
    }
  }, [])

  // 从用户头像等入口要求直接进入价格页时（contactOnly），不再展示介绍弹窗
  useEffect(() => {
    if (!open || !contactOnly) return
    closeUpgradeModal()
    void openPricePage()
  }, [open, contactOnly, closeUpgradeModal, openPricePage])

  const handlePrimary = () => {
    if (!user) {
      closeUpgradeModal()
      openLogin()
      return
    }
    closeUpgradeModal()
    void openPricePage()
  }

  const introOpen = open && !contactOnly

  return (
    <Modal open={introOpen} onCancel={closeUpgradeModal} footer={null} width={560} title={null}>
      <div style={{ padding: 8 }}>
        <div style={{
          borderRadius: 4,
          padding: 22,
          background: 'linear-gradient(145deg, #102033 0%, #17324f 52%, #0f3f32 100%)',
          color: '#fff',
          position: 'relative',
          overflow: 'hidden',
        }}>
          <div style={{ position: 'absolute', right: -28, top: -28, width: 150, height: 150, borderRadius: '50%', background: 'rgba(216,155,34,0.22)' }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', position: 'relative' }}>
            <Tag color="gold" style={{ width: 'fit-content' }} icon={<CrownOutlined />}>PRO</Tag>
            <div>
              <Title level={3} style={{ margin: 0, color: '#fff' }}>解锁 Pro 数据编排能力</Title>
              <Text style={{ color: 'rgba(255,255,255,0.78)' }}>
                Pro 面向更复杂的数据维护场景，帮助你完成跨库迁移、结构对齐、数据同步和查询脚本云端备份。
              </Text>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 34px 1fr 34px 1fr', alignItems: 'center', gap: 8 }}>
              {['源库', '规则', '目标库'].map((label, index) => (
                <React.Fragment key={label}>
                  {index > 0 && <div style={{ height: 1, background: 'linear-gradient(90deg, #00b96b, #d89b22)' }} />}
                  <div style={{ padding: 10, borderRadius: 4, textAlign: 'center', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.16)' }}>
                    <div style={{ width: 9, height: 9, borderRadius: '50%', background: index === 1 ? '#d89b22' : '#00b96b', margin: '0 auto 6px' }} />
                    <Text style={{ color: '#fff', fontSize: 12 }}>{label}</Text>
                  </div>
                </React.Fragment>
              ))}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%', marginTop: 18 }}>
          <Text strong>{featureTitle}</Text>
          <div style={{ display: 'grid', gap: 8 }}>
            {benefits.map(item => (
              <div key={item} style={{ padding: '10px 12px', borderRadius: 4, background: '#f4f8fb', border: '1px solid #d8e0e7' }}>
                <Text>{item}</Text>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, width: '100%' }}>
            <Button onClick={closeUpgradeModal}>稍后再说</Button>
            <Button type="primary" icon={<CrownOutlined />} onClick={handlePrimary}>
              {primaryText}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

export default ProUpgradeModal