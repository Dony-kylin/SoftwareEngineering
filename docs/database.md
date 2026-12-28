# 智慧社区数据库设计与变更记录

**当前数据库版本为 9，最后核对日期为 2026-12-28。** 本文记录已实现的结构。讨论中的设计放在「待定设计」，完成迁移和验证后再写入数据字典与变更记录。

## 版本记录

按版本从新到旧排列。这里记录表结构、约束及数据迁移的变化，居民日常登记和审核无需逐条记录。

| 版本 | 日期 | 变更内容与原因 | 对已有数据的影响 | 迁移脚本 |
| --- | --- | --- | --- | --- |
| 8 → 9 | 2026-12-28 | 食堂新增模拟钱包账户与收支流水 2 张表；订单增加成交金额、支付/退款状态和履约时间戳 | 旧订单按“数量 × 套餐现价”回填金额，默认到店支付且未退款；不改动居民、医疗、颐养和账号数据，钱包与流水初始为空 | [009-canteen-wallet.sql](../server/migrations/009-canteen-wallet.sql) |
| 7 → 8 | 2026-12-28 | 新增社区食堂菜单与订单 2 张表，支持供餐限量、膳食禁忌核对快照、备餐配送、取餐核销与评价 | 不改动既有居民、医疗、颐养和账号数据；新增 4 个虚构套餐，初始订单为空 | [008-canteen.sql](../server/migrations/008-canteen.sql) |
| 6 → 7 | 2026-12-27 | 新增 `careRecord` 权限和 `nurse` 角色，照护员只读在住记录并追加照护记录 | 既有账号、角色和业务数据不变；`admin`、`care` 同步获得 `careRecord` | [007-care-roles.sql](../server/migrations/007-care-roles.sql) |
| 5 → 6 | 2026-12-27 | 颐养中心床位、入住申请和照护记录，共新增 3 张表 | 旧居民、医疗和账号数据不变，新库写入 12 张虚构床位 | [006-care.sql](../server/migrations/006-care.sql) |
| 4 → 5 | 2026-12-25 | 统一登录、账户管理、角色授权和会话，共新增 6 张表 | 旧档案和医疗记录不变，首次启动创建管理员，居民档案不会自动生成账号 | [005-access.sql](../server/migrations/005-access.sql) |
| 3 → 4 | 2026-12-25 | 居民可录入完整身份证号，增加加密存储、查重索引和绑定保护 | 既有证件尾号保留，不推算完整号码。居民主键和医疗外键保持不变 | [004-identity.sql](../server/migrations/004-identity.sql) |
| 2 → 3 | 2026-12-25 | 扩展居民、家庭、住宅、网格与医生档案。居民和医疗共用出生日期 | 保留主键、住址、审核状态、预约和病历，迁移原有生日。仅为匹配初始样例的记录补充虚构资料 | [003-community.sql](../server/migrations/003-community.sql) |
| 1 → 2 | 2026-12-25 | [社区医疗](medical.md) 新增 6 张表，支持档案、门诊、处方、疫苗与库存 | 既有居民、住宅、医生及审核状态不变。新增 3 种虚构药品与 2 种虚构疫苗 | [002-medical.sql](../server/migrations/002-medical.sql) |
| 0 → 1 | 2026-12-24 | 创建住宅、医生、居民三张表，支持居民关联住宅及审核入档 | 空库首次写入 25 条虚构记录，版本 1 重启时保留已有数据 | [001-initial.sql](../server/migrations/001-initial.sql) |

## 存储与初始化

项目使用 SQLite，默认文件为 `data/community.sqlite`，可用 `DB_PATH` 修改。每名成员维护自己的本地数据。Git 共享迁移脚本和本文档。

[数据库初始化代码](../server/database.ts) 开启外键检查，在事务中读取 `PRAGMA user_version` 并按 `migrations` 数组顺序执行剩余脚本。空库依次执行 001 至 009，旧库从下一版本开始执行，例如版本 7 依次执行 008、009，版本 8 只执行 009。版本 9 跳过升级。遇到未知版本拒绝启动。新增脚本还需追加到数组末尾。

脚本失败时，未提交的事务会随连接关闭而回滚。升级前先停服并备份，旧分支使用单独的 DB_PATH。不要手工降低版本号。若多个分支使用同一迁移编号，合并前比对脚本和实际表结构，协调编号和各自的升级路径。

## 设计依据

这里将公开表单中的常见信息项转换成适合单社区课程项目的 SQLite 结构。字段名、家庭关联方式和脱敏策略是项目约定，各地实际系统会有差异。

- 身份证号结构及校验码参照 [GB 11643—1999《公民身份号码》](https://zjw.beijing.gov.cn/Portals/0/zhuanti/fazhan/%E8%BA%AB%E4%BB%BD%E8%AF%81GB11643-1999.pdf#page=3)。项目仅校验格式、日期、性别和校验码，不核实区划沿革、姓名或证件真伪。
- 性别代码、常住类型、出生日期和联系人参照[国家基本公共卫生服务规范（第三版）个人基本信息表](https://dghb.dg.gov.cn/attachment/0/229/229312/4128171.pdf#page=10)。年龄由出生日期计算，避免年龄字段过期。
- 人房关联、家庭关系和住房用途参照[晋江市梅岭街道社区网格化管理基础信息采集方案附件 2](https://www.jinjiang.gov.cn/xxgk/ghjh/qygh/201903/t20190325_1545916.htm)。小区、楼栋、单元、楼层和房间字段参考[基层社区管理服务平台房屋信息需求](https://zfcg.henan.gov.cn/cmsweb81e27e/guancheng/rootfiles/2025/01/27/6dbbf89e931e40fc82c908a9abb23d9f.pdf#page=44)。
- 医生职称、专业方向和机构参照[武汉常青花园社区卫生服务中心医生出诊信息表](https://www.dxh.gov.cn/XWZX/LKGYW/202304/P020230417342766883936.pdf#page=10)。本项目不导入真实医生或居民资料。

## 表关系

```mermaid
erDiagram
    users ||--|| user_roles : "账号角色"
    roles ||--o{ user_roles : "分配"
    roles ||--o{ role_permissions : "包含"
    permissions ||--o{ role_permissions : "授予"
    users ||--o{ sessions : "登录"
    residents |o--o| users : "居民账号"
    doctors |o--o| users : "出诊账号"
    houses ||--o{ residents : "容纳"
    residents |o--o{ residents : "同住户主与家庭成员"
    residents ||--o| med_profiles : "补充医疗资料"
    residents ||--o{ med_bookings : "预约"
    doctors |o--o{ med_bookings : "门诊"
    med_vaccines |o--o{ med_bookings : "接种"
    med_bookings ||--o| med_visits : "完成问诊"
    med_visits ||--o{ med_prescriptions : "开具"
    med_drugs ||--o{ med_prescriptions : "指定药品"
    residents ||--o{ care_applications : "床位申请"
    care_beds |o--o| residents : "当前入住"
    care_beds ||--o{ care_applications : "分配"
    care_applications ||--o{ care_records : "照护"
    residents ||--o{ canteen_orders : "订餐"
    canteen_dishes ||--o{ canteen_orders : "对应套餐"
    residents ||--o| canteen_accounts : "食堂钱包"
    residents ||--o{ canteen_transactions : "收支流水"
    canteen_orders ||--o{ canteen_transactions : "支付退款"
    houses {
        INTEGER id PK
        TEXT address UK
        TEXT community
        TEXT grid
        TEXT estate
    }
    residents {
        INTEGER id PK
        TEXT name
        INTEGER house_id FK
        INTEGER head_id FK
        TEXT relationship
        TEXT birth_date
        TEXT identity_tail
        BLOB identity_ciphertext
        BLOB identity_digest UK
        TEXT status
        TEXT created_at
    }
    doctors {
        INTEGER id PK
        TEXT name
        TEXT department
        TEXT institution
        TEXT title
    }
```

每位居民必须关联一套已登记的住宅。一套住宅可暂时无人居住，也可关联多位居民。数据库不允许直接删除仍被居民引用的住宅。每次预约只能关联医生或疫苗中的一项。医生通过挂号关联病历。

## 数据字典

所有业务表均使用 SQLite 的 `STRICT` 模式，当前共 22 张表。名为 `id` 的列都是整数主键，插入时省略该字段由数据库分配编号。页面中的 `R0001` 等格式仅供展示。

### 住宅表 `houses`

| 字段 | 类型 | 含义 | 约束与默认值 |
| --- | --- | --- | --- |
| `id` | INTEGER | 住宅编号 | 主键 |
| `address` | TEXT | 历史住宅地址，供旧接口和界面展示 | 保留原非空唯一约束，新增小区若门牌相同需在该列加小区前缀 |
| `community` / `grid` | TEXT | 社区名称 / 管理网格 | 允许为空 |
| `estate` | TEXT | 所属小区，区别于管理该小区的社区 | 允许为空 |
| `building` / `unit` / `room` | TEXT | 楼栋、单元和房号，保留前导零或字母 | 字段齐全时与社区、小区联合唯一 |
| `floor` / `area_m2` | INTEGER / REAL | 所在楼层 / 面积（平方米） | 允许为空，面积须大于零 |
| `use_type` | TEXT | 住宅使用情况 | 自住、出租、空置或其他。空置房首位居民审核通过时清空待核实 |

### 居民表 `residents`

| 字段 | 类型 | 含义 | 约束与默认值 |
| --- | --- | --- | --- |
| `id` | INTEGER | 居民编号 | 主键 |
| `name` | TEXT | 居民姓名 | 非空，去除首尾空格后长度为 1 至 32，可重名 |
| `house_id` | INTEGER | 关联住宅编号 | 非空，外键引用 `houses.id` |
| `status` | TEXT | 审核状态 | 非空，仅允许 `pending` 和 `approved`，默认 `pending` |
| `created_at` | TEXT | 登记时间 | 非空，默认当前 UTC 时间，格式为 `YYYY-MM-DDTHH:mm:ss.sssZ` |
| `sex` | TEXT | 性别代码 | 0 未知（默认）、1 男、2 女、9 未说明 |
| `birth_date` / `moved_in` | TEXT | 出生日期 / 入住日期 | 可空，接口接受 1900 年起至今天的有效日期，入住不能早于出生 |
| `registration_type` | TEXT | 常住类型 | 户籍、非户籍或待补录 |
| `identity_type` / `identity_tail` | TEXT | 证件类别 / 末四位 | 居民身份证、护照、其他。尾号用于显示和搜索，可重复 |
| `identity_ciphertext` | BLOB | 完整身份证号密文包 | 可空。12 字节随机向量、16 字节认证标签和 18 字节密文，共 46 字节 |
| `identity_digest` | BLOB | 规范化号码的 HMAC-SHA256 查重值 | 32 字节，与密文同时为空或同时有值。唯一索引 `residents_identity_unique` 只约束非空值 |
| `mobile` / `contact_mobile` | TEXT | 本人 / 紧急联系人手机 | 可空，入库前遮蔽中间四位，无法还原完整号码 |
| `contact_name` | TEXT | 紧急联系人姓名 | 填写联系人手机时必填，可为社区外人员 |
| `head_id` | INTEGER | 同住户主的居民编号 | 自引用外键，户主本人和未绑定者留空 |
| `relationship` | TEXT | 与户主的关系 | 户主、配偶、子女、父母、其他或未绑定 |
| `approved_at` / `updated_at` | TEXT | 审核通过 / 最近资料更新时间 | UTC 时间，未发生或无法确定时留空，不推算旧审核时间 |

例如 R0001 和 R0002 同住 1 号楼 1 单元 302 室。R0001 是户主，R0002 通过 `head_id=1` 绑定为配偶。一套房可有多户，不能仅凭同住推断亲属关系。接口只允许选择同一住宅已入档的户主，数据库触发器阻止自指、跨房绑定以及直接解除仍有关联成员的户主身份。

[基础数据接口](../server/modules/base.ts) 将新登记的居民设为 `pending`（待审核），审核通过后改为 `approved`（已入档）。数据库约束限定状态取值，接口负责阻止重复审核。

管理端通过 `GET /api/directory` 查询全部登记，`PATCH /api/residents/:id` 用于管理员补录，保留原姓名、住宅和审核状态。业务选人接口 `GET /api/residents` 仅返回已入档摘要，省略联系人、证件及手机号。完整名录仅向系统管理员和社区管理员返回，其他账号的返回范围见[账号与权限](access.md)。字段类型见[共享类型定义](../shared/community.ts)。

#### 身份证录入与补录

1. 「居民档案 → 登记居民」或「详情 / 审核 → 补录资料」可提交字符串 `identityNumber`。前后端共用[号码校验](../shared/identity.ts)，接收 18 位号码，末尾小写 x 转大写。出生日期限 1900 年起至今天，补齐空缺的生日和性别，冲突时返回 400。
2. 旧请求可继续只传姓名和住宅，或只登记证件类型与末四位。补录完整号码后，系统改用号码中的末四位。待审核和已入档的完整号码一起查重，重复返回 409。没有完整号码的档案无法参与查重。
3. [服务端](../server/identity.ts)使用 [Node.js Crypto](https://nodejs.org/api/crypto.html) 的 AES-256-GCM 加密，另用独立密钥计算查重值。两个密钥分别占同一文件的前后 32 字节，按[环境说明](setup.md)单独备份。管理端返回 `hasIdentityNumber`、证件类型与末四位，接口不返回完整号码、密文或查重值。
4. 绑定后，居民和医疗接口均限制修改出生日期。触发器 `residents_identity_guard` 同时保护证件类型、尾号、密文、查重值和性别。其他资料仍可修改。当前没有换绑或纠错入口，保存前请核对虚构号码。

### 医生表 `doctors`

| 字段 | 类型 | 含义 | 约束与默认值 |
| --- | --- | --- | --- |
| `id` | INTEGER | 医生编号 | 主键 |
| `name` | TEXT | 医生姓名 | 非空，可重名 |
| `department` | TEXT | 所属科室 | 非空，目前直接保存科室名称 |
| `institution` | TEXT | 执业机构 | 可空 |
| `title` | TEXT | 医师职称 | 可空 |
| `specialty` | TEXT | 专业方向 | 可空 |

### 账号与权限表（版本 5）

| 表 | 字段、类型与规则 |
| --- | --- |
| `users` | `id` INTEGER 主键。文本列 `username` 忽略大小写唯一，`display_name` 为显示姓名，`password_hash` 保存盐和 scrypt 结果，`status` 为 pending、active 或 disabled，`created_at` 默认当前 UTC 时间。可空整数外键 `resident_id` 和 `doctor_id` 分别引用居民和医生主键，两列分别唯一且不能同时非空 |
| `roles` | `code` TEXT 主键，`name` TEXT 唯一，预置 9 种角色 |
| `permissions` | `code` TEXT 主键，`name` TEXT 唯一，预置 10 项权限 |
| `user_roles` | `user_id` INTEGER 主键，引用账号并随账号删除。`role_code` TEXT 引用角色。一个账号只分配一个角色 |
| `role_permissions` | `role_code` 和 `permission_code` 均为 TEXT，分别引用角色和权限，组成联合主键 |
| `sessions` | `token_hash` TEXT 主键，保存随机会话令牌的 SHA-256 摘要。`user_id` INTEGER 引用账号，建索引并随账号删除。`expires_at` INTEGER 为到期时间，单位为 Unix 秒 |

[账号服务](../server/access.ts) 在事务内创建账号与角色关系。居民自助申请默认为待审核，启用须绑定已入档居民。社区医生须绑定医生名录。停用保留档案绑定，调整账号时撤销原有会话。首次初始化只在账号表为空时允许，不预置密码。旧档案继续通过原主键关联，不能将账号编号用作居民编号。版本 7 增加 `careRecord` 权限和 `nurse` 角色：`nurse` 只能访问在住居民照护接口，`care` 与 `admin` 同时保留床位管理和照护记录能力。

### 医疗表（版本 5）

下表中 `I` 代表 INTEGER，`T` 代表 TEXT。除标注可空的字段外，其余字段均非空。日期按北京时间的 YYYY-MM-DD 记录，时间戳为 SQLite 的 UTC 时间。

| 表 | 主键、外键 | 其他字段、默认值与约束 |
| --- | --- | --- |
| `med_profiles` 健康档案 | `resident_id` I，主键并引用居民 | 既往史 `history`、过敏史 `allergies`、慢病标签 `chronic` 均为 T，默认空串。接种禁忌 `screening` T 默认 unknown，另可取 clear、blocked。`updated_at` T 默认当前时间，更新档案时刷新 |
| `med_vaccines` 疫苗目录 | `id` I 主键 | `name` T 名称唯一。`min_age`、`max_age` I 为最小和最大模拟周岁，满足 0 ≤ 最小值 ≤ 最大值。可用库存 `stock` I ≥ 0 |
| `med_drugs` 药品目录 | `id` I 主键 | `name` T 药名、`spec` T 规格，二者联合唯一。可用库存 `stock` I ≥ 0 |
| `med_bookings` 挂号及接种预约 | `id` I 主键，`resident_id` I 引用居民。`doctor_id` I 引用医生与 `vaccine_id` I 引用疫苗，两列恰有一列可取非空值 | `day` T 预约日，`period` T 现场、上午或下午。`status` T 默认 booked，另可取 cancelled、done。`created_at` T 默认当前时间。`finished_at` T 处理时间仅在 booked 时为空 |
| `med_visits` 门诊病历 | `booking_id` I，主键并引用挂号 | `complaint` T 主诉、`present_illness` T 现病史、`diagnosis` T 诊断、`plan` T 处理意见。复诊日 `revisit_date` T 和复核药师 `pharmacist` T 可空 |
| `med_prescriptions` 处方明细 | `booking_id` I 引用病历，`drug_id` I 引用药品，二者组成联合主键 | `quantity` I 数量 > 0，`instructions` T 用法用量。无处方的病历没有明细行 |

**约束和事务**

- `med_one_per_period` 约束同一居民在同一天同一时段最多有一条未取消记录，门诊与接种共用此约束。`med_one_pending_vaccine` 限制同一种疫苗只能有一条待接种记录。`med_queue` 按日期、时段、医生和疫苗索引号源。
- 号源上限由[共享规则](../shared/medical.ts)设置。[医疗接口](../server/modules/medical.ts)在写事务内检查号源、扣减或退还疫苗。接种完成时沿用预约记录，避免重复扣减。已过期未处理的接种预约需手动取消才能释放库存。
- 问诊归档同时保存病历、处方明细、扣减药品并完成挂号。任一操作失败整笔回滚。医生从预约关联，药名和规格从目录关联。当前目录只支持登记与补货。
- 健康档案在页面上按居民编号汇总个人资料、病历和接种记录。未补录资料的居民也能挂号，不自动生成虚构病史。
- 003 先将医疗表中的出生日期迁至 `residents.birth_date`，再删除旧列。医疗接口仍返回 birthDate，保存时在一个事务中写入居民生日和医疗资料。直接读表的代码须改用居民表。

### 颐养床位表（版本 6）

下表中 `I` 代表 INTEGER，`T` 代表 TEXT，`R` 代表 REAL。床位、申请和照护记录都通过居民编号引用基础档案，不重复保存姓名、手机号和住址。

| 表 | 主键、外键 | 其他字段、默认值与约束 |
| --- | --- | --- |
| `care_beds` 床位 | `id` I 主键 | `center` T 颐养中心名称，`floor` I 楼层，`room` T 房间号，`bed_no` T 床号，四者联合唯一。`bed_type` T 为自理、半自理、失能或特护；`room_type` T 为单人间、双人间或多人间；`care_level` T 为一级、二级或三级；`fee_month` R 为月收费，须大于零。`status` T 默认 free，可取 free、occupied、reserved、maintenance。`resident_id` I 可空并引用居民，`admitted_on` T 为当前床位入住日期，转床时更新为转入日期；`updated_at` T 默认当前时间。占用状态必须同时有居民和入住日期，其他状态不能残留这两项 |
| `care_applications` 入住申请 | `id` I 主键，`resident_id` I 引用居民，`bed_id` I 可空并引用床位 | `care_level` T 一级、二级或三级，`care_need` T 照护需求，`expected_on` T 期望入住日期。`status` T 默认 pending，可取 pending、approved、admitted、discharged、rejected。评估字段 `assessment`、`assessed_by`、`assessed_at`，入住字段 `admitted_on`、`payment`（月付、季付或年付），退住字段 `discharged_on`。`created_at`、`updated_at` T 默认当前时间。状态与字段由 CHECK 约束保持一致，退住后保留最后一张床位 |
| `care_records` 照护记录 | `id` I 主键，`application_id` I 引用申请 | `content` T 记录内容，去除首尾空格后 1 至 500 字；`recorded_by` T 为当前账号显示姓名；`recorded_at` T 默认当前时间 |

**约束和事务**

- `care_one_active_application` 是部分唯一索引，限制同一居民只能有一张 pending、approved 或 admitted 的申请。退住或未通过后可以重新申请。
- `care_one_bed_application` 是部分唯一索引，限制同一张床位只能被一张 approved 或 admitted 的申请引用。接口再在事务内检查床位状态并用条件更新占用床位，数据库索引作为最终兜底。
- `care_application_guard` 触发器阻止修改申请单的居民编号。`care_records_after_admission` 触发器阻止在待评估或未通过阶段写入照护记录。
- 评估通过时可预留一张等级匹配的空闲床位；退回评估释放预留床位。办理入住在同一事务中占用床位并写入入住日期和缴费方式。转床先释放原床位再占用新床位，任一步失败整笔回滚。退住释放床位并把申请归档。
- 数据库触发器允许已入住或已退住申请写入照护记录；日常照护接口只接受已入住申请，退住说明由退住操作追加到同一张表。办理入住和转床都会自动写入记录，退住总会追加一条记录（说明为空时记录退住日期），记录人取当前登录账号。
- 颐养中心只读取居民档案的姓名和出生日期，以及健康档案的既往史、过敏史和慢病标签；不读取联系方式、证件、住址和接种禁忌。
- 页面中的床位编号 `B-001` 由主键补零展示，申请编号 `BED-2026-0001` 由提交年份和主键生成，都不单独存表。

### 社区食堂表（版本 8 起，钱包与履约字段为版本 9）

| 表 | 主键、外键 | 其他字段、默认值与约束 |
| --- | --- | --- |
| `canteen_dishes` 套餐目录 | `id` I 主键，`code` T 套餐编号唯一 | `name` T 名称，`periods` T 适用餐次（breakfast/lunch/dinner 逗号分隔），`price_cents` I 非负价格（分），`contents` T 套餐内容，`diet_tags` T 适合膳食（regular/low_salt/low_sugar/soft/liquid），`allergen_keywords` T 过敏原关键词，`chronic_warnings` T 慢病提示词，`daily_limit` I 每日上限 > 0，`active` I 上架标记 0/1，`created_at` T 默认当前时间 |
| `canteen_orders` 订餐订单 | `id` I 主键，`order_no` T 单号唯一（`MEAL-YYYYMMDD-XXXX`）。`resident_id` I 引用居民，`dish_id` I 引用套餐，`created_by` I 可空引用操作账号 | `quantity` I 为 1 至 20，`meal_date` T 供餐日期，`period`、`dine_type`、`diet_requirement` 均为带 CHECK 的枚举文本；`address`、`expected_time` 为配送地址与期望时间；`conflict_warnings` T 保存命中提示 JSON 数组，`check_result` T 为 passed/confirmed，`confirmed` I 为二次确认标记；`status` T 为 pending/preparing/ready/delivering/completed/cancelled；`pickup_code` T 取餐码，`delivery_person` T 配送员；`score` I 为 1 至 5 或空，`review` T 评价，`reviewed_at`、`verified_at`、`cancelled_at` 为可空时间戳；`amount_cents` I 为下单时成交金额快照（分），`pay_method` T 为 offline/balance，`paid`、`refunded` I 为支付与退款标记；`prepared_at`、`ready_at`、`delivered_at` 为备餐、出餐、配送时间戳，`created_at` T 默认当前时间 |
| `canteen_accounts` 食堂钱包（版本 9） | `resident_id` I 主键并引用居民 | `balance_cents` I 非负余额（分），`created_at`、`updated_at` T 默认当前时间。居民首次充值或支付时自动开户 |
| `canteen_transactions` 食堂收支流水（版本 9） | `id` I 主键，`resident_id` I 引用居民，`order_id` I 可空引用订单 | `type` T 为 recharge/payment/refund，`amount_cents` I 为正数金额（分），`balance_after_cents` I 为入账后余额，`note` T 摘要，`created_at` T 默认当前时间；索引 `(resident_id, id DESC)` |

**约束和业务规则**

- 索引 `canteen_orders_resident(resident_id, id DESC)` 支持“我的订单”，`canteen_orders_day(meal_date, status)` 支持按供餐日统计与备餐列表。
- 下单时服务端只读 `med_profiles.allergies` 与 `med_profiles.chronic`，用[食堂共享规则](../shared/canteen.ts)匹配套餐关键词；命中冲突且未确认时返回 409 与 `CONFLICT_NEED_CONFIRM`，确认后把提示快照和 `confirmed=1` 写入订单。食堂端不返回完整病史。
- 每日上限按“套餐 + 供餐日 + 餐次”汇总未取消订单数量，在写事务内校验。堂食/自取按 pending→preparing→ready→completed 流转，完成时校验取餐码；配送单增加 delivering 状态并以签收完成。仅 pending 订单可由居民取消，完成后每单可评价一次。
- 支付为课程模拟余额，不接真实渠道：居民可自助充值（单笔不超过 50000 元）；下单可选 `balance` 余额支付或默认 `offline` 到店支付。余额不足在下单前返回 402 与 `INSUFFICIENT_BALANCE`，扣款在写事务内以带余额条件的 UPDATE 完成；余额支付且未退款的 pending 订单取消时，按 `amount_cents` 原路退回并写 refund 流水，`refunded=1` 防止重复退款。
- 每次状态流转写入对应时间戳（`prepared_at`/`ready_at`/`delivered_at`/`verified_at`），居民端与食堂端据此展示履约时间线。管理端可按日期、就餐方式、状态和老人/单号筛选，按“供餐日 + 餐次 + 套餐”汇总有效份数，并将当前筛选结果导出为带 UTF-8 BOM 的 CSV。
- 食堂管理员可代老人线下登记：`POST /api/canteen/orders` 带 `residentId`，`created_by` 记录操作账号，同样执行禁忌二次确认、限量和地址校验；居民请求中传入的 `residentId` 会被忽略，只能给本人下单。`ELD-建档年份-5 位主键` 是页面展示用档案编号，由 `residents.created_at` 年份与 id 拼接，不单独建列。
- 履约准时率按当日订单实时计算：期望时间 `expected_time` 按北京时间解析，实际签收/核销时间 `verified_at` 为 UTC 时间戳；仅统计填写了期望时间且已完成的订单，实际完成不晚于期望时间记为准时，`onTimeRate = 准时数 / 纳入统计数`（无样本为 `null`，前端显示“—”）。超时完成、或超过期望时间仍未完成的非取消订单计入 `exceptionCount` 异常单。

## 初始数据与核对方法

全新数据库包含 12 套住宅、3 位医生、10 位居民。其中 8 位已入档，2 位待审核。另有 3 种示例药品、2 种示例疫苗、12 张颐养床位（其中 1 张维修）、4 个食堂示例套餐，初始预约、病历、床位申请、照护记录、食堂订单、钱包账户与收支流水均为空。后续业务操作会改变这些数量。可在 SQLite 查询工具中执行以下只读检查。

```sql
PRAGMA user_version;
PRAGMA foreign_key_check;
SELECT COUNT(*) AS account_count FROM users;
SELECT COUNT(*) AS role_count FROM roles;
SELECT COUNT(*) AS permission_count FROM permissions;
SELECT COUNT(*) AS house_count FROM houses;
SELECT COUNT(*) AS doctor_count FROM doctors;
SELECT status, COUNT(*) AS resident_count FROM residents GROUP BY status;
SELECT COUNT(identity_digest) AS bound_identities FROM residents;
SELECT COUNT(*) AS drugs FROM med_drugs;
SELECT COUNT(*) AS vaccines FROM med_vaccines;
SELECT COUNT(*) AS bookings FROM med_bookings;
SELECT COUNT(*) AS visits FROM med_visits;
SELECT COUNT(*) AS beds FROM care_beds;
SELECT COUNT(*) AS care_applications FROM care_applications;
SELECT COUNT(*) AS care_records FROM care_records;
SELECT COUNT(*) AS dishes FROM canteen_dishes;
SELECT COUNT(*) AS canteen_orders FROM canteen_orders;
SELECT COUNT(*) AS canteen_accounts FROM canteen_accounts;
SELECT COUNT(*) AS canteen_transactions FROM canteen_transactions;
```

当前预期版本为 9。首次创建管理员前账户数为 0，角色数为 9，权限数为 10，新库的 `bound_identities` 为 0，`beds` 为 12，床位申请和照护记录为 0，食堂套餐数为 4、订单、钱包账户与流水均为 0。[权限测试](../tests/access.test.ts)验证注册审核、会话撤销、角色与数据范围。[身份证测试](../tests/identity.test.ts)覆盖版本 3 升级、补录、加密查重和密钥检查。外键检查应返回零行。[基础库升级测试](../tests/community-v3.test.ts)验证版本 2 迁移、家庭关联、资料遮蔽与医疗联动。[医疗测试](../tests/medical.test.ts)验证版本 1 起步的升级过程、重启库存与业务约束。[颐养床位测试](../tests/care.test.ts)验证版本 5 升级、申请评估、床位重复分配、转床退住和权限范围。[食堂测试](../tests/canteen.test.ts)验证禁忌二次确认、每日限量、取消规则、取餐核销、配送签收、评价、充值余额支付与取消退款、履约时间戳、管理员代登记与居民身份限定。

## 待定设计

下列问题待各模块协调。新增业务表时，建议统一用 `resident_id` 引用 `residents.id`。不要用姓名或页面展示编号关联数据。

| 模块 | 后续需要共同确认的问题 |
| --- | --- |
| 基础数据 | 如何核验居民身份、处理异址家庭、记录审核人及保留历次变更？ |
| 社区医疗 | 哪些健康档案字段供家庭医生和食堂查询？ |
| 颐养床位 | 护理等级与 ADL 评分的量化对应、外部养老服务器同步如何设计？ |
| 家庭医生 | 签约、随访和解约记录如何关联居民与医生？ |
| 社区食堂 | 版本 9 已实现禁忌确认、模拟充值与余额支付/退款、履约时间线、备餐汇总、筛选与 CSV 导出；配送照片、线下代订签字、真实支付渠道与复杂图表待后续迭代。 |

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
