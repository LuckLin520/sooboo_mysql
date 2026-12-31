/* eslint-disable @typescript-eslint/no-explicit-any -- console 重定向需要透传任意参数 */
/**
 * Node 侧车入口。
 * 由 Tauri 壳（Rust）通过 stdin/stdout 拉起，承载全部数据库/文件/导出逻辑。
 */
import { stdout } from 'node:process'
import { startRpcServer } from './ipcCompat'
import { registerDbIpcHandlers } from './mysqlHandle'
import { registerBackupIpcHandlers } from './backupHandle'
import { registerStorageIpcHandlers } from './storageHandle'
import { registerExportImportHandlers } from './exportImportHandle'

// stdout 被 RPC 协议独占：业务日志一律改走 stderr（Rust 会收集到日志文件）
console.log = (...args: any[]) => console.error(...args)
console.info = console.log
console.debug = console.log

registerDbIpcHandlers()
registerBackupIpcHandlers()
registerStorageIpcHandlers()
registerExportImportHandlers()

// 握手：告知宿主处理器已注册完毕
stdout.write(`${JSON.stringify({ type: 'ready', pid: process.pid, platform: process.platform })}\n`)

startRpcServer()