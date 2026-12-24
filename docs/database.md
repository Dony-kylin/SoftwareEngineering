# 智慧社区数据库设计与变更记录

**当前数据库版本为 1，最后核对日期为 2026-12-24。** 本文记录已实现的结构。讨论中的设计放在「待定设计」，完成迁移和验证后再写入数据字典与变更记录。

## 版本记录

按版本从新到旧排列。这里记录表结构、约束及数据迁移的变化，居民日常登记和审核无需逐条记录。

| 版本 | 日期 | 变更内容与原因 | 对已有数据的影响 | 迁移脚本 |
| --- | --- | --- | --- | --- |
| 0 → 1 | 2026-12-24 | 创建住宅、医生、居民三张表，支持居民关联住宅及审核入档 | 空库首次写入 25 条虚构记录，版本 1 重启时保留已有数据 | [001-initial.sql](../server/migrations/001-initial.sql) |

## 存储与初始化

项目使用 SQLite，默认文件为 `data/community.sqlite`，可用 `DB_PATH` 修改。每名成员维护自己的本地数据。Git 共享迁移脚本和本文档。

[数据库初始化代码](../server/database.ts) 开启外键检查，在事务中读取 `PRAGMA user_version`。版本为 0 时执行初始脚本并将版本设为 1，版本为 1 时跳过初始化，其他版本会报错。**目前仅添加新的 SQL 文件不会触发升级**，还需要在初始化代码中接入相应的升级步骤。

## 表关系

```mermaid
erDiagram
    houses ||--o{ residents : "容纳"
    houses {
        INTEGER id PK
        TEXT address UK
    }
    residents {
        INTEGER id PK
        TEXT name
        INTEGER house_id FK
        TEXT status
        TEXT created_at
    }
    doctors {
        INTEGER id PK
        TEXT name
        TEXT department
    }
```

每位居民必须关联一套已登记的住宅。一套住宅可暂时无人居住，也可关联多位居民。数据库不允许直接删除仍被居民引用的住宅。医生表目前独立，尚未建立接诊或签约关系。

## 数据字典

三张表均使用 SQLite 的 `STRICT` 模式。各表的 `id` 都是整数主键，插入时省略该字段由数据库分配编号。页面中的 `R0001` 等格式仅供展示。

### 住宅表 `houses`

| 字段 | 类型 | 含义 | 约束与默认值 |
| --- | --- | --- | --- |
| `id` | INTEGER | 住宅编号 | 主键 |
| `address` | TEXT | 楼栋、单元和房号组成的完整地址 | 非空且唯一 |

### 居民表 `residents`

| 字段 | 类型 | 含义 | 约束与默认值 |
| --- | --- | --- | --- |
| `id` | INTEGER | 居民编号 | 主键 |
| `name` | TEXT | 居民姓名 | 非空，去除首尾空格后长度为 1 至 32，可重名 |
| `house_id` | INTEGER | 关联住宅编号 | 非空，外键引用 `houses.id` |
| `status` | TEXT | 审核状态 | 非空，仅允许 `pending` 和 `approved`，默认 `pending` |
| `created_at` | TEXT | 登记时间 | 非空，默认当前 UTC 时间，格式为 `YYYY-MM-DDTHH:mm:ss.sssZ` |

[基础数据接口](../server/modules/base.ts) 将新登记的居民设为 `pending`（待审核），审核通过后改为 `approved`（已入档）。数据库约束限定状态取值，接口负责阻止重复审核。

管理端通过 `GET /api/directory` 查询全部登记。四个服务模块通过 `GET /api/residents` 获取已入档居民。接口中的 `houseId` 和 `createdAt` 分别对应 `house_id` 和 `created_at`，`address` 来自住宅表的关联查询。字段类型见[共享类型定义](../shared/community.ts)。

### 医生表 `doctors`

| 字段 | 类型 | 含义 | 约束与默认值 |
| --- | --- | --- | --- |
| `id` | INTEGER | 医生编号 | 主键 |
| `name` | TEXT | 医生姓名 | 非空，可重名 |
| `department` | TEXT | 所属科室 | 非空，目前直接保存科室名称 |

## 初始数据与核对方法

全新数据库包含 12 套住宅、3 位医生、10 位居民。其中 8 位已入档，2 位待审核。后续业务操作会改变这些数量。可在 SQLite 查询工具中执行以下只读检查。

```sql
PRAGMA user_version;
PRAGMA foreign_key_check;
SELECT COUNT(*) AS house_count FROM houses;
SELECT COUNT(*) AS doctor_count FROM doctors;
SELECT status, COUNT(*) AS resident_count FROM residents GROUP BY status;
```

当前预期版本为 1。外键检查应返回零行，表示未发现缺失的关联记录。

## 待定设计

下列项目尚未建表。新增业务表时，建议统一用 `resident_id` 引用 `residents.id`。不要用姓名或页面展示编号关联数据。

| 模块 | 后续需要共同确认的问题 |
| --- | --- |
| 基础数据 | 如何核验居民身份、绑定家庭成员、记录审核人和审核时间？ |
| 社区医疗 | 哪些健康档案字段供家庭医生、颐养和食堂查询？ |
| 颐养床位 | 怎样保证同一床位不能同时分配给两位居民？ |
| 家庭医生 | 签约、随访和解约记录如何关联居民与医生？ |
| 社区食堂 | 如何记录订餐时的禁忌核对结果，并限制可见的健康信息？ |

## 后续更新方法

1. 修改前先同步主分支，核对当前版本和受影响的模块。并行开发时，合并前检查迁移编号是否冲突。
2. 在 [migrations 目录](../server/migrations/) 新增下一版本的 SQL 文件，保留已发布脚本。更新 `server/database.ts` 中的升级逻辑，迁移成功后再写入新版本号。
3. 同步更新本文顶部的版本和日期、数据字典、受影响的关系图与核对查询。将简要记录追加到版本表顶部，涉及数据转换时在下方保留详细说明。
4. 分别验证空库初始化、旧库副本升级和再次启动，核对数据保留情况与外键检查结果。更新[相关测试](../tests/community.test.ts)并运行 `npm run check`。文档、迁移和测试一起提交。

### 变更说明模板

复制以下模板填写。若只修正文档措辞，无需增加数据库版本号。

```markdown
### 版本 <旧版本> → <新版本>（YYYY-MM-DD）

- 负责人及关联提交或 PR：
- 变更原因及受影响模块：
- 表、字段、约束或索引的变化：
- 迁移脚本及旧数据处理方式：
- 对接口和共享类型的影响：
- 验证结果（空库、旧库、重复启动、外键检查）：
- 迁移失败时的恢复办法：
```
