import React, { useEffect, useState } from 'react'
import { Button, Checkbox, Modal, Typography } from 'antd'

const { Text } = Typography

/**
 * 关闭窗口确认（迁移自 Electron 主进程的 showMessageBox）。
 * 原生对话框不支持「记住选择」勾选框，因此改为应用内 antd Modal：
 * Rust 在 CloseRequested 时推送 app:closeRequest，用户选择后回传动作。
 */
const CloseBehaviorModal: React.FC = () => {
  const [open, setOpen] = useState(false)
  const [remember, setRemember] = useState(false)

  useEffect(() => {
    const unsubscribe = window.ipcRenderer.on('app:closeRequest', () => {
      setRemember(false)
      setOpen(true)
    })
    return () => {
      unsubscribe?.()
    }
  }, [])

  const respond = (action: 'minimize' | 'exit' | null) => {
    setOpen(false)
    window.ipcRenderer.invoke('app:closeResponse', action, remember).catch(() => {})
  }

  return (
    <Modal
      open={open}
      title="关闭窗口"
      centered
      maskClosable={false}
      onCancel={() => respond(null)}
      footer={[
        <Button key="minimize" onClick={() => respond('minimize')}>
          最小化到托盘
        </Button>,
        <Button key="exit" danger type="primary" onClick={() => respond('exit')}>
          退出程序
        </Button>,
      ]}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Text strong>最小化到托盘还是退出程序？</Text>
        <Text type="secondary">请确保当前工作区没有需要保存的内容！</Text>
        <Checkbox checked={remember} onChange={(event) => setRemember(event.target.checked)}>
          记住选择
        </Checkbox>
      </div>
    </Modal>
  )
}

export default CloseBehaviorModal