/**
 * 开发者工具入口（迁移自 Electron 的 before-input-event 隐藏快捷键）。
 *
 * - dev 构建：F12 直接打开
 * - 打包构建：右键 Ctrl + 依次输入口令，2 秒内完成即打开
 *
 * 口令校验在 Rust 侧完成（SHA-256 常量只存在于二进制里），渲染层不再保存哈希，
 * 避免从混淆后的 bundle 中离线爆破。
 */
const RESET_TIMEOUT = 2000

let armed = false
let buffer = ''
let timer: ReturnType<typeof setTimeout> | null = null

function reset() {
  buffer = ''
  armed = false
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
}

function tryOpen(candidate: string) {
  // 不阻塞后续按键：每次发送完整候选串，只有最终命中的那一次会返回 true
  window.ipcRenderer
    .invoke('app:openDevTools', candidate)
    .then((opened: boolean) => {
      if (opened) reset()
    })
    .catch(() => {})
}

export function installDevToolsShortcut() {
  if (typeof window === 'undefined') return

  window.addEventListener('keydown', (event) => {
    if (import.meta.env.DEV && event.key === 'F12') {
      event.preventDefault()
      tryOpen('')
      return
    }

    // 右侧 Ctrl 触发，之后 2 秒内输入口令
    if (event.code === 'ControlRight') {
      reset()
      armed = true
      timer = setTimeout(reset, RESET_TIMEOUT)
      return
    }

    if (!armed) return
    if (event.key.length === 1 && /^[a-z.]$/i.test(event.key)) {
      buffer += event.key.toLowerCase()
      if (buffer.length > 64) {
        reset()
        return
      }
      // 逐字交给 Rust 比对；命中后 Rust 打开 devtools 并返回 true
      tryOpen(buffer)
    }
  })
}