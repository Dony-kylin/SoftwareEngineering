# 开发环境与扩展安装

## 1. 准备工具

| 工具 | 是否需要 | 使用方式 |
| --- | --- | --- |
| [Node.js](https://nodejs.org/en/download) | 必需 | 选 24.x，建议与验证环境 24.15.0 一致，保留 npm 和 PATH 选项 |
| [Git](https://git-scm.com/downloads) | 小组协作需要 | 用于拉取仓库、分支开发与合并 |
| [VS Code](https://code.visualstudio.com/) | 可选 | 直接打开包含 package.json 的项目根目录 |

Windows 安装后重新打开终端，分别检查版本。

```powershell
node --version
npm.cmd --version
git --version
```

已验证 Node.js 24.15.0、npm 11.12.1。SQLite 随 Node.js 提供。Vite、Vue、Fastify、TypeScript 和 Prettier 由项目统一安装，无需全局安装或另起数据库服务。

## 2. 可选的 VS Code 扩展

项目运行不依赖编辑器扩展。打开扩展面板，搜索 `@recommended` 可查看工作区推荐。也可在能识别 `code` 的终端执行下列命令。

| 名称 | 扩展 ID | 用途 |
| --- | --- | --- |
| Vue - Official | `Vue.volar` | Vue 单文件组件补全、模板类型检查 |
| Prettier - Code formatter | `esbenp.prettier-vscode` | 使用项目内的 Prettier 配置格式化 |
| EditorConfig for VS Code | `EditorConfig.EditorConfig` | 统一缩进、编码与换行 |

```powershell
code --install-extension Vue.volar
code --install-extension esbenp.prettier-vscode
code --install-extension EditorConfig.EditorConfig
```

如果 Vue 提示重复，检查工作区是否同时启用了 Vetur。可仅在当前工作区禁用它。若编辑器报告的类型错误与命令行不一致，打开一个 TypeScript 文件，执行 “TypeScript: Select TypeScript Version”，选择工作区版本。

## 3. 首次运行

在仓库根目录执行以下命令。Windows 示例使用 npm.cmd，避免 PowerShell 的脚本执行策略影响 npm.ps1。

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd run dev
```

另开终端，测试经由前端代理访问后端的结果。返回的 `ok` 应为 `True`。

```powershell
Invoke-RestMethod http://127.0.0.1:5173/api/health
```

前端地址为 http://127.0.0.1:5173/，后端健康检查为 http://127.0.0.1:3000/api/health 。首次启动生成 12 套住宅、3 位医生和 10 条居民登记，其中有 2 条待审核。医疗分支另含 3 种示例药品和 2 种示例疫苗，颐养床位分支另含 12 张示例床位。每名组员使用独立的本地数据库。

### 首次创建管理员

首次打开页面自行设置本地系统管理员，密码 10 至 128 位，无默认密码。从 V4 及更早版本升级也要进行一次初始化，原有居民不会自动变为登录用户。进入「系统管理 → 账号与权限」创建工作人员账号，或审核居民注册申请。详见[账号与权限指南](access.md)。本次升级无需新扩展或外部服务。

## 4. 个性化配置与排障

默认无需创建配置文件。若端口冲突或想切换数据库，先停服，首次执行下列命令，再编辑根目录的 `.env` 并重启。

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| WEB_PORT | 5173 | 前端端口，改变后同步调整浏览器地址 |
| API_PORT | 3000 | 后端端口，Vite 从同一文件读取代理目标 |
| DB_PATH | ./data/community.sqlite | 相对于仓库根目录的数据库路径 |
| IDENTITY_KEY_PATH | `~/.smart-community/identity.key` | 身份证密钥文件。可选，建议指定仓库外的绝对路径 |

首次启动文件数据库时，后端自动创建密钥，无需安装扩展。Windows 默认位置为 `%USERPROFILE%\.smart-community\identity.key`。每名组员使用自己的库和密钥，只用虚构号码演示。备份数据库时另行保管对应的密钥，切勿提交 Git、放入前端目录或在群内分享。已有完整身份证号时，密钥丢失或不匹配会导致启动失败，需恢复对应密钥再重启。

- **端口被占用**　将对应变量改为可用端口，例如 5174 或 3001。修改后重启两个服务。
- **数据库版本不兼容**　颐养床位分支会自动升级到版本 7。切换分支前先停服并备份，给旧分支使用独立的 DB_PATH。不要直接调低 user_version。升级后打开居民档案，在详情中可补录资料、查看同户成员。
- **无法连接服务**　先检查后端的健康接口，再检查前端的同一路径。后端就绪后点击页面右上角的刷新图标。
- **缺少 node:sqlite 或无法运行 .ts 文件**　检查 `node --version` 和 `Get-Command node`，确保终端正在使用 Node.js 24。
- **想恢复演示数据**　停服后将 DB_PATH 改为未使用的路径，例如 `./data/second-demo.sqlite`。重新启动即可生成一份新库，原数据仍可切回。
- **依赖变更**　添加项目依赖用 `npm.cmd install 包名`，同时提交 package.json 和 package-lock.json。其他成员拉取后执行 `npm.cmd ci`。
