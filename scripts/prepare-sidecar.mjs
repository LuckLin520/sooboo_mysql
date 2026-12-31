/**
 * 打包前准备 Tauri sidecar 资源：
 *   1. 把当前 Node 可执行文件复制为 Tauri 侧车（命名需带目标三元组）
 *   2. 用 bytenode 把 backend.cjs 编译成 .jsc 字节码（源码不随包分发）
 *   3. 复制 loader 与内置 mysql 客户端到 src-tauri/resources
 *
 * 仅支持在当前平台构建（不跨平台交叉打包）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

const targetTriple = (() => {
  const { platform, arch } = process
  if (platform === 'win32' && arch === 'x64') return 'x86_64-pc-windows-msvc'
  if (platform === 'win32' && arch === 'arm64') return 'aarch64-pc-windows-msvc'
  if (platform === 'darwin' && arch === 'arm64') return 'aarch64-apple-darwin'
  if (platform === 'darwin' && arch === 'x64') return 'x86_64-apple-darwin'
  if (platform === 'linux' && arch === 'x64') return 'x86_64-unknown-linux-gnu'
  if (platform === 'linux' && arch === 'arm64') return 'aarch64-unknown-linux-gnu'
  throw new Error(`不支持的构建平台: ${platform}/${arch}`)
})()

const sidecarDir = path.join(root, 'src-tauri', 'binaries')
const sidecarName = `sooboo-backend-${targetTriple}${process.platform === 'win32' ? '.exe' : ''}`
const sidecarPath = path.join(sidecarDir, sidecarName)

const resourcesDir = path.join(root, 'src-tauri', 'resources')
const backendResDir = path.join(resourcesDir, 'backend')
// 内置 mysql 客户端按平台分目录（见 CLAUDE.md）：Windows 仓库内置 mysql-bin；
// mac/linux 默认无内置二进制（走 brew/apt 路线），未来要内置时在 resources/ 下
// 放 mysql-bin-mac / mysql-bin-linux 并登记到对应平台的 tauri conf resources
const mysqlBinDirName = { win32: 'mysql-bin', darwin: 'mysql-bin-mac', linux: 'mysql-bin-linux' }[process.platform]
const mysqlBinSrc = mysqlBinDirName ? path.join(root, 'resources', mysqlBinDirName) : null
const mysqlBinDst = mysqlBinDirName ? path.join(resourcesDir, mysqlBinDirName) : null

const distDir = path.join(root, 'backend', 'dist')
const backendCjs = path.join(distDir, 'backend.cjs')
const backendJsc = path.join(distDir, 'backend.jsc')
const loaderCjs = path.join(distDir, 'loader.cjs')

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

function copyIfChanged(src, dst) {
  ensureDir(path.dirname(dst))
  if (fs.existsSync(dst)) {
    const a = fs.statSync(src)
    const b = fs.statSync(dst)
    if (a.size === b.size && b.mtimeMs >= a.mtimeMs) return false
  }
  fs.copyFileSync(src, dst)
  return true
}

async function main() {
  // 1. 侧车可执行文件（即当前 Node 运行时）
  ensureDir(sidecarDir)
  const nodeExe = process.execPath
  if (!fs.existsSync(backendCjs)) {
    throw new Error(`后端产物不存在: ${backendCjs}，请先运行 npm run build:backend`)
  }
  if (copyIfChanged(nodeExe, sidecarPath)) {
    console.log(`[prepare] 已复制 Node 运行时 -> ${path.relative(root, sidecarPath)}`)
  } else {
    console.log('[prepare] Node 运行时已是最新')
  }

  // 2. bytenode 字节码 + loader
  const bytenode = require('bytenode')
  await bytenode.compileFile({
    filename: backendCjs,
    output: backendJsc,
    electron: false,
  })
  console.log(`[prepare] 已编译字节码 -> ${path.relative(root, backendJsc)}`)

  ensureDir(backendResDir)
  copyIfChanged(backendJsc, path.join(backendResDir, 'backend.jsc'))
  if (!fs.existsSync(loaderCjs)) {
    throw new Error(`侧车 loader 不存在: ${loaderCjs}，请检查 build-backend.mjs`)
  }
  copyIfChanged(loaderCjs, path.join(backendResDir, 'loader.cjs'))
  console.log('[prepare] 已准备 backend.jsc / loader.cjs')

  // 3. 内置 mysql 客户端：仅当前平台对应的目录存在时才复制。
  //    修复：仓库里的 resources/mysql-bin 是 Windows 二进制（git 跟踪），
  //    此前 Mac/Linux 构建也会把它拷进 src-tauri/resources（白拷一份，
  //    虽不会进包但浪费）；现在按平台取对应目录，不存在则跳过。
  if (mysqlBinSrc && fs.existsSync(mysqlBinSrc)) {
    const srcFiles = fs.readdirSync(mysqlBinSrc)
    const dstFiles = fs.existsSync(mysqlBinDst) ? fs.readdirSync(mysqlBinDst) : []
    const same =
      srcFiles.length === dstFiles.length &&
      srcFiles.every((name) => {
        const a = fs.statSync(path.join(mysqlBinSrc, name))
        const dst = path.join(mysqlBinDst, name)
        return fs.existsSync(dst) && fs.statSync(dst).size === a.size
      })
    if (!same) {
      fs.rmSync(mysqlBinDst, { recursive: true, force: true })
      fs.cpSync(mysqlBinSrc, mysqlBinDst, { recursive: true })
    }
    console.log('[prepare] 已准备内置 mysql 客户端')
  } else {
    console.log('[prepare] 当前平台不使用内置 mysql 客户端，跳过')
  }

  console.log('[prepare] sidecar 资源准备完成')
}

main().catch((error) => {
  console.error('[prepare] 失败:', error)
  process.exit(1)
})