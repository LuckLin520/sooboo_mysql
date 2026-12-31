# Electron → Tauri 2 迁移说明

> 分支：`feat/tauri-migration`。Electron 版本保留在 `master`，可随时对照/回退。

## 1. 架构

```
React 渲染进程（不变）
   │  window.ipcRenderer.invoke/send/on（兼容层，业务代码零改动）
   ▼
Tauri 2 Rust 壳（窗口/托盘/闪屏/关闭行为/原生对话框/剪贴板/通知/加密/自动更新）
   │  stdin/stdout NDJSON RPC
   ▼
Node 侧车（原 electron/*.ts 业务逻辑：mysql2 连接池、mysqldump、exceljs 导出、文件存储）
```

选择 Node 侧车而不是 Rust 重写后端的理由：mysql2 的预处理语句语义、查询中断（KILL QUERY）、
多语句、mysqldump/mysql 流式管道、exceljs 导出全部原样保留，迁移风险最低；代价是安装包内置
Node 运行时（约 +25~30MB 压缩后）。

### 目录

| 路径 | 说明 |
| --- | --- |
| `backend/` | Node 侧车（由原 `electron/` 迁移而来） |
| `backend/ipcCompat.ts` | 兼容 `ipcMain.handle/on`、`BrowserWindow.webContents.send` 与 `event.sender.send` |
| `backend/index.ts` | 侧车入口：注册全部 handler、刷新 `stdout` 协议、上报 ready |
| `src/platform/ipcBridge.ts` | 渲染层注入 `window.ipcRenderer`，转发到 Rust `backend_invoke/backend_send` |
| `src-tauri/src/backend.rs` | 侧车进程管理、NDJSON 协议、请求-响应表、事件转发 |
| `src-tauri/src/api.rs` | 原生通道拦截（对话框/剪贴板/加密/更新/价格窗口） |
| `src-tauri/src/ui.rs` | 闪屏、主窗口尺寸、关闭行为、托盘、开发者工具入口 |
| `src-tauri/src/crypto.rs` | Windows OSCrypt v10 兼容加密（DPAPI + AES-256-GCM） |
| `src-tauri/src/update.rs` | tauri-plugin-updater 封装，事件格式与旧 `update:status` 一致 |
| `scripts/build-backend.mjs` | esbuild 打包侧车 + loader |
| `scripts/prepare-sidecar.mjs` | 复制 Node 运行时、bytenode 编译、复制内置 mysql 客户端 |

### IPC 协议（NDJSON，一行一条）

```json
{"type":"request","id":1,"channel":"mysql:db:execute","args":[...],"noReply":false}
{"type":"response","id":1,"ok":true,"result":...}
{"type":"event","channel":"export:log","args":[...]}
{"type":"ready","pid":1234,"platform":"win32"}
```

`stdout` 只跑协议，业务日志全部重定向到 `stderr`（打包后写入 `~/.sooboo/logs/backend.log`）。
`noReply:true` 对应 `ipcRenderer.send`。

## 2. 数据兼容

- 本地数据目录不变：`~/.sooboo/data/*.json`、`~/.sooboo/backups/`。
- 关闭行为文件不变：`~/.sooboo/data/closeBehavior.json`（由 Rust 读写）。
- **加密密码完全兼容**：Electron 30 的 `safeStorage` 在 Windows 上是 Chromium OSCrypt v10
  （`v10` + 12 字节 nonce + AES-256-GCM），密钥以 DPAPI 保护后存于
  `%APPDATA%/<app>/Local State` 的 `os_crypt.encrypted_key`。
  新版本首次启动会读取该密钥、用 DPAPI 重新备份到 `~/.sooboo/data/.oscrypt_key`，
  之后老密文直接解密，用户无需重填密码。
- **不兼容项**：登录 token 存在渲染层 `localStorage`，Electron（`file://`）与 Tauri
  （`http://tauri.localhost`）是不同源，升级后需要重新登录一次；连接、查询、模型、设置不受影响。
- macOS / Linux 暂未实现 Keychain / Secret Service 兼容，`crypto:isAvailable` 返回 false，
  与旧版无 keyring 时的降级行为一致（明文保存，可正常使用，只是不再加密新增密码）。

## 3. 行为差异

| 能力 | Electron | Tauri |
| --- | --- | --- |
| PRO 价格页 | `<webview>` 内嵌 | 独立 Tauri 窗口（`app:openPriceWindow`） |
| 关闭窗口询问 | 原生 MessageBox + 勾选框 | 应用内 antd Modal（`CloseBehaviorModal`），保留“记住选择” |
| 自动更新 | electron-updater + `latest.yml` | tauri-plugin-updater + 签名产物 + `latest.json` |
| 更新安装时机 | 退出时静默安装 | 用户点「立即重启」安装；未点则下次启动重新下载 |
| 外链 | `setWindowOpenHandler` | `app:openExternal` 交给系统浏览器 |
| 开发者工具 | before-input-event 隐藏快捷键 | 前端键盘监听 + `app:openDevTools` |
| 代码保护 | bytenode（主进程）+ obfuscator（渲染层） | bytenode（侧车 .jsc）+ obfuscator（渲染层） |

> 旧 Electron 客户端无法通过自带更新器升级到 Tauri 版本（更新协议与产物格式不同），
> 需要引导用户手动下载安装一次。

## 4. 构建与发布

开发：

```bash
npm run dev            # = tauri dev（自动构建侧车 + 启动 Vite）
npm run dev:backend    # 单独 watch 侧车代码（改 backend/ 时可选）
```

构建（签名私钥由包装脚本自动注入）：

```bash
npm run build        # 使用环境变量或 ~/.tauri/sooboo.key，生成安装包 + 更新签名
npm run build:exe    # 只编译 exe（--no-bundle），不需要私钥
```

私钥查找顺序：`TAURI_SIGNING_PRIVATE_KEY` → `~/.tauri/sooboo.key`（GitHub Actions 走仓库 Secret 注入）。

> ⚠️ **私钥禁止入库**（`src-tauri/signing/*.key*` 已被 `.gitignore` 忽略）。仓库已开源，
> 私钥等同自动更新发布权限。若外泄，立即轮换密钥并让老用户手动重装一次。

首次生成私钥（公钥需写入 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`）：

```bash
npx tauri signer generate -w ~/.tauri/sooboo.key
```

可用 `TAURI_SIGNING_PRIVATE_KEY` 指向其他私钥文件；密码保护时再设置
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。缺失私钥时脚本会直接给出中文指引，
不会再抛 `A public key has been found, but no private key`。

产物在 `src-tauri/target/release/bundle/nsis/`：
`SooBoo Mysql_<version>_x64-setup.exe`、对应的 `.sig`，以及脚本生成的 `latest.json`。

发布仍走 GitHub Releases（`LuckLin520/sooboo_mysql`），由 `npm run release` 完成
版本号同步（package.json / tauri.conf.json / Cargo.toml）→ 构建 → 建 Release →
上传 exe、sig、`latest.json`（最后上传）→ 清理历史版本。

## 5. 防逆向 / 完整性加固

迁移本身不会自动提高防逆向门槛（渲染层混淆与后端 bytenode 均沿用），以下是额外做的加固：

| 措施 | 实现 | 挡住什么 / 挡不住什么 |
| --- | --- | --- |
| 侧车资源哈希校验 | `src-tauri/build.rs` 编译期把 `loader.cjs`、`backend.jsc` 的 SHA-256 写进二进制；`src-tauri/src/integrity.rs` 启动侧车前逐字节校验 | 挡住直接替换资源注入代码；挡不住同时 patch 主程序跳过校验 |
| devtools 口令下沉 | 口令哈希只存在于 `src-tauri/src/ui.rs`；渲染层只把候选字符串交给 Rust 比对 | 渲染层不再有可离线爆破的哈希；release 下任何 JS 直接调 `app:openDevTools` 都无法开启 |
| Release 构建加固 | `Cargo.toml` 的 `[profile.release]`：`lto=true`、`codegen-units=1`、`strip=true`、`panic="abort"` | 去符号、增加静态分析成本；挡不住熟练逆向 |
| 更新包签名 | minisign 私钥在 `src-tauri/signing/`，构建时签名、客户端用内置公钥校验 | 防更新包/`latest.json` 被替换；**私钥入库意味着仓库读权限=发布权限，仓库必须保持私有** |

仍然存在的风险（按攻击成本从低到高）：

- 安装目录里的 `sooboo-backend.exe` 是标准 Node 运行时，可以配自定义 loader 对 `backend.jsc` 做动态 hook（哈希校验只覆盖 loader/jsc，未覆盖 node.exe 本体）；
- `.jsc` 是 V8 字节码而非加密，字符串常量可被提取；
- 客户端 PRO 判定与 devtools 口令都只能提高成本，无法作为安全边界；
- 安装包与 exe 尚未做 Windows 代码签名。

## 6. 状态与待办

已完成并验证：

- [x] Node 侧车 + NDJSON RPC + Rust 桥（读写本地数据、MySQL 连接池、information_schema 查询均实测通过）
- [x] Windows 旧密文兼容解密
- [x] 闪屏、单实例、托盘、关闭询问（含“记住选择”）、通知、开发者工具快捷键
- [x] 自动更新代码与签名产物（`latest.json` 由发布脚本生成）
- [x] NSIS 打包：**34.9 MiB**（Electron 同版本 92 MB，约减少 62%）
- [x] 删除 `electron/`、`electron-builder-config.js`、electron-* 依赖
- [x] `scripts/release.js` 改为 Tauri 产物（exe → sig → latest.json）
- [x] `CLAUDE.md` 架构章节同步
- [x] 侧车资源完整性校验、devtools 口令下沉、release 编译加固

待办：

- [ ] macOS / Linux 加密兼容（Keychain / Secret Service）
- [ ] macOS 签名/公证、Linux 打包验证（侧车需对应平台的 Node 运行时）
- [ ] 托盘图标、闪屏在真实桌面会话下的视觉验收（本次迁移环境无法持续截屏）
- [ ] 正式发布时把版本号 bump 到 1.5.0（1.4.1 已被 Electron 版占用）
- [ ] 可选：后端字符串数组混淆后再 bytenode；校验 node.exe 本体哈希；Windows 代码签名