# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

SooBoo MySQL Client — 基于 **Tauri 2 + React** 的桌面 MySQL 数据库管理工具。中文界面，用户为中国开发者。功能面覆盖连接管理、SQL 编辑器、对象管理、数据浏览编辑、迁移同步三件套、导入导出、备份还原、命令行终端与物理模型设计器。

架构上 Rust 只做壳（窗口/托盘/原生能力/更新/加密），全部数据库与文件业务跑在一个内置 Node 侧车里（保留原 Electron 主进程代码），渲染层通过兼容层保持 `window.ipcRenderer` 调用方式不变。详见 `docs/tauri-migration.md`。

## 常用命令

```bash
npm run dev          # = tauri dev：构建 Node 侧车 + 启动 Vite + 编译 Rust 壳
npm run dev:prod     # 以 production 环境变量起 Vite（连线上后端调试；需另起 tauri dev）
npm run dev:backend  # 单独 watch backend/ 改动（dev 中改侧车代码时开一个，或重启 dev）
npm run build        # 完整打包：自动注入 ~/.tauri/sooboo.key，tsc + 侧车 + vite + NSIS
npm run build:exe    # 只编译 release exe（--no-bundle，不需要签名私钥）
npm run build:vite   # 只跑 tsc + 侧车构建 + vite build（不编译 Rust、不打包）
npm run build:sidecar # 只重新准备侧车资源（Node 运行时/字节码/内置 mysql 客户端）
npm run lint         # ESLint 检查（--max-warnings 0，历史遗留错误尚未清零）
npm run tsc          # 仅 TypeScript 类型检查（不输出文件）
npm run release      # 一键发布：同步版本 → 构建 → 建 GitHub Release 并上传 exe/sig/latest.json → 清理历史版本（需 GH_TOKEN）
npm run release -- 1.2.0   # 指定新版本号发布
npm run release -- --upload-only   # 跳过 bump 与构建，只重传 release/<version>/ 里的产物
npm run release -- --clean-only    # 只清理历史 Release 与 tag，不构建不发布
npm run release -- --keep-old      # 本次保留历史版本（不清理）
npm run release -- --dry-run       # 只校验产物与上传名，不建 Release、不上传
```

项目**无单元测试框架**,lint + tsc 是唯一的静态检查门;改动跑 `npx tsc --noEmit` 确认类型无误。

环境变量在 `.env.development` / `.env.production`：`VITE_API_URL`（云端后端地址）、`VITE_IS_ENCRY`（云端通信是否加密）、`VITE_SERVER_PUBLIC_KEY`（RSA 公钥）。

## 架构

### 进程模型（Tauri 壳 + Node 侧车）

- **Rust 壳** (`src-tauri/src/`): 窗口/闪屏/托盘/关闭行为、原生对话框、剪贴板、系统通知、加密、自动更新
- **Node 侧车** (`backend/`): 全部数据库/文件业务，由 Tauri 内置 Node 运行时启动（dev 用系统 `node`）
- **渲染进程**: React SPA，无路由，纯 Tab 驱动导航；`src/platform/ipcBridge.ts` 在启动时注入
  `window.ipcRenderer`，业务代码保持原调用方式

**IPC 协议**：渲染进程 invoke → Rust 命令 `backend_invoke` → 侧车 stdin 一行 JSON 请求；
侧车 stdout 返回 `response`，主动推送走 `event`，Rust 统一转发为 Tauri 事件 `backend:event`。
`stdout` 被协议独占，业务日志全部走 `stderr`（打包后落 `~/.sooboo/logs/backend.log`）。
协议与实现见 `backend/ipcCompat.ts`、`src-tauri/src/backend.rs`。

### 被动通道 / Handler 分组

| 模块           | Channel 前缀                     | 处理位置                             | 职责                             |
| ------------ | ------------------------------ | -------------------------------- | ------------------------------ |
| MySQL        | `mysql:db:*`                   | `backend/mysqlHandle.ts`         | 连接池管理、查询执行、元数据获取               |
| Backup       | `backup:*`                     | `backend/backupHandle.ts`        | mysqldump/mysql CLI 备份恢复       |
| Storage      | `storage:*`                    | `backend/storageHandle.ts`       | JSON 文件持久化 (`~/.sooboo/data/`) |
| ExportImport | `exportImport:*`               | `backend/exportImportHandle.ts`  | SQL 导出导入流式日志                   |
| 原生通道      | `app:notify` / `app:stopFlash` / `app:rendererReady` / `app:closeResponse` / `app:openPriceWindow` / `app:openExternal` / `app:openDevTools` / `clipboard:readText` / `dialog:pickFile` | `src-tauri/src/api.rs` + `ui.rs` | 通知/闪烁、剪贴板、文件对话框、价格窗口、关闭询问、开发者工具 |
| Crypto       | `crypto:encrypt/decrypt/isAvailable` | `src-tauri/src/crypto.rs`        | Windows OSCrypt v10 兼容加密（DPAPI + AES-GCM） |
| Update       | `update:check/install/status`  | `src-tauri/src/update.rs`        | tauri-plugin-updater 检查/下载/安装更新，事件格式不变 |

MySQL 连接池在侧车里以 `Map<dataSourceId, Pool>` 管理，支持断线重连（通过事件通道通知渲染进程）
和查询中断（`executingQueries` map 追踪）。**业务 handler 的写法保持 Electron 风格**
（`ipcMain.handle` / `ipcMain.on` / `event.sender.send`），兼容层在 `backend/ipcCompat.ts`。
新增原生能力（对话框等）时，在 `api.rs` 的 `handle_host_invoke` 里拦截 channel，不要塞给侧车。

### 渲染进程架构

**状态管理**: 三个 Zustand store（`src/store/`）：

- `common.ts` — 连接列表（本地+云端）、选中数据源/数据库/表、Tab 列表与活跃 Tab、连接状态
- `user.ts` — 登录用户态、登录/升级弹窗开关
- `update.ts` — 自动更新状态（版本、下载进度）

**Service 层**: 所有 service 均为单例类。本地持久化走 `fileStorageService`（IPC `storage:*`），云端走 `cloudDataApi`（ofetch → `VITE_API_URL`）。所有 IPC 调用经 `src/platform/ipcBridge.ts` 注入的 `window.ipcRenderer` 兼容层进入 Tauri，**新增 service 继续沿用 invoke/send/on 写法即可**。

```
fileStorageService (IPC storage:*)
  ├── dbConnectionService  (key: 'db_connections')
  ├── savedQueryService    (key: 'savedQueries')
  ├── sqlLogService        (key: 'sqlOperationLogs')
  ├── settingsService      (key: 'settings')
  └── modelService         (key: 'db_models')

MysqlService (IPC mysql:db:*)
  ├── metadataService (缓存元数据，TTL 过期)
  └── UserService

云端体系 (基于 cloudDataApi)
  ├── authService              登录/注册/登出，token 管理
  ├── cloudConnectionService   云端数据源 pull/push
  ├── cloudSavedQueryService   云端已保存查询 pull/push
  ├── cloudSyncService         云端数据变更同步
  └── userScope.ts             initLocalData() / syncCloudData() 编排入口

cryptoService (IPC crypto:*)   OSCrypt v10 兼容加密（DPAPI+AES-GCM），密文带 `enc:v1:` 前缀，老密文可直接解密
entitlementService             PRO 权益判定（Capability → allowed/login/upgrade）
messageService / ModalService  (antd message/modal 封装)
notify (NotifyService.ts)       (antd notification + 系统级提醒,失焦时任务栏闪烁)
backupService (IPC backup:*)
```

### 本地 / 云端数据模型

**本地数据整机共享，不按登录用户隔离；登录只影响云端数据。** 这是刻意设计，改动数据存储逻辑前必须先理解：

- 应用启动调 `userScope.initLocalData()` 一次性加载全部本地 service；登录/登出**不重载**本地数据
- 登录/登出调 `userScope.syncCloudData(email)`：登录 pull 云端数据源+查询到内存，登出仅清云端内存缓存（数据保留在后端）
- **401 被动掉线不调 `syncCloudData`**——避免云端 Tab 突然清空；只有显式登录/登出才同步
- store 里本地连接 (`connections`) 与云端连接 (`cloudConnections`) 是两个列表，UI 分组展示
- **下游组件只持有 `dataSourceId` 时不要只查本地列表**：连接配置统一用 `utils/connectionLookup.ts` 的 `getConnectionById()`（本地→云端），需要列表用 `hooks/useAllConnections.ts`，建池用 `MysqlService.ensureDataSource()`。只查 `state.connections` 会让云端数据源报「数据源连接池未初始化」
- 物理模型（`modelService`）与已保存查询、操作日志、设置一样只存本地，**不进云端**

### PRO 权益门禁

高级能力通过 `entitlementService.check(capability, user)` 判定，Capability 定义在 `src/types/auth`：`dataTransfer | structureSync | dataSync | cloudConnectionSync | cloudSavedQuerySync`。前端统一用 `useRequirePro()` hook 包裹入口：未登录弹登录框，非 PRO 弹升级框。**新增 PRO 功能时在 `src/types/auth` 加 Capability、在 `entitlementService.FEATURE_TITLES` 加标题，入口统一走 `requirePro()`。**

升级弹窗 `ProUpgradeModal.tsx` 打开价格页时调用 `app:openPriceWindow`，由 Rust 创建**独立 Tauri 窗口**（Tauri 2 没有 Electron 的 `<webview>` 标签）。价格窗关闭后再次打开会复用已有窗口。

关闭窗口的确认弹窗走 `CloseBehaviorModal.tsx`：Rust 在 `CloseRequested` 被拦截时推送 `app:closeRequest`，前端弹 antd Modal（含“记住选择”），结果通过 `app:closeResponse` 回传；**不要改回原生 MessageBox**，它不支持勾选框，且右上角 X 的语义会与“退出程序”混淆。

### SQL 编辑器与 Monaco 封装

**所有 Monaco 编辑器统一走 `MonacoEditor.tsx`（含 `MonacoDiffEditor`），不要直接用 `@monaco-editor/react` 的裸 `Editor`。** 该封装默认 `githubLight` 主题，并在 `beforeMount`（早于 `@monaco-editor/react` 内部 `setTheme`）里幂等注册主题，避免后挂载编辑器的默认 `light` 覆盖；主题定义在 `utils/monacoTheme.ts`。使用方：SQL 编辑器、SQL/DDL 预览、迁移同步与导入导出的 SQL 预览、模型 SQL 导入导出、视图/函数/触发器/事件编辑器。

查询 Tab 编排在 `SqlEditor.tsx`，编辑器封装在 `SqlCodeEditor.tsx`（补全用 `@codemirror/autocomplete` 的关键词/表列数据）。SQL 美化用 `sql-formatter`。快捷键：Ctrl+R 执行全部、Ctrl+Shift+R 执行选中、Ctrl+Shift+F 美化、Ctrl+S 保存查询。

### 迁移同步三件套

数据传输 / 结构同步 / 数据同步（`DataTransfer/` `StrucSync/` `DataSync/`）**不是 Tab，是 `ResizableModal` 弹窗**，向导式分步（Step1~4），全部属 PRO 能力。**向导前后跳步会保留已选连接、库、表与比较结果**，不重复加载/比较（相关状态由弹窗宿主持有，步骤组件不做副作用重跑）。导出导入（`ExportImport/`）同样走弹窗 + 后台任务 + 流式日志。

**Tab 驱动导航**: 无 react-router。`MainContent.tsx` 渲染 antd `<Tabs>`，Tab 类型（`store/common.ts` 的 `TabType`）包括 `objects | query | table-data | table | user-manager | user-edit | view-manager | backup-manager | command-line | function-manager | trigger-manager | event-manager | model`。Tab key 为时间戳。`model`（物理模型设计器）Tab 的 ref 存在 `MainContent.tsx` 的 `modelEditorRefs` 里，关闭时调 `ModelEditorHandle.save()` 触发未保存提示。

**布局**: Header > Toolbar > \[LeftMenu | MainContent | RightInfo] > Footer。`DraggableContainer` 提供面板拖拽调整宽度。

### VirtualEditableTable 组件

自研虚拟滚动可编辑表格，不使用 antd Table。核心文件在 `src/components/VirtualEditableTable/`：

- `VirtualGrid.tsx` — 行列双向虚拟化（@tanstack/react-virtual），div-based 布局，支持列宽拖拽、列拉伸填满容器、左侧固定列
- `VirtualCell.tsx` — 单元格渲染与编辑态切换，右键菜单（设为 NULL），校验
- `VirtualEditableTable.tsx` — 编排层：列元数据处理、行增删改追踪、新增行背景色（主题色 40% 透明度）、校验逻辑串联
- `useEditTracker.tsx` — 编辑状态追踪 hook（修改/新增/删除行记录）
- `FilterSortBar.tsx` — 列筛选排序
- `HeaderContextMenu.tsx` — 表头右键菜单

关键设计决策：

- 列拉伸：`ResizeObserver` 跟踪容器宽度，`stretchedColumns` 计算均摊增量，位置从 `stretchedColumnPositions` 直接计算而非 virtualizer 缓存
- 列宽拖拽：拖拽中列不参与均摊，用自然宽度作起始值避免 delta 被稀释
- cell 编辑：双击进入编辑态，Tab/Enter 切换，Esc 取消，右键"设为 NULL"
- 校验链：`cellEditUtils.validateValue` → 列元数据（类型/nullable/auto\_increment/默认值）→ 错误提示
- 新增行 `autoFillable` 属性：auto\_increment 或有 DEFAULT 的列，新增行右键允许设 NULL（INSERT 时省略让 DB 自动填充）

### 表结构编辑器（公共组件）

`TableStructureEditor.tsx` 抽出「字段表格 + 选中行属性面板 + 索引编辑 + 表级设置（表名/注释/引擎/字符集/排序规则）」整套交互，是**受控组件**：宿主持有 `fields` / `indexes` / `engine` 等全部状态，通过 `onFieldsChange` / `onIndexesChange` 等回调写回。可选 props 决定显示哪些 Tab——传 `sqlPreview` 才显示 SQL 预览 Tab，传 `foreignKeys` / `fkTableOptions` / `selfTableName` 才显示外键 Tab，`scrollY` 用于适配 Tab 全屏与弹窗内两种高度。

两个宿主：`TableEditor.tsx`（新建表/修改表 Tab，外包一层 diff 生成 ALTER）与 `ModelDesigner/TableEditModal.tsx`（模型编辑表弹窗，传 `foreignKeys` 启用外键 Tab）。配套 `src/utils/tableFieldUtils.ts` 提供字段工厂、变更检测、类型切换清理、结构校验，两个宿主共用。

### 物理模型设计器（ModelDesigner）

纯前端 ER 建模，**与数据源无关**：`types/model.ts` 的 `ModelDoc` = 表（含画布坐标 `x` / `y` / `width`）+ 表间外键 `ModelRelation` + 二级索引 `ModelIndex`，列语义与 `TableEditor` 的 `Field` 对齐以便复用 `TypeConfig`。持久化走 `modelService`（本地整机共享，**不进云端**）。

入口是 Toolbar 的「模型」按钮，开 `type: 'model'` 的 Tab；同一 `modelId` 已开则切到已有 Tab。

`ModelEditor.tsx` 是编排层（工具栏、弹窗状态、保存/重命名），子组件职责：

| 文件                       | 职责                                     |
| ------------------------ | -------------------------------------- |
| `ModelCanvas.tsx`        | Canvas 2D 自绘画布：表、外键连线、索引徽标，及缩放/平移/框选/拖拽 |
| `TableEditModal.tsx`     | 编辑表结构（复用 `TableStructureEditor` + 外键 Tab） |
| `RelationEditModal.tsx`  | 新增/编辑外键（含 CASCADE / SET NULL 等参照动作）    |
| `ImportFromDbModal.tsx`  | 从数据源导入已有表结构为模型表                        |
| `SqlExchangeModal.tsx`   | 模型 ↔ SQL 双向（Monaco 预览/编辑）              |
| `SyncToDbModal.tsx`      | diff 模型与目标库，逐表生成 CREATE/ALTER 后同步      |
| `ModelListModal.tsx`     | 模型列表：打开 / 重命名 / 删除                     |

**SQL 生成与反向解析集中在 `utils/modelSqlUtils.ts`**：导出侧 `generateModelSql` / `generateCreateTableSql` / `generateRelationSql`，解析侧 `parseSqlToModel` / `parseCreateTables`，差异比对 `diffTableForSync`（供同步用），布局 `layoutModelTables`。改列语义时 `ModelColumn` ↔ `Field` 的互转（`tableFieldUtils`）必须同步，否则导出 SQL 与同步结果会错。

画布交互：空格+拖动平移、Ctrl+滚轮缩放、框选多选、Ctrl+点击多选、双击表编辑、拖表右边缘调宽（`width` 持久化，右键可恢复自适应）、右键菜单（新建表/复制表/编辑表/删除表/添加外键/自动排列/缩放适应画布/显示注释/显示值约束）。视口平移做了钳制，保证表不会被拖出可视范围而丢失。

### MySQL 类型系统

`src/utils/TypeConfig.ts` 定义 MySQL 列类型配置：每个类型有 `label`、`group`（number/string/date/binary/other）、`props`（可用属性如 length/decimals/unsigned/ai/null/default/enumValues/charset/collation）、可选 `defaultLength`/`defaultOptions`。类型切换时按三段逻辑处理 length/decimals/enumValues（类型不支持→清空，支持且有默认值→填入，支持但无默认值→清空），实现集中在 `src/utils/tableFieldUtils.ts`，被表结构编辑器与模型编辑弹窗共用。

## UI 框架与样式

- **Ant Design 6** + `antd-style`（CSS-in-JS），全局 ConfigProvider 设 `zhCN`、primary `#00b96b`、borderRadius 2、size small
- **Tailwind CSS 4**（通过 `@tailwindcss/vite` 插件，非 PostCSS）
- antd design token 变量：`--ant-color-primary`、`--ant-color-text-secondary` 等
- CSS `color-mix()` 用于透明色混合（如新增行背景色）

## 路径别名

`@` → `./src`（TypeScript paths 和 Vite resolve.alias 均配置）

## 构建链、发布与自动更新

`npm run build` 的完整链路：`tsc` → esbuild 打包侧车（`backend.cjs` + `loader.cjs`）→ `vite build`（渲染层混淆）→ `scripts/prepare-sidecar.mjs`（复制 Node 运行时、bytenode 生成 `.jsc`、复制内置 mysql 客户端）→ `tauri build`（Rust release 编译 + NSIS 打包 + 更新签名）。两个代码保护环节：

- **bytenode**：侧车的 `backend.cjs` 编译成 V8 字节码 `backend.jsc`，打包后由内置 Node 执行 `loader.cjs` 再加载字节码，源码不落地。**`.jsc` 与 Node 运行时的 V8 版本绑定**——升级内置 Node 版本后必须重新生成（`npm run build:sidecar` 会自动做）
- **vite-plugin-obfuscator**：渲染层代码混淆（`vite.config.ts` 中 `viteObfuscateFile`）

**发布**：`scripts/release.js` 一键完成 bump 版本号（含刷新 `package.json` 的 `releaseDate`，「关于」弹窗读取）→ 构建 → **由脚本自己建正式 Release 并上传产物** → 清理历史版本。前置：环境变量 `GH_TOKEN`（repo 权限）。**源码仓库与发布渠道均为 GitHub**（`LuckLin520/sooboo_mysql`），脚本不 push 源码。

**历史版本清理**：上传成功后才删除当前版本之外的所有 Release 与其版本号 tag（含没有 Release 的悬空 tag），线上只保留最新一版。构建或上传失败会提前退出，旧版本保持不动，所以清理永远发生在「新版完整可用」之后。已删版本的安装包在本地 `release/<版本>/` 有留存，需要时切回对应版本用 `--upload-only` 重传。想保留历史版本用 `--keep-old`，只想清理用 `--clean-only`。

Tauri 不自动发布：`tauri build` 只产出安装包与签名，Release 的创建与上传由脚本用 GitHub API + 系统 `curl.exe` 完成，流程里不存在草稿态。产物按 **exe → exe.sig → `latest.json`** 顺序上传，`latest.json` 最后落地，保证自动更新客户端不会读到半套产物。`latest.json` 由脚本生成，`platforms.windows-x86_64.signature` 取 `.sig` 内容、`url` 指向 Release 里的安装包；**上传文件名必须与 `latest.json` 中的 URL 完全一致**（文件名含空格，脚本用 `encodeURI` 处理）。`--upload-only` 用于构建成功但上传失败时重传，不必重新构建。

构建前置：更新签名私钥的查找顺序为 **`TAURI_SIGNING_PRIVATE_KEY` 环境变量 > `~/.tauri/sooboo.key`**，由 `scripts/tauri-build.mjs` 自动注入（`npm run build` 已包装，无需手动 export）。GitHub Actions 的 macOS 构建通过仓库 Secret `TAURI_SIGNING_PRIVATE_KEY` 注入。对应公钥在 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`。

> ⚠️ 更新签名私钥**禁止入库**（`src-tauri/signing/*.key*` 已加入 `.gitignore`）；仓库已开源，任何拥有私钥的人都能签出用户会自动安装的更新包。一旦泄露需立即轮换密钥并让老用户手动重装一次。缺私钥时包装脚本会给出生成/指定路径的指引，不再抛 Tauri 的英文原始错误。

**自动更新**：tauri-plugin-updater + `src-tauri/src/update.rs`，事件仍走 `update:status`（`update:check/install/status`），渲染端 `useAutoUpdater.tsx` 无需改动。启动 10s 后检查、窗口激活 1 小时节流、后台静默下载；下载完成推送 `downloaded`，用户点「立即重启」时安装（NSIS 安装器接管后进程退出）。**Tauri 没有 Electron 的 `autoInstallOnAppQuit`**：用户不点就下次启动重新检查下载。

**云端通信加密**：登录后云端请求采用 RSA + AES 动态混合加密（`jsencrypt` + `crypto-js`，公钥在 `VITE_SERVER_PUBLIC_KEY`，开关 `VITE_IS_ENCRY`）；本地敏感字段（如数据库密码）走 Rust 侧 OSCrypt v10 兼容加密（Windows DPAPI + AES-256-GCM，密文 `enc:v1:` 前缀，可直接解密旧 Electron 密文）。

## 打包与多端支持

打包配置在 `src-tauri/tauri.conf.json`：当前只配置 Windows NSIS（`currentUser` 安装）。三端共用同一份代码，但侧车依赖的 Node 运行时按平台不同，**目前只在 Windows 上完成打包验证**。

**侧车布局**（`bundle.resources` + `bundle.externalBin`）：

- `src-tauri/binaries/sooboo-backend-<target-triple>[.exe]` — 内置 Node 运行时（由 `prepare-sidecar.mjs` 从构建机的 `process.execPath` 复制，因此**只能本平台构建**）
- `src-tauri/resources/backend/loader.cjs` + `backend.jsc` — 启动引导与字节码
- `src-tauri/resources/mysql-bin/` — Windows 内置 mysqldump/mysql 及依赖 DLL

这些目录由脚本生成，已加入 `.gitignore`。**新增资源文件时必须同时更新 `tauri.conf.json` 的 `resources` 列表**，否则打包后运行时找不到。

### mysqldump / mysql 二进制查找

侧车通过 `backend/mysqlBinUtils.ts` 的 `findMysqldump()` / `findMysqlClient()` 定位二进制,查找顺序:

1. **内置打包目录** — Rust 通过环境变量 `SOOBOO_MYSQL_BIN_DIR` 注入：dev 为项目 `resources/mysql-bin/`，打包后为 `资源目录/resources/mysql-bin/`（`getBundledBin` 按平台拼 `.exe` 后缀）
2. **PATH** — `where`(win)/`which`(unix)
3. **平台常见安装路径**(`getPlatformBinFallbacks`):
   - Windows: `C:\Program Files\MySQL\*\bin\`、XAMPP、WAMP
   - macOS: `/opt/homebrew/bin/`、`/opt/homebrew/opt/mysql-client/bin/`、`/usr/local/bin/`、`/usr/local/mysql/bin/`、`/opt/local/bin/`、`/Applications/MAMP/Library/bin/`(含版本子目录)
   - Linux: `/usr/bin/`、`/usr/local/bin/`、`/opt/mysql/bin/`

找不到时调用 `getMissingBinMessage(name)` 返回平台相关的友好提示(Mac 提示 `brew install mysql-client`,Linux 按发行版给 apt/yum/pacman 命令,Windows 提示重装应用),错误经 IPC 抛到前端的 antd modal 显示。**新增需要 mysql CLI 的功能时务必沿用此模式**,不要直接 throw 静态字符串。

### 防篡改与加固

- `src-tauri/build.rs` 编译期把 `resources/backend/loader.cjs`、`backend.jsc` 的 SHA-256 嵌入二进制；
  `src-tauri/src/integrity.rs` 在打包环境启动侧车前校验，资源被替换会拒绝启动。
  **改动侧车产物后必须重新执行 `npm run build:sidecar`**（`build:web` 已包含），否则哈希不匹配。
- 开发者工具口令的 SHA-256 只存在于 `src-tauri/src/ui.rs`，渲染层不保存哈希
  （`src/platform/devtoolsShortcut.ts` 只负责收集字符）。
- **打包构建下 DevTools（含快捷键）与 WebView2 原生右键菜单均已关闭**：
  1. **主防线**：`Cargo.toml` 的 `tauri` 依赖**不启用 `devtools` feature**。wry 在非 debug
     构建下默认 `devtools = false`，WebView 创建时 DevTools 即不存在，F12 /
     Ctrl+Shift+I 都无从打开。**不要重新加上这个 feature。**
  2. **运行期加固**：`ui.rs` 的 `harden_webview`（仅 release）关掉
     `AreDefaultContextMenusEnabled` 与 `AreBrowserAcceleratorKeysEnabled`，并在
     `AcceleratorKeyPressed` 里直接吞掉 F12 / Ctrl+Shift+I/J/C。WebView2 设置在
     `NavigationStarting` 之后修改要等下一次顶层导航才生效，SPA 不会再有导航，所以设完后
     主动 `Reload()` 一次（窗口隐藏、闪屏在前台，用户无感）。
  3. **渲染层兜底**：production 下 `src/platform/nativeMenu.ts` 拦截 `contextmenu`。

  debug 构建（`tauri dev`）不受影响，`open_devtools` 仅在 debug 编译。改动这部分后必须
  实机手测 F12、Ctrl+Shift+I、空白处右键三处都应无反应（自动化注入按键不可靠）。
- `[profile.release]` 开启 `lto`、`codegen-units=1`、`strip`、`panic=abort`。**线上崩溃栈不可读**，
  排查问题需要同版本未 strip 的构建。
- **验证打包产物必须用 `npm run build`（tauri build）**：直接 `cargo build --release` 不会带
  Tauri 的 `custom-protocol`，产物会把前端指向 `devUrl`（localhost:5173），表现为窗口白屏/拒绝连接。
- 以上措施只提高篡改/逆向成本，不能作为安全边界；授权校验仍应尽量放服务端。

### 内置 mysql 客户端分平台

`scripts/prepare-sidecar.mjs` 会把 `resources/mysql-bin/` 复制进打包资源：

| 平台      | 来源目录                         | 当前状态                                            |
| ------- | ---------------------------- | ----------------------------------------------- |
| Windows | `resources/mysql-bin/`       | 已存在,内含 `mysqldump.exe` / `mysql.exe` + 一组依赖 DLL |
| macOS   | `resources/mysql-bin-mac/`   | **不存在**,走 brew 安装路线                              |
| Linux   | `resources/mysql-bin-linux/` | **不存在**,走系统包管理器路线                              |

Mac/Linux 不自带二进制的原因：Mac 需要区分 arm64/x64 两份、`dylib` 依赖要 `install_name_tool` 改 rpath、未签名二进制会被 Gatekeeper 拦截；Linux 发行版差异大；两边的官方 mysql-client 都签名好，brew/apt 一行命令就装好。**若未来要打包自带二进制**，把目录放进 `resources/` 并在 `prepare-sidecar.mjs` 与 `tauri.conf.json` 的 `resources` 中登记。

### 平台特定代码分支

- `src-tauri/src/backend.rs` — 打包后用 sidecar + 资源目录，dev 用系统 `node` + 项目路径（`cfg!(debug_assertions)`）
- `src-tauri/src/crypto.rs` — 加密实现仅在 `cfg(windows)` 下可用；其他平台 `crypto:isAvailable` 返回 false（与旧版无 keyring 时降级明文一致）
- `src-tauri/src/ui.rs` — 通知/任务栏提醒走插件；`request_user_attention` 在 macOS 为 dock 弹跳
- `backend/mysqlBinUtils.ts` — 二进制扩展名、PATH 查找命令、fallback 路径全部按 `process.platform` 分支
- `scripts/prepare-sidecar.mjs` — 按 `process.platform/arch` 推导目标三元组；**不支持跨平台打包**

### 已知未做项

- **macOS / Linux 打包**：侧车需要对应平台的 Node 运行时；`prepare-sidecar.mjs` 目前只在构建机上复制本平台 Node，需在对应系统上构建。macOS 还需代码签名/公证（`signingIdentity` 等未配置）。
- **macOS / Linux 加密兼容**：旧 Electron 密文在 Mac 上走 Keychain、Linux 走 Secret Service，Rust 侧尚未实现，升级后这些平台的用户需要重填数据库密码。
- **旧 Electron 客户端无法自动升级到 Tauri 版**：更新协议与产物格式不同，需要用户手动下载安装一次。
- **图标分辨率**：`public/logo.png` 当前 256×256，`npx tauri icon` 会生成各尺寸但大图可能略糊。建议后续换成 512×512 或 1024×1024 后重新生成 `src-tauri/icons/`。
- **登录 token 不迁移**：渲染层 `localStorage` 在 Electron（`file://`）与 Tauri（`http://tauri.localhost`）不同源，升级后需重新登录一次。

