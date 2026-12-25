# 邻里 · 智慧社区

四人软件工程课程项目。Vue 3 与 Fastify 共用 TypeScript 类型，SQLite 由 Node.js 24 内置模块提供。开发时只需运行一个命令启动前后端。

## 快速开始

在项目根目录打开 PowerShell。首次获取代码或依赖锁文件更新后执行第一行，日常启动只需第二行。

```powershell
npm.cmd ci
npm.cmd run dev
```

打开 [居民档案](http://127.0.0.1:5173/)，用“登记居民”选择已有住宅并填写虚构姓名。在“待审核”中找到这条记录，点击“审核”并确认，刷新后应能从“已入档”中查到。按 Ctrl+C 停止服务。macOS 和 Linux 请将 `npm.cmd` 换为 `npm`。

- [安装环境、VS Code 扩展与常见问题](docs/setup.md)
- [课程案例、分工建议与接口约定](docs/team.md)
- [数据库设计、数据字典与变更记录](docs/database.md)
- [社区医疗子系统结构图、演示步骤与更新记录](docs/medical.md)

## 当前范围

| 模块 | 当前能力 |
| --- | --- |
| 基础数据维护 | 按网格与门牌查询住宅，查看医生机构与职称，登记、审核和补录居民资料，关联同住户主 |
| 社区医疗 | 挂号与取消、接诊、病历归档、处方复核、复诊提醒、健康档案、疫苗预约与接种、药房库存 |
| 颐养床位、家庭医生、社区食堂 | 各有独立页面入口和业务流程说明，后续开发业务表单、接口和数据表 |

页面中的“社区管理员”是演示身份。当前没有登录、权限控制、实名核验和身份去重。请仅使用虚构数据，保持本机访问。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 同时开发前后端 |
| `npm run dev:web` / `npm run dev:api` | 单独运行前端或后端 |
| `npm test` | 使用独立的内存库和临时文件测试后端 |
| `npm run typecheck` | 检查 Vue 和 TypeScript 类型 |
| `npm run build` | 类型检查并构建前端到 dist/ |
| `npm run check` | 依次运行测试、类型检查和前端构建 |
| `npm run format` | 使用 Prettier 格式化源码 |

## 工程目录

```text
web/                 Vue 前端和开发入口
  modules/           基础档案和四个社区服务模块
server/              Fastify 服务与数据库连接
  modules/           API 路由
  migrations/        数据库结构与演示数据
shared/              前后端共享类型
tests/               接口和数据持久化测试
docs/                组员安装与协作指南
```

本地数据库默认在 `data/community.sqlite`。医疗分支启动时会自动升级至版本 4。居民登记和补录支持虚构身份证号，详情仅显示末四位。请按[环境说明](docs/setup.md)单独备份身份证密钥。切换旧分支前先停服备份，可在 `.env` 中用 `DB_PATH=./data/medical.sqlite` 设置独立演示库。数据库、依赖目录、个人环境变量和构建产物已排除在 Git 之外。
