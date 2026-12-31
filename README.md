# SooBoo MySQL Client

> ## 开源产品与仓库导航
>
> | 产品 | 预览地址 | 前端 / 客户端 | 后端 |
> | --- | --- | --- | --- |
> | **SooBoo GeoApi** — IP 归属地与全球行政区划开放 API | [geo.sooboo.top](https://geo.sooboo.top) | [geo-portal](https://github.com/LuckLin520/zzl-cloud/tree/main/geo-portal)（Next.js 门户前端） | [zzl-cloud](https://github.com/LuckLin520/zzl-cloud)（`service-geo` + `service-gateway`） |
> | **SooBoo MySQL Client** — MySQL 桌面客户端 | [mysql.sooboo.top](https://mysql.sooboo.top) | [sooboo_mysql](https://github.com/LuckLin520/sooboo_mysql)（本仓库，Tauri + React 客户端源码） | [zzl-cloud](https://github.com/LuckLin520/zzl-cloud)（`service-sooboo` + `service-gateway`） |
> | **SooBoo Fences** — Windows 桌面图标整理工具 | [fences.sooboo.top](https://fences.sooboo.top) | [sooboo_fences](https://github.com/LuckLin520/sooboo_fences)（C# / WPF 客户端源码） | [zzl-cloud](https://github.com/LuckLin520/zzl-cloud)（`service-sooboo` + `service-gateway`） |
>
> **前后端关系**：三个产品共用后端 [zzl-cloud](https://github.com/LuckLin520/zzl-cloud)（Spring Cloud 微服务 + API 网关）。
> 本仓库是 **SooBoo MySQL Client** 的客户端源码；官网页面（[mysql.sooboo.top](https://mysql.sooboo.top)）位于 `docs/` 目录（GitHub Pages），安装包通过本仓库 GitHub Releases 发布。
>
> ### 关于发行包后端与自部署
>
> - **基础功能不依赖服务器，下载安装即可使用**：数据库连接、SQL 编辑与执行、数据浏览与编辑、导入导出、备份恢复、对象管理、模型设计等核心功能均可离线使用，无需注册登录，也不会向服务器上传数据。
> - 当前 GitHub Releases 发布的安装包默认连接维护者的**私有服务器**（`https://api.sooboo.top`），账号登录、云端同步、云端已保存查询与 PRO / VIP 订阅等**高级功能**依赖该后端。
> - 项目现已**全部开源**：后端代码位于 [zzl-cloud](https://github.com/LuckLin520/zzl-cloud)（`service-sooboo` + `service-gateway`）。有条件的可以**自行部署后端**（按 zzl-cloud 的 `.env.example` 与部署脚本部署，再修改客户端 `.env.development` / `.env.production` 中的 `VITE_API_URL` 与 `VITE_SERVER_PUBLIC_KEY` 重新构建）；也可以 **fork 客户端源码**，去除云端同步、账号登录与 VIP / PRO 相关功能，作为纯本地工具使用。

SooBoo MySQL Client — 简洁实用 MySQL 数据库管理工具

***

## 快速开始

1. 点击工具栏 **连接**，填写主机地址、端口（默认 3306）、用户名、密码
2. 点击 **测试连接** 确认可用，点击 **完成** 保存
3. 左侧树展开数据源，即可浏览数据库和表

## SQL 编辑器

| 操作       | 方式             |
| -------- | -------------- |
| 执行全部 SQL | `Ctrl+R`       |
| 执行选中 SQL | `Ctrl+Shift+R` |
| 美化 SQL   | `Ctrl+Shift+F` |
| 保存查询     | `Ctrl+S`       |

**执行结果**：SELECT 自动分页（默认 100 条/页），可直接编辑结果单元格；非查询语句显示影响行数；多条 SQL 依次执行，切换 **结果** / **执行日志** Tab 查看；支持导出 CSV / JSON / Excel / SQL。

## 迁移同步工具

**数据传输**：三步操作 — 选源连接+库 → 选目标连接+库+勾选表 → 执行查看流式日志。

**结构同步**：对比源目标结构差异，确认要执行的 DDL，预览后执行。

**数据同步**：基于主键比对数据差异，按表配置 INSERT/UPDATE/DELETE，选择具体行同步。

## 数据浏览与编辑

**特性**：虚拟滚动（十万行流畅）、列宽拖拽、右键菜单自定义组合筛选过滤。

**行操作**（底部工具栏）：删除行，新增行，**单元格编辑**。

## 表结构设计

**新建表**、**修改表**，自动加载当前结构，diff 生成 ALTER（重命名/删除/新增列、修改属性、主键变更、索引与外键）。

字段表格支持行内编辑、选中行属性面板、箭头键导航；表级设置含表名、注释、引擎、字符集与排序规则；可切换 **SQL 预览** 查看将要执行的 DDL。

## 物理模型设计器

工具栏 **模型** 打开 ER 画布，设计与数据源无关的表结构模型，再一键同步到数据库。

**工具栏**：新建表 · 导入表（从数据源导入表结构与外键）· 添加外键 · 自动排列 ‖ 保存 · 重命名 · 打开（模型列表）‖ 导出 SQL · 导入 SQL · 同步到数据库

**画布操作**：

| 操作   | 方式                  |
| ---- | ------------------- |
| 平移画布 | `空格` + 拖动           |
| 缩放   | `Ctrl` + 滚轮         |
| 多选   | 框选 或 `Ctrl` + 点击     |
| 编辑表  | 双击表                 |
| 调整表宽 | 拖动表右边缘（右键可恢复自适应宽度）  |
| 更多操作 | 右键菜单                |

**右键菜单**：新建表、复制表、编辑表、删除表、添加/编辑/删除外键、自动排列、缩放适应画布、显示注释、显示值约束。

**SQL 互通**：导出 SQL 得到建表与建外键语句；导入 SQL 反向解析为模型。

**同步到数据库**：选择数据源与库，逐表比对差异（新建 / 修改 / 无变化），确认后执行。

模型保存在本地，不随账号同步，通过工具栏 **打开** 管理。

## 命令行终端

点击工具栏 **命令行** 打开 MySQL 终端风格页，暗色主题，Enter 执行、Shift+Enter 换行。

## 导入导出

Header 菜单 **文件** → 导出 / 导入，均支持**后台运行**和实时日志。

**导出（mysqldump）**：库/表级别，选项含数据/视图/触发器/函数/事件，高级选项（关闭外键检查/合并 INSERT/传输压缩/GTID），树形勾选对象。

**导入（mysql）**：手动选目标库或根据文件名自动创建，支持多 SQL 文件同时导入。

**结果导出**：SQL 编辑器结果右上角导出按钮 → CSV / JSON / Excel / SQL，支持**后台运行**（关闭弹窗后任务继续，完成后系统通知）。

## 备份管理

**新建备份、还原备份、提取 SQL、在目录打开** / **删除**

## 对象管理

**用户管理**、**视图管理**、**函数与存储过程管理**、**触发器管理、事件管理**

## 已保存查询

工具栏 **查询** 打开列表展示已保存的查询历史，显示查询名称/保存时间/修改时间

## 操作日志

工具栏 **操作日志**：按全部/DDL/DQL/DML/其他分类筛选，每条显示数据源、状态、影响行数、耗时

## 技术栈

Tauri 2（Rust 壳）+ React 18 + Ant Design + Node 侧车（mysql2 / mysqldump / exceljs）。

```bash
npm run dev       # 开发（tauri dev）
npm run build     # 打包（自动使用 ~/.tauri/sooboo.key 签名）
npm run build:exe # 只编译 exe，不生成安装包
npm run release   # 发布到 GitHub Releases（需 GH_TOKEN）
```

迁移与打包细节见 [docs/tauri-migration.md](docs/tauri-migration.md)。

***

*SooBoo MySQL Client — 让 MySQL 管理更简单。*

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。

> 注：`resources/mysql-bin/` 下的 MySQL 客户端二进制为第三方组件，遵循其自身的开源协议（GPL），不属于本项目 MIT 授权范围。
