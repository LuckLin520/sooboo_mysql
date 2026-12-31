import { useEffect } from 'react'
import messageService from '@/services/messageService'
import useUpdateStore from '@/store/update'

/**
 * 无感自动更新
 *
 * 主进程通过 `update:status` 通道推送更新事件，本 hook 在 App 根挂载一次：
 * - 下载完成（downloaded）→ 写入 updateStore.hasDownloadedUpdate，Footer 版本号显示红点
 * - error → 仅 console.warn，不打扰用户
 * - checking / available / not-available / progress → 后台静默，不打扰
 *
 * 安装入口：
 * - Footer 版本号旁的刷新按钮，有更新时 Popconfirm 确认 → update:install
 * - 退出应用时 autoInstallOnAppQuit 也会自动静默安装（下次打开即新版本）
 * 手动检查入口（帮助菜单 / Footer 无更新时点刷新按钮）用导出的 checkForUpdates()。
 */

type UpdateStatusEvent =
  | { event: 'checking' }
  | { event: 'available'; info: { version: string } }
  | { event: 'not-available'; info: { version: string } }
  | { event: 'progress'; info: { percent: number; transferred: number; total: number } }
  | { event: 'downloaded'; info: { version: string } }
  | { event: 'error'; info: { message: string } }

export function useAutoUpdater() {
  useEffect(() => {
    const unsubscribe = window.ipcRenderer?.on(
      'update:status',
      (_event: unknown, payload: UpdateStatusEvent) => {
        if (!payload) return
        switch (payload.event) {
          case 'downloaded':
            useUpdateStore.getState().setDownloaded(payload.info.version)
            break
          case 'error':
            console.warn('[updater] error:', payload.info.message)
            break
          // checking / available / not-available / progress: 后台静默，不打扰用户
          default:
            break
        }
      }
    )
    return () => {
      unsubscribe?.()
    }
  }, [])
}

/**
 * 手动检查更新。
 * 有更新 → 提示正在后台下载（主进程 autoDownload=true 会自动开始下载）
 * 无更新 → 提示已是最新版本
 */
export async function checkForUpdates() {
  try {
    const res = await window.ipcRenderer?.invoke('update:check')
    if (!res?.success) {
      messageService.error(res?.error || '检查更新失败')
      return
    }
    if (res.hasUpdate) {
      messageService.info(`发现新版本 v${res.version}，正在后台下载...`)
    } else {
      messageService.success('已是最新版本')
    }
  } catch (e) {
    const err = e as Error
    messageService.error('检查更新失败：' + (err?.message || String(e)))
  }
}
