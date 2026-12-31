import { create } from 'zustand'

/**
 * 自动更新状态
 *
 * 渲染进程侧只关心「更新是否已下载完成待安装」这一状态：
 * useAutoUpdater 监听主进程 `update:status` 的 downloaded 事件后写入，
 * Footer 据此显示版本号红点 + 刷新按钮 Popconfirm。
 *
 * 应用退出安装后会重启进程，状态自然重置，无需手动 clear。
 */
interface UpdateState {
  /** 是否有已下载完成的更新待安装 */
  hasDownloadedUpdate: boolean
  /** 新版本号（hasDownloadedUpdate 为 true 时有效） */
  newVersion: string | null
  setDownloaded: (version: string) => void
  clear: () => void
}

const useUpdateStore = create<UpdateState>((set) => ({
  hasDownloadedUpdate: false,
  newVersion: null,
  setDownloaded: (version) => set({ hasDownloadedUpdate: true, newVersion: version }),
  clear: () => set({ hasDownloadedUpdate: false, newVersion: null }),
}))

export default useUpdateStore
