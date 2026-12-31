import { notification } from 'antd'
import type { ArgsProps } from 'antd/es/notification'

type NotifyType = 'success' | 'error' | 'info' | 'warning'

const sendSystemSignal = (type: NotifyType, args: ArgsProps) => {
  try {
    const title = typeof args.message === 'string' ? args.message : '通知'
    // description 可能是 JSX/ReactNode，仅当为字符串时作为系统通知正文
    const body = typeof args.description === 'string' ? args.description : ''
    window.ipcRenderer?.send('app:notify', { title, body, type })
  } catch {
    // ignore
  }
}

/**
 * notify 服务：调用 antd notification 的同时通知主进程触发系统级提醒
 *  - Windows 任务栏图标闪烁
 *  - 系统通知中心弹窗（应用图标 + 标题 + 正文）
 * 仅当窗口失去焦点（最小化/被遮挡）时主进程才会发出系统级提醒。
 */
export const notify = {
  success: (args: ArgsProps) => {
    notification.success(args)
    sendSystemSignal('success', args)
  },
  error: (args: ArgsProps) => {
    notification.error(args)
    sendSystemSignal('error', args)
  },
  info: (args: ArgsProps) => {
    notification.info(args)
    sendSystemSignal('info', args)
  },
  warning: (args: ArgsProps) => {
    notification.warning(args)
    sendSystemSignal('warning', args)
  },
}
