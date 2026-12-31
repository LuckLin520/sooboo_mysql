/* eslint-disable @typescript-eslint/no-explicit-any -- 兼容原 ipcRenderer 的任意参数签名 */
/**
 * Tauri IPC 桥 —— 保持原有 `window.ipcRenderer` API 不变。
 *
 * 原有 service 层（MysqlService / fileStorageService / backupService ...）与页面
 * 全部按 ipcRenderer.invoke/send/on 编写；迁移到 Tauri 后由本模块在启动时
 * 注入等价实现，业务代码零改动。
 *
 *  - invoke → Rust 命令 backend_invoke → Node 侧车（或 Rust 原生通道）
 *  - send   → Rust 命令 backend_send（单向）
 *  - on     → 监听 Rust 转发的 backend:event
 */
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

interface BackendEventPayload {
  channel: string
  args: any[]
}

type IpcListener = (event: any, ...args: any[]) => void

declare global {
  interface Window {
    ipcRenderer: {
      on(channel: string, listener: IpcListener): () => void
      off(channel: string, listener?: IpcListener): void
      send(channel: string, ...args: any[]): void
      invoke(channel: string, ...args: any[]): Promise<any>
    }
  }
}

const listeners = new Map<string, Set<IpcListener>>()
let unlisten: UnlistenFn | null = null
let listening = false

function ensureBackendEventListening() {
  if (listening) return
  listening = true
  listen<BackendEventPayload>('backend:event', (event) => {
    const { channel, args } = event.payload || ({} as BackendEventPayload)
    const set = listeners.get(channel)
    if (!set || set.size === 0) return
    for (const listener of Array.from(set)) {
      try {
        listener({}, ...(args || []))
      } catch (error) {
        console.error(`[ipc] ${channel} 监听器异常:`, error)
      }
    }
  })
    .then((fn) => {
      unlisten = fn
    })
    .catch((error) => {
      listening = false
      console.error('[ipc] 无法监听后端事件:', error)
    })
}

export function installIpcBridge() {
  if (typeof window === 'undefined' || window.ipcRenderer) return

  window.ipcRenderer = {
    invoke(channel: string, ...args: any[]): Promise<any> {
      return invoke('backend_invoke', { channel, args })
    },
    send(channel: string, ...args: any[]): void {
      invoke('backend_send', { channel, args }).catch((error) => {
        console.error(`[ipc] send ${channel} 失败:`, error)
      })
    },
    on(channel: string, listener: IpcListener): () => void {
      let set = listeners.get(channel)
      if (!set) {
        set = new Set()
        listeners.set(channel, set)
      }
      set.add(listener)
      ensureBackendEventListening()
      return () => {
        set!.delete(listener)
      }
    },
    off(channel: string, listener?: IpcListener): void {
      if (!listener) {
        listeners.get(channel)?.clear()
        return
      }
      listeners.get(channel)?.delete(listener)
    },
  }
}

/** 供退出前清理（暂未使用，保留扩展点） */
export function disposeIpcBridge() {
  unlisten?.()
  unlisten = null
  listening = false
  listeners.clear()
}