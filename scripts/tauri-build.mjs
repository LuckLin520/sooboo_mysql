/**
 * `npm run build` 的包装：自动注入 Tauri 更新签名私钥。
 *
 * 背景：tauri.conf.json 配置了 `plugins.updater.pubkey` 且开启
 * `bundle.createUpdaterArtifacts`，因此 `tauri build` 必须有私钥，否则报
 * “A public key has been found, but no private key”。
 *
 * 优先级：
 *   1. 已设置的 TAURI_SIGNING_PRIVATE_KEY（可为路径或密钥字符串）
 *   2. 默认私钥 ~/.tauri/sooboo.key
 * `--no-bundle`（只编译 exe、不打包）不需要签名，直接跳过检查。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const cliPath = path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
const args = process.argv.slice(2)
const noBundle = args.includes('--no-bundle')

if (!fs.existsSync(cliPath)) {
  console.error(`✗ 未找到 Tauri CLI：${cliPath}\n请先执行 npm install`)
  process.exit(1)
}

const env = { ...process.env }
const defaultKey = path.join(os.homedir(), '.tauri', 'sooboo.key')

// 私钥优先级：环境变量 > ~/.tauri/sooboo.key（私钥禁止入库）
let keyPath = ''
let keySource = ''
if (!noBundle) {
  if (env.TAURI_SIGNING_PRIVATE_KEY) {
    keyPath = env.TAURI_SIGNING_PRIVATE_KEY
    keySource = 'env'
  } else if (fs.existsSync(defaultKey)) {
    keyPath = defaultKey
    keySource = 'home'
  }

  if (!keyPath) {
    console.error('')
    console.error('✗ 未找到更新签名私钥')
    console.error('')
    console.error('  tauri.conf.json 已配置 updater 公钥并开启 createUpdaterArtifacts，')
    console.error('  因此完整打包必须有对应私钥；请任选一种处理：')
    console.error('')
    console.error('  1) 使用已有私钥：设置 TAURI_SIGNING_PRIVATE_KEY 指向私钥文件')
    console.error('     PowerShell:  $env:TAURI_SIGNING_PRIVATE_KEY="D:\\keys\\sooboo.key"')
    console.error('     Bash:        export TAURI_SIGNING_PRIVATE_KEY=~/.tauri/sooboo.key')
    console.error('')
    console.error('  2) 首次生成（生成后把公钥写入 tauri.conf.json 的 plugins.updater.pubkey）：')
    console.error('     npx tauri signer generate -w ~/.tauri/sooboo.key')
    console.error('')
    console.error('  3) 只编译可执行文件、不生成安装包/签名：npm run build:exe')
    console.error('')
    process.exit(1)
  }

  env.TAURI_SIGNING_PRIVATE_KEY = keyPath
  if (keySource === 'home') {
    console.log(`🔑 使用本机更新签名私钥：${keyPath}`)
  }
  // 本机默认私钥无密码；未显式设置密码时传空串，避免 CLI 交互阻塞。
  // 使用环境变量指定的私钥时尊重调用方设置（密码保护需自行提供密码）。
  if (keySource !== 'env' && env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD === undefined) {
    env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
  }
}

/**
 * 打包构建统一关闭主窗口的 DevTools（`tauri dev` 不受影响）。
 *
 * 必须在创建窗口时通过配置传入：WebView2 的 `AreDevToolsEnabled` 在
 * `NavigationStarting` 之后修改，要等下一次顶层导航才生效，而 SPA 不会再有顶层导航，
 * 运行期（ui.rs 的 harden_webview）再改就等于没改。JSON 合并对数组是整体替换，
 * 所以这里从 tauri.conf.json 读出完整 windows 数组再改，避免配置漂移。
 */
function createSecurityConfigOverride(extraArgs) {
  if (extraArgs.some(arg => arg === '--config' || arg.startsWith('--config='))) return null
  const confPath = path.join(root, 'src-tauri', 'tauri.conf.json')
  const conf = JSON.parse(fs.readFileSync(confPath, 'utf8'))
  const windows = conf?.app?.windows
  if (!Array.isArray(windows) || windows.length === 0) return null

  const patched = windows.map(win => win.label === 'main' ? { ...win, devtools: false } : win)
  const overridePath = path.join(os.tmpdir(), `sooboo-tauri-release-${process.pid}.json`)
  fs.writeFileSync(overridePath, JSON.stringify({ app: { windows: patched } }, null, 2))
  return overridePath
}

const securityConfig = createSecurityConfigOverride(args)
if (securityConfig) {
  args.push('--config', securityConfig)
  console.log('🔒 打包构建：主窗口 DevTools 已关闭')
}

const child = spawn(process.execPath, [cliPath, 'build', ...args], {
  cwd: root,
  env,
  stdio: 'inherit',
})

const cleanupSecurityConfig = () => {
  if (securityConfig) {
    try { fs.unlinkSync(securityConfig) } catch { /* 文件已被清理 */ }
  }
}

child.on('error', (error) => {
  cleanupSecurityConfig()
  console.error(`✗ 启动 Tauri CLI 失败：${error.message}`)
  process.exit(1)
})

child.on('exit', (code) => {
  cleanupSecurityConfig()
  process.exit(code ?? 1)
})