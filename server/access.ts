import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Account, Permission, Viewer } from '../shared/access.ts'

type Policy = Permission | 'public' | 'signedIn'
declare module 'fastify' {
  interface FastifyContextConfig {
    policy?: Policy
  }
  interface FastifyRequest {
    viewer: Viewer | null
  }
}
// 所有接口都必须显式声明访问策略，缺少配置时默认拒绝。
export const access = (policy: Policy) => ({ config: { policy } })
function check(ok: unknown, message: string, statusCode = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode })
}
function fields(value: unknown) {
  check(value && typeof value === 'object' && !Array.isArray(value), '请提交账号资料')
  return value as Record<string, unknown>
}
function username(value: unknown) {
  check(
    typeof value === 'string' && /^[a-zA-Z0-9_.-]{3,32}$/.test(value.trim()),
    '账号需为 3 至 32 位字母、数字、点、下划线或短横线',
  )
  return value.trim().toLowerCase()
}
function displayName(value: unknown) {
  check(
    typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 32,
    '姓名需为 1 至 32 个字符',
  )
  return value.trim()
}
// 每个密码使用独立的随机盐。异步计算，避免在主线程等待。
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      32,
      { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 },
      (error, hash) => (error ? reject(error) : resolve(hash)),
    ),
  )
}
async function hashPassword(value: unknown) {
  check(
    typeof value === 'string' && value.trim().length >= 10 && value.length <= 128,
    '密码长度需为 10 至 128 位',
  )
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + (await derive(value, salt)).toString('hex')
}
async function matches(value: unknown, stored?: string) {
  if (typeof value !== 'string' || value.length > 128) return false
  const [salt, hash] = stored?.split(':') ?? ['0'.repeat(32), '0'.repeat(64)]
  const candidate = await derive(value, salt)
  return timingSafeEqual(candidate, Buffer.from(hash, 'hex')) && !!stored
}
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')
function cookie(req: FastifyRequest) {
  return req.headers.cookie?.match(/(?:^|;\s*)community_session=([a-f0-9]{64})(?:;|$)/)?.[1]
}
const lifetime = 8 * 3600
function setCookie(reply: FastifyReply, value = '') {
  reply.header(
    'Set-Cookie',
    'community_session=' +
      value +
      '; Path=/api; HttpOnly; SameSite=Strict; Max-Age=' +
      (value ? lifetime : 0) +
      (reply.request.protocol === 'https' ? '; Secure' : ''),
  )
}

export function registerAccess(app: FastifyInstance, db: DatabaseSync) {
  const accountQuery = `SELECT u.id,u.username,u.display_name AS displayName,u.status,u.resident_id AS residentId,
    u.doctor_id AS doctorId,u.created_at AS createdAt,r.code AS role,r.name AS roleName
    FROM users u JOIN user_roles ur ON u.id=ur.user_id JOIN roles r ON r.code=ur.role_code`
  const find = db.prepare(accountQuery + ' WHERE u.id=?')
  const bySession = db.prepare(
    accountQuery +
      ` JOIN sessions s ON s.user_id=u.id
    WHERE s.token_hash=? AND s.expires_at>unixepoch() AND u.status='active'`,
  )
  const hasAccounts = () => !!db.prepare('SELECT id FROM users LIMIT 1').get()
  const revoke = db.prepare('DELETE FROM sessions WHERE user_id=?')
  function viewer(req: FastifyRequest): Viewer | null {
    const token = cookie(req)
    if (!token) return null
    const row = bySession.get(tokenHash(token))
    if (!row) return null
    const permissions = db
      .prepare('SELECT permission_code FROM role_permissions WHERE role_code=?')
      .all(row.role)
    return { ...row, permissions: permissions.map((p) => p.permission_code) } as unknown as Viewer
  }
  function issue(req: FastifyRequest, reply: FastifyReply, id: number) {
    const previous = cookie(req)
    if (previous) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(previous))
    db.exec('DELETE FROM sessions WHERE expires_at<=unixepoch()')
    const token = randomBytes(32).toString('hex')
    db.prepare('INSERT INTO sessions VALUES (?,?,unixepoch()+?)').run(
      tokenHash(token),
      id,
      lifetime,
    )
    setCookie(reply, token)
    return { ok: true }
  }

  app.decorateRequest('viewer', null)
  app.addHook('preHandler', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const policy = req.routeOptions.config.policy
    check(policy, '未配置接口权限', 403)
    if (!['GET', 'HEAD'].includes(req.method)) {
      check(
        req.headers['x-community-request'] === '1' &&
          (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin'),
        '请从社区页面提交请求',
        403,
      )
    }
    req.viewer = viewer(req)
    if (policy === 'public') return
    check(req.viewer, '登录已失效，请重新登录', 401)
    check(
      policy === 'signedIn' || req.viewer.permissions.includes(policy),
      '当前账号没有此操作权限',
      403,
    )
  })

  // 只在完成异步密码处理后持有写锁，并在锁内复查管理员身份和目标账号。
  function transaction<T>(save: () => T) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = save()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function assignment(input: Record<string, unknown>, id = 0) {
    const { role, residentId, doctorId } = input
    check(
      typeof role === 'string' && db.prepare('SELECT code FROM roles WHERE code=?').get(role),
      '角色无效',
    )
    check(role === 'resident' || residentId == null, '非居民账号不能绑定居民')
    check(role === 'doctor' || doctorId == null, '非社区医生账号不能绑定医生')
    let resident: number | null = null,
      doctor: number | null = null
    if (role === 'resident') {
      check(
        typeof residentId === 'number' &&
          Number.isSafeInteger(residentId) &&
          db.prepare("SELECT id FROM residents WHERE id=? AND status='approved'").get(residentId),
        '请选择已入档居民',
      )
      resident = residentId
    }
    if (role === 'doctor') {
      check(
        typeof doctorId === 'number' &&
          Number.isSafeInteger(doctorId) &&
          db.prepare('SELECT id FROM doctors WHERE id=?').get(doctorId),
        '请选择出诊医生',
      )
      doctor = doctorId
    }
    check(
      !db
        .prepare('SELECT id FROM users WHERE id<>? AND (resident_id=? OR doctor_id=?)')
        .get(id, resident, doctor),
      '该档案已绑定其他账号',
      409,
    )
    return { role, resident, doctor }
  }

  // 本机课程环境按来源限流，限制连续登录和注册尝试。
  const attempts = new Map<string, { count: number; until: number }>()
  function throttle(req: FastifyRequest) {
    const now = Date.now()
    for (const [key, item] of attempts) if (item.until <= now) attempts.delete(key)
    const item = attempts.get(req.ip) ?? { count: 0, until: now + 60000 }
    attempts.set(req.ip, item)
    check(++item.count <= 15, '请求过于频繁，请稍后再试', 429)
  }
  app.get('/api/auth/session', access('public'), (req) => ({
    needsSetup: !hasAccounts(),
    user: req.viewer,
  }))
  app.post('/api/auth/login', access('public'), async (req, reply) => {
    throttle(req)
    const input = fields(req.body)
    const row = db
      .prepare('SELECT id,password_hash FROM users WHERE username=?')
      .get(username(input.username))
    check(
      (await matches(input.password, row?.password_hash as string | undefined)) && row,
      '账号或密码错误',
      401,
    )
    const current = db
      .prepare('SELECT status FROM users WHERE id=? AND password_hash=?')
      .get(row.id, row.password_hash)
    check(
      current?.status === 'active',
      current?.status === 'pending'
        ? '账号待审核，请联系系统管理员绑定居民档案'
        : '账号已停用或密码已更新',
      403,
    )
    return issue(req, reply, Number(row.id))
  })
  app.post('/api/auth/logout', access('public'), (req, reply) => {
    const token = cookie(req)
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(token))
    setCookie(reply)
    return { ok: true }
  })
  app.post('/api/auth/password', access('signedIn'), async (req, reply) => {
    throttle(req)
    const input = fields(req.body)
    const id = req.viewer!.id
    const stored = db.prepare('SELECT password_hash FROM users WHERE id=?').get(id)!
      .password_hash as string
    check(await matches(input.currentPassword, stored), '原密码不正确', 400)
    const password = await hashPassword(input.password)
    return transaction(() => {
      check(viewer(req)?.id === id, '请重新登录', 401)
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(password, id)
      revoke.run(id)
      return issue(req, reply, id)
    })
  })

  // 自助注册固定为待审居民，忽略客户端传来的权限和绑定编号。
  function create(mode: 'setup' | 'register' | 'staff') {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      if (mode !== 'staff') throttle(req)
      if (mode === 'setup')
        check(['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip), '仅允许本机初始化', 403)
      const input = fields(req.body)
      const login = username(input.username),
        name = displayName(input.displayName)
      const password = await hashPassword(input.password)
      return transaction(() => {
        if (mode === 'staff')
          check(viewer(req)?.permissions.includes('accounts'), '管理员会话已失效', 403)
        if (mode === 'setup') check(!hasAccounts(), '管理员已初始化', 409)
        else check(hasAccounts(), '请先初始化管理员', 409)
        check(!db.prepare('SELECT id FROM users WHERE username=?').get(login), '账号已被使用', 409)
        const binding =
          mode === 'staff'
            ? assignment(input)
            : { role: mode === 'setup' ? 'admin' : 'resident', resident: null, doctor: null }
        const id = Number(
          db
            .prepare(
              `INSERT INTO users(username,display_name,password_hash,status,resident_id,doctor_id)
          VALUES (?,?,?,?,?,?)`,
            )
            .run(
              login,
              name,
              password,
              mode === 'register' ? 'pending' : 'active',
              binding.resident,
              binding.doctor,
            ).lastInsertRowid,
        )
        db.prepare('INSERT INTO user_roles VALUES(?,?)').run(id, binding.role)
        reply.code(201)
        if (mode === 'setup') return issue(req, reply, id)
        return { ok: true }
      })
    }
  }
  app.post('/api/auth/setup', access('public'), create('setup'))
  app.post('/api/auth/register', access('public'), create('register'))
  app.post('/api/users', access('accounts'), create('staff'))
  app.get('/api/users', access('accounts'), () => ({
    users: db.prepare(accountQuery + " ORDER BY u.status='pending' DESC,u.id DESC").all(),
    roles: db
      .prepare('SELECT code,name FROM roles ORDER BY rowid')
      .all()
      .map((role) => ({
        ...role,
        permissions: db
          .prepare(
            `SELECT p.name FROM permissions p JOIN role_permissions rp ON rp.permission_code=p.code
        WHERE rp.role_code=? ORDER BY p.rowid`,
          )
          .all(role.code)
          .map((p) => p.name),
      })),
  }))
  app.patch<{ Params: { id: string } }>('/api/users/:id', access('accounts'), async (req) => {
    const id = Number(req.params.id)
    check(Number.isSafeInteger(id) && id > 0, '账号编号无效')
    check(id !== req.viewer!.id, '不能在此修改自己的角色或状态', 409)
    const input = fields(req.body)
    const password = input.password === undefined ? null : await hashPassword(input.password)
    return transaction(() => {
      check(viewer(req)?.permissions.includes('accounts'), '管理员会话已失效', 403)
      const old = find.get(id) as unknown as Account | undefined
      check(old, '账号不存在', 404)
      const status = input.status ?? old.status
      check(status === 'active' || status === 'disabled', '请选择启用或停用')
      const next = { ...old, ...input }
      if (old.status === 'pending') check(next.role === 'resident', '注册申请只能绑定居民', 400)
      // 未通过的申请可以直接停用，无需占用居民档案。
      const binding =
        status === 'disabled' && old.role === 'resident' && !old.residentId
          ? { role: 'resident', resident: null, doctor: null }
          : assignment(next, id)
      db.prepare(
        `UPDATE users SET status=?,display_name=?,resident_id=?,doctor_id=?,password_hash=coalesce(?,password_hash)
        WHERE id=?`,
      ).run(status, displayName(next.displayName), binding.resident, binding.doctor, password, id)
      db.prepare('UPDATE user_roles SET role_code=? WHERE user_id=?').run(binding.role, id)
      revoke.run(id)
      return { ok: true }
    })
  })
}
