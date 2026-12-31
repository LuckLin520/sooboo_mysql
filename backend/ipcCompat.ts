/* eslint-disable @typescript-eslint/no-explicit-any -- IPC 参数本质上是任意 JSON，兼容层需要透传 */
/**
 * Electron IPC 兼容层 —— 让原有 handler 代码在新架构下几乎零改动地运行。
 *
 * 新架构：
 *   React 渲染进程 ──Tauri invoke──> Rust 壳 ──stdin/stdout(NDJSON)──> 本 Node 侧车
 *
 * 协议（每行一个 JSON）：
 *   请求（Rust → Node）：{ "type":"request", "id":1, "channel":"mysql:db:execute", "args":[...], "noReply":false }
 *   响应（Node → Rust）：{ "type":"response", "id":1, "ok":true, "result":... } / { "ok":false, "error":"..." }
 *   事件（Node → Rust）：{ "type":"event", "channel":"export:log", "args":[...] }
 *
 * 注意：stdout 只用于协议。业务里的 console.log/error 统一在 index.ts 重定向到 stderr。
 */
import { stdin, stdout } from 'node:process'
import readline from 'node:readline'

type AnyFn = (...args: any[]) => any

const handlers = new Map<string, AnyFn>()
const sendHandlers = new Map<string, AnyFn>()

/** 协议行写入（stdout 独占） */
function writeLine(payload: unknown) {
  stdout.write(`${JSON.stringify(payload)}\n`)
}

/** 向 Rust 壳推送事件，Rust 再转发给渲染进程 */
export function emit(channel: string, ...args: any[]) {
  writeLine({ type: 'event', channel, args })
}

/**
 * 兼容 electron 的 IpcMainInvokeEvent：
 * handler 里 `event.sender.send(channel, payload)` 的写法保持可用。
 */
export class IpcMainInvokeEvent {
  readonly sender = {
    send: (channel: string, ...args: any[]) => emit(channel, ...args),
  }
}

/** 兼容 electron 的 ipcMain：handle 为请求-响应，on 为单向通知 */
export const ipcMain = {
  handle(channel: string, handler: AnyFn) {
    handlers.set(channel, handler)
  },
  on(channel: string, handler: AnyFn) {
    sendHandlers.set(channel, handler)
  },
}

/**
 * 兼容 electron 的 BrowserWindow：
 * 原代码里的 `BrowserWindow.getAllWindows().forEach(w => w.webContents.send(...))` 原样保留。
 * 侧车只有一个宿主，getAllWindows 返回单元素数组即可。
 */
export const BrowserWindow = {
  getAllWindows: () => [
    { webContents: { send: (channel: string, ...args: any[]) => emit(channel, ...args) } },
  ],
  getFocusedWindow: () => null,
}

/** 已注册通道集合，便于诊断 */
export function getRegisteredChannels(): string[] {
  return [...handlers.keys()]
}

async function handleRequest(message: any) {
  const { id, channel, args = [], noReply = false } = message
  const handler = handlers.get(channel)
  const invokeEvent = new IpcMainInvokeEvent()

  if (!handler) {
    if (!noReply) {
      writeLine({ type: 'response', id, ok: false, error: `未注册的 IPC 通道: ${channel}` })
    }
    return
  }

  try {
    const result = await handler(invokeEvent, ...args)
    if (noReply) return
    writeLine({ type: 'response', id, ok: true, result: result === undefined ? null : result })
  } catch (error: any) {
    const messageText = error?.message || String(error)
    if (!noReply) {
      writeLine({ type: 'response', id, ok: false, error: messageText })
    }
    // 保留堆栈到 stderr，便于定位
    console.error(`[rpc] ${channel} failed:`, error)
  }
}

async function handleSend(message: any) {
  const { channel, args = [] } = message
  const handler = sendHandlers.get(channel)
  if (!handler) {
    console.error(`[rpc] 未注册的 send 通道: ${channel}`)
    return
  }
  try {
    await handler(new IpcMainInvokeEvent(), ...args)
  } catch (error) {
    console.error(`[rpc] send ${channel} failed:`, error)
  }
}

/** 启动标准输入监听，进入 RPC 服务状态 */
export function startRpcServer() {
  const rl = readline.createInterface({ input: stdin })
  rl.on('line', (line: string) => {
    const text = line.trim()
    if (!text) return
    let message: any
    try {
      message = JSON.parse(text)
    } catch {
      console.error('[rpc] 无法解析的协议行:', text.slice(0, 200))
      return
    }
    if (message.type === 'request') {
      void handleRequest(message)
    } else if (message.type === 'send') {
      void handleSend(message)
    }
  })

  // 父进程（Rust 壳）退出后 stdin 关闭，侧车应自行退出，避免成为孤儿进程
  rl.on('close', () => {
    process.exit(0)
  })

  // 未捕获异常不能吞掉 stdout 协议：记录到 stderr 并让进程退出，由宿主重启
  process.on('uncaughtException', (error) => {
    console.error('[backend] uncaughtException:', error)
    process.exit(1)
  })
  process.on('unhandledRejection', (reason) => {
    console.error('[backend] unhandledRejection:', reason)
  })
}