# 统一登录与权限管理

2026-12-25 · V5 · medical 分支。适用于本机课程演示，只使用虚构资料。每位组员在自己的数据库里初始化账号。仓库不提供通用账号和密码。

## 第一次使用

1. 在项目根目录执行 `npm.cmd run dev`，打开[本地页面](http://127.0.0.1:5173/)。首次进入空账号库时，由本机使用者创建系统管理员并自动登录。账号为 3 至 32 位英文字母、数字、点、短横线或下划线，不区分大小写。密码为 10 至 128 位。
2. 进入「系统管理 → 账号与权限」。在「角色权限」查看预置权限，在「新建账号」选择角色。社区医生须绑定未占用的医生编号，居民须绑定已入档且未占用的居民编号。其他角色不绑定档案。
3. 居民也可在登录页点「居民注册」。系统管理员在「待审核」核实身份，点「审核申请」选择对应居民并审核通过。不予通过可选停用。没有居民档案时先在「居民档案」登记并审核。账号审核和居民入档是两个步骤。
4. 「管理」可调整角色、绑定对象、姓名、启停状态和密码。停用后保留档案绑定。保存使该账号原会话全部失效。系统管理员不能在此修改自己的角色、状态和绑定。
5. 右上角钥匙按钮修改本人密码并退出其他会话，箭头按钮退出当前会话。首个管理员请妥善保管密码，可创建第二个系统管理员用于互相重置。没有短信找回或内置后门。

## 角色与数据范围

每个账号分配一个角色。角色和权限的组合通过 [005 迁移](../server/migrations/005-access.sql)维护，页面可查阅并为账号分配角色。

| 角色 | 允许的操作与数据范围 |
| --- | --- |
| 系统管理员 admin | 账号管理、基础档案、全部医疗操作及其余模块入口 |
| 社区管理员 community | 居民登记、审核、补录，住宅和医生名录。无医疗工作台或账号管理权限 |
| 社区居民 resident | 预约或取消本人挂号和接种，仅查看本人健康档案、病历及处方；通过独立只读接口查看本人床位进度。禁忌核验由医生填写 |
| 社区医生 doctor | 查看、维护已入档居民健康档案，处理绑定医生名下的门诊和处方。所有社区医生共用接种队列 |
| 药房管理员 pharmacy | 登记药品、补货、复核处方。仅看待复核处方相关居民和药品，无主诉、诊断及健康档案 |
| 颐养中心管理员 care | 床位登记与维修、床位申请、评估与预留、办理入住、照护记录、转床与退住 |
| 颐养照护员 nurse | 只查看在住居民和照护记录，追加日常照护记录；不能评估、办理入住、转床或退住 |
| 家庭医生 family | 家庭医生规划页 |
| 食堂管理员 canteen | 社区食堂规划页 |

家庭医生和社区食堂两个规划页还没有业务接口或实际居民数据。账号绑定只代表演示系统内的人工审核，未接入实名认证。处方复核人采用已登录账号的显示姓名，尚无电子签章。颐养床位工作台使用 `access('care')`；照护员 `nurse` 只拥有 `careRecord`，通过 `/api/care/nurse` 查看在住居民并追加照护记录，不能办理评估、入住、转床或退住。居民进度走独立的 `/api/care/mine`，使用 `signedIn` 并按 `viewer.residentId` 过滤，居民账号没有 `care` 权限。床位申请仍由颐养中心管理员在窗口核实后录入。

## 小组接入

后端 [access.ts](../server/access.ts) 在每次请求时查询会话、账号状态和角色权限。新增业务路由必须声明访问策略。未声明的路由默认拒绝。业务数据归属仍由路由按 `req.viewer` 核对，不可依赖页面传来的角色或编号。

```ts
// 示例仅说明如何保护家庭医生接口。实际签约查询还需限制合同归属。
app.get('/api/family', access('family'), (req) => {
  return { operator: req.viewer!.id }
})
```

在 [Workspace.vue](../web/Workspace.vue) 挂载页面，根据 [共享账号类型](../shared/access.ts) 过滤导航和按钮。使用 [web/api.ts](../web/api.ts) 的 request 或 send，浏览器同源携带 Cookie，写请求需加 `X-Community-Request: 1`。未登录返回 401，无权限返回 403，账号或绑定重复返回 409，登录、注册、初始化与本人改密合计每个来源每分钟最多 15 次，超出返回 429。

| 接口 | 用途 |
| --- | --- |
| GET /api/auth/session | 返回 needsSetup 与当前 user，未登录时 user 为 null |
| POST /api/auth/setup | 本机首次创建管理员，提交 username、displayName、password |
| POST /api/auth/register | 同上三个字段。固定为待审核居民，不能指定权限和绑定 |
| POST /api/auth/login、logout | 登录提交 username、password。退出撤销当前会话 |
| POST /api/auth/password | 当前密码 currentPassword 和新密码 password |
| GET /api/users | 系统管理员查询账号、角色与权限清单 |
| POST /api/users | 系统管理员创建启用账号，提交账号资料、role 和必要的 residentId 或 doctorId |
| PATCH /api/users/:id | 更新角色、姓名、状态、绑定或密码。变更角色时清空不适用的档案编号 |

会话有效期为 8 小时，服务端仅存令牌摘要。Cookie 设置 HttpOnly、SameSite=Strict，HTTPS 下增加 Secure。密码采用独立随机盐与 scrypt，参数为 N=131072、r=8、p=1。设计参考 OWASP 的[密码存储指南](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)、[会话管理指南](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)与[授权指南](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)。课程环境只绑定本机地址，请勿将首次初始化入口或开发服务器开放到公网。

## 验收

运行 `npm.cmd run check`。用不同浏览器配置文件或依次退出切换账号，因为同一浏览器的标签页共享 Cookie。可用一名绑定居民预约第一位医生，该医生接诊开方，药房复核，最后由居民查看复核结果。颐养床位可用 care 账号为已入档居民登记申请、评估并办理入住，验证同一床位不能重复分配、退住后恢复空闲。覆盖范围见[权限测试](../tests/access.test.ts)和[颐养床位测试](../tests/care.test.ts)。
