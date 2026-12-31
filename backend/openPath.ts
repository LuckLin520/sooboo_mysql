import { spawn } from 'node:child_process'

/**
 * 用系统默认方式打开文件/目录（替代 Electron 的 shell.openPath）。
 * 侧车不是 GUI 进程，这里只负责拉起系统程序，不等待其退出。
 */
export function openPath(target: string): Promise<void> {
  return new Promise((resolve) => {
    const command = process.platform === 'win32'
      ? 'explorer.exe'
      : process.platform === 'darwin'
        ? 'open'
        : 'xdg-open'
    try {
      const proc = spawn(command, [target], { detached: true, stdio: 'ignore' })
      proc.on('error', () => resolve())
      proc.unref()
      resolve()
    } catch {
      resolve()
    }
  })
}