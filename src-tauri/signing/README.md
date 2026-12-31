# 更新签名密钥

Tauri 自动更新使用 minisign 密钥对：**私钥只保存在维护者本地 `~/.tauri/sooboo.key`
与 GitHub Actions Secret（`TAURI_SIGNING_PRIVATE_KEY`）中，禁止提交到仓库**
（本目录的 `*.key*` 已加入 `.gitignore`）。对应公钥硬编码在
`src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`。

## ⚠️ 注意

- 拿到私钥的人可以签出**所有用户会自动安装**的更新包，等同发布权限，务必保密。
- 一旦泄露，应立即生成新密钥、替换 `tauri.conf.json` 中的公钥并发布新版本；
  老用户需要手动重装一次才能恢复自动更新。

## 使用

- 本地构建：`npm run build` 会自动读取 `TAURI_SIGNING_PRIVATE_KEY` 环境变量，
  未设置时回退 `~/.tauri/sooboo.key`。
- GitHub Actions（macOS 构建）：从仓库 Secret `TAURI_SIGNING_PRIVATE_KEY` 注入。
- 当前私钥无密码；如改用带密码的私钥，需设置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。
- 生成新密钥：`npx tauri signer generate -w ~/.tauri/sooboo.key`（公钥写入 tauri.conf.json）。

`npm run build:exe` 与 `npm run dev` 不需要私钥。
