import { randomInt } from 'node:crypto'
import { access } from '../access.ts'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import {
  detectConflicts,
  splitTags,
  type CanteenConflict,
  type CanteenOrder,
  type CanteenStats,
  type CanteenStatus,
  type CanteenTransaction,
  type CheckResult,
  type DineType,
  type Dish,
  type DietRequirement,
  type MealPeriod,
  type PayMethod,
  type WalletTxnType,
} from '../../shared/canteen.ts'

function check(condition: unknown, message: string, statusCode = 400): asserts condition {
  if (!condition) throw Object.assign(new Error(message), { statusCode })
}
function body(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value), '需要 JSON 对象')
  return value as Record<string, unknown>
}
function positive(value: unknown, label = '编号') {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value > 0, label + '应为正整数')
  return value
}
function text(value: unknown, label: string, max = 300, required = false) {
  const result = typeof value === 'string' ? value.trim() : ''
  check((!required || result.length > 0) && result.length <= max, label + '格式错误或超出长度限制')
  return result
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  check(typeof value === 'string' && (allowed as readonly string[]).includes(value), label + '无效')
  return value as T
}
function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
// 供餐日期按北京时间计算，数据库时间戳仍使用 UTC。
function beijingToday() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
}
// 期望时间是前端按北京时间提交的 datetime-local；数据库时间戳由 CURRENT_TIMESTAMP 以 UTC 写入。
function parseExpectedTime(value: string | null | undefined): number | null {
  if (typeof value !== 'string' || !value.trim()) return null
  let normalized = value.trim().replace(' ', 'T')
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(normalized)) normalized += '+08:00'
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}
function parseDbTimestamp(value: string | null | undefined): number | null {
  if (typeof value !== 'string' || !value.trim()) return null
  let normalized = value.trim().replace(' ', 'T')
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(normalized)) normalized += 'Z'
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}
function tagList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => text(item, '标签', 30)).filter(Boolean)
  if (typeof value === 'string') return splitTags(value)
  return []
}

const PERIODS = ['breakfast', 'lunch', 'dinner'] as const
const DINE_TYPES = ['dine_in', 'self_pickup', 'delivery'] as const
const DIETS = ['regular', 'low_salt', 'low_sugar', 'soft', 'liquid'] as const
const PAY_METHODS = ['offline', 'balance'] as const
// 模拟充值单笔上限 5 万元，防止误输入超大金额。
const MAX_RECHARGE_CENTS = 5_000_000
const TRANSITIONS: Record<string, { from: CanteenStatus[]; to: CanteenStatus; deliveryOnly?: boolean }> = {
  prepare: { from: ['pending'], to: 'preparing' },
  ready: { from: ['preparing'], to: 'ready' },
  deliver: { from: ['preparing', 'ready'], to: 'delivering', deliveryOnly: true },
}

interface DishRow {
  id: number
  code: string
  name: string
  periods: string
  price_cents: number
  contents: string
  diet_tags: string
  allergen_keywords: string
  chronic_warnings: string
  daily_limit: number
  active: number
}
interface OrderRow {
  id: number
  order_no: string
  resident_id: number
  resident_name: string | null
  resident_created_at: string | null
  dish_id: number
  dish_name: string | null
  dish_code: string | null
  contents: string | null
  quantity: number
  meal_date: string
  period: MealPeriod
  dine_type: DineType
  address: string
  expected_time: string
  diet_requirement: DietRequirement
  conflict_warnings: string
  check_result: CheckResult
  confirmed: number
  status: CanteenStatus
  pickup_code: string
  delivery_person: string
  score: number | null
  review: string
  reviewed_at: string | null
  verified_at: string | null
  amount_cents: number
  pay_method: PayMethod
  paid: number
  refunded: number
  prepared_at: string | null
  ready_at: string | null
  delivered_at: string | null
  created_at: string
}
interface TxnRow {
  id: number
  resident_id: number
  order_id: number | null
  type: WalletTxnType
  amount_cents: number
  balance_after_cents: number
  note: string
  created_at: string
}

function mapDish(row: DishRow): Dish {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    periods: splitTags(row.periods) as MealPeriod[],
    priceCents: row.price_cents,
    contents: row.contents,
    dietTags: splitTags(row.diet_tags) as DietRequirement[],
    allergenKeywords: splitTags(row.allergen_keywords),
    chronicWarnings: splitTags(row.chronic_warnings),
    dailyLimit: row.daily_limit,
    active: row.active === 1,
  }
}
function mapOrder(row: OrderRow): CanteenOrder {
  let conflicts: CanteenConflict[] = []
  try {
    const parsed = JSON.parse(row.conflict_warnings)
    if (Array.isArray(parsed)) conflicts = parsed as CanteenConflict[]
  } catch {
    conflicts = []
  }
  return {
    id: row.id,
    orderNo: row.order_no,
    residentId: row.resident_id,
    residentName: row.resident_name ?? undefined,
    residentCode: formatResidentCode(row.resident_id, row.resident_created_at),
    dishId: row.dish_id,
    dishName: row.dish_name ?? undefined,
    dishCode: row.dish_code ?? undefined,
    contents: row.contents ?? undefined,
    quantity: row.quantity,
    mealDate: row.meal_date,
    period: row.period,
    dineType: row.dine_type,
    address: row.address,
    expectedTime: row.expected_time,
    dietRequirement: row.diet_requirement,
    conflicts,
    checkResult: row.check_result,
    confirmed: row.confirmed === 1,
    status: row.status,
    pickupCode: row.pickup_code,
    deliveryPerson: row.delivery_person,
    score: row.score,
    review: row.review,
    reviewedAt: row.reviewed_at,
    verifiedAt: row.verified_at,
    amountCents: row.amount_cents,
    payMethod: row.pay_method,
    paid: row.paid === 1,
    refunded: row.refunded === 1,
    preparedAt: row.prepared_at,
    readyAt: row.ready_at,
    deliveredAt: row.delivered_at,
    createdAt: row.created_at,
  }
}
function mapTransaction(row: TxnRow): CanteenTransaction {
  return {
    id: row.id,
    orderId: row.order_id,
    type: row.type,
    amountCents: row.amount_cents,
    balanceAfterCents: row.balance_after_cents,
    note: row.note,
    createdAt: row.created_at,
  }
}

/** 展示用老人档案编号：ELD-建档年份-5 位序号；居民表无独立编号列，按主键与建档时间生成。 */
function formatResidentCode(id: number, createdAt: string | null | undefined): string {
  const year = createdAt && /^\d{4}/.test(createdAt) ? createdAt.slice(0, 4) : '2026'
  return `ELD-${year}-${String(id).padStart(5, '0')}`
}

const orderSelect = `SELECT o.*, r.name AS resident_name, r.created_at AS resident_created_at,
    d.name AS dish_name, d.code AS dish_code, d.contents
  FROM canteen_orders o
  JOIN residents r ON r.id = o.resident_id
  JOIN canteen_dishes d ON d.id = o.dish_id`

/** 社区食堂接口。食堂管理端使用 canteen 权限，居民使用登录态并按本人 residentId 限定数据。 */
export function registerCanteen(app: FastifyInstance, db: DatabaseSync) {
  const prefix = '/api/canteen'

  function transaction<T>(operation: () => T): T {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = operation()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function getDish(id: number, onlyActive = false): DishRow {
    const row = db
      .prepare('SELECT * FROM canteen_dishes WHERE id=?' + (onlyActive ? ' AND active=1' : ''))
      .get(id) as DishRow | undefined
    check(row, '套餐不存在或已下架', 404)
    return row
  }
  function getOrder(id: number): OrderRow {
    const row = db.prepare(orderSelect + ' WHERE o.id=?').get(id) as OrderRow | undefined
    check(row, '订单不存在', 404)
    return row
  }

  // 食堂工作台与居民点餐共用一个读取入口，但返回的数据范围不同。
  app.get(prefix, access('signedIn'), (req) => {
    const viewer = req.viewer!
    const today = beijingToday()
    const dateParam = (req.query as { date?: string } | null)?.date
    const date = validDate(dateParam) ? dateParam : today
    const staff = viewer.permissions.includes('canteen')

    if (staff) {
      const dishes = (db.prepare('SELECT * FROM canteen_dishes ORDER BY id').all() as unknown as DishRow[]).map(
        mapDish,
      )
      const orders = (
        db.prepare(orderSelect + ' ORDER BY o.id DESC LIMIT 500').all() as unknown as OrderRow[]
      ).map(mapOrder)
      const statsRow = db
        .prepare(
          `SELECT count(*) AS total,
             sum(o.dine_type='dine_in') AS dineIn,
             sum(o.dine_type='self_pickup') AS selfPickup,
             sum(o.dine_type='delivery') AS delivery,
             sum(o.status='completed') AS completed,
             sum(o.status='cancelled') AS cancelled,
             sum(CASE WHEN o.status='completed' THEN o.amount_cents ELSE 0 END) AS revenueCents,
             avg(CASE WHEN o.score IS NOT NULL THEN o.score END) AS avgScore,
             sum(o.status IN ('pending','preparing','ready','delivering')) AS pending
           FROM canteen_orders o JOIN canteen_dishes d ON d.id=o.dish_id
           WHERE o.meal_date=?`,
        )
        .get(date) as Record<string, number | null>
      const total = Number(statsRow.total ?? 0)
      const cancelled = Number(statsRow.cancelled ?? 0)
      const completed = Number(statsRow.completed ?? 0)

      // 履约准时率：期望时间按北京时间解析，签收/核销时间 verified_at 按 UTC 解析。
      const fulfillmentRows = db
        .prepare(
          `SELECT status, expected_time AS expectedTime, verified_at AS verifiedAt
             FROM canteen_orders
            WHERE meal_date=? AND expected_time IS NOT NULL AND expected_time<>''`,
        )
        .all(date) as { status: string; expectedTime: string; verifiedAt: string | null }[]
      let onTimeCount = 0
      let onTimeTotal = 0
      let exceptionCount = 0
      const nowMs = Date.now()
      for (const row of fulfillmentRows) {
        const expectedMs = parseExpectedTime(row.expectedTime)
        if (expectedMs == null) continue
        const finishedMs = parseDbTimestamp(row.verifiedAt)
        if (row.status === 'completed' && finishedMs != null) {
          onTimeTotal += 1
          if (finishedMs <= expectedMs) onTimeCount += 1
          else exceptionCount += 1
        } else if (row.status !== 'cancelled' && expectedMs < nowMs) {
          // 超过期望时间仍未完成（取消单不计异常）。
          exceptionCount += 1
        }
      }
      const onTimeRate = onTimeTotal > 0 ? Math.round((onTimeCount / onTimeTotal) * 100) : null

      const stats: CanteenStats = {
        date,
        total,
        dineIn: Number(statsRow.dineIn ?? 0),
        selfPickup: Number(statsRow.selfPickup ?? 0),
        delivery: Number(statsRow.delivery ?? 0),
        completed,
        cancelled,
        completionRate: total - cancelled > 0 ? Math.round((completed / (total - cancelled)) * 100) : 0,
        revenueCents: Number(statsRow.revenueCents ?? 0),
        avgScore: statsRow.avgScore == null ? null : Math.round(Number(statsRow.avgScore) * 10) / 10,
        pending: Number(statsRow.pending ?? 0),
        onTimeRate,
        exceptionCount,
        onTimeCount,
        onTimeTotal,
      }
      const residentRows = db
        .prepare(
          `SELECT r.id, r.name, r.created_at,
                  coalesce(m.allergies, '') AS allergies,
                  coalesce(m.chronic, '') AS chronic
             FROM residents r
             LEFT JOIN med_profiles m ON m.resident_id = r.id
            WHERE r.status = 'approved'
            ORDER BY r.id`,
        )
        .all() as unknown as {
        id: number
        name: string
        created_at: string
        allergies: string
        chronic: string
      }[]
      const residents = residentRows.map((r) => ({
        id: r.id,
        name: r.name,
        code: formatResidentCode(r.id, r.created_at),
        allergies: r.allergies,
        chronic: r.chronic,
      }))
      return { today, dishes, orders, stats, residents }
    }

    check(viewer.role === 'resident' && viewer.residentId, '当前账号没有食堂订餐范围', 403)
    const residentId = viewer.residentId
    const dishes = (
      db.prepare('SELECT * FROM canteen_dishes WHERE active=1 ORDER BY id').all() as unknown as DishRow[]
    ).map(mapDish)
    const myOrders = (
      db
        .prepare(orderSelect + ' WHERE o.resident_id=? ORDER BY o.id DESC LIMIT 200')
        .all(residentId) as unknown as OrderRow[]
    ).map(mapOrder)
    const profile = db
      .prepare(
        `SELECT coalesce(allergies,'') AS allergies, coalesce(chronic,'') AS chronic
         FROM med_profiles WHERE resident_id=?`,
      )
      .get(residentId) as { allergies: string; chronic: string } | undefined
    const accountRow = db
      .prepare('SELECT balance_cents FROM canteen_accounts WHERE resident_id=?')
      .get(residentId) as { balance_cents: number } | undefined
    const transactions = (
      db
        .prepare(
          'SELECT * FROM canteen_transactions WHERE resident_id=? ORDER BY id DESC LIMIT 50',
        )
        .all(residentId) as unknown as TxnRow[]
    ).map(mapTransaction)
    return {
      today,
      dishes,
      myOrders,
      profile: profile ?? { allergies: '', chronic: '' },
      account: { balanceCents: Number(accountRow?.balance_cents ?? 0) },
      transactions,
    }
  })

  // 居民模拟充值。课程演示不接真实支付，仅在食堂钱包内记录余额与流水。
  app.post(prefix + '/wallet/recharge', access('signedIn'), (req, reply) =>
    transaction(() => {
      const viewer = req.viewer!
      check(viewer.role === 'resident' && viewer.residentId, '请使用居民账号充值', 403)
      const residentId = viewer.residentId
      const input = body(req.body)
      const amountCents = input.amountCents
      check(
        typeof amountCents === 'number' &&
          Number.isSafeInteger(amountCents) &&
          amountCents > 0 &&
          amountCents <= MAX_RECHARGE_CENTS,
        '充值金额应为 1 至 50000 元之间的整数（分）',
      )
      db.prepare(
        `INSERT INTO canteen_accounts(resident_id, balance_cents) VALUES(?, 0)
         ON CONFLICT(resident_id) DO NOTHING`,
      ).run(residentId)
      db.prepare(
        `UPDATE canteen_accounts
         SET balance_cents=balance_cents+?, updated_at=CURRENT_TIMESTAMP
         WHERE resident_id=?`,
      ).run(amountCents, residentId)
      const after = db
        .prepare('SELECT balance_cents FROM canteen_accounts WHERE resident_id=?')
        .get(residentId) as { balance_cents: number }
      db.prepare(
        `INSERT INTO canteen_transactions
           (resident_id, order_id, type, amount_cents, balance_after_cents, note)
         VALUES (?, NULL, 'recharge', ?, ?, '模拟充值')`,
      ).run(residentId, amountCents, after.balance_cents)
      reply.code(201)
      return { balanceCents: after.balance_cents }
    }),
  )

  // 菜单发布：新增套餐。
  app.post(prefix + '/dishes', access('canteen'), (req, reply) => {
    const input = body(req.body)
    const code = text(input.code, '套餐编号', 40, true)
    const name = text(input.name, '套餐名称', 80, true)
    const contents = text(input.contents, '套餐内容', 300)
    const priceCents = input.priceCents
    const dailyLimit = input.dailyLimit ?? 100
    check(
      typeof priceCents === 'number' && Number.isInteger(priceCents) && priceCents >= 0,
      '价格应为不小于 0 的整数（分）',
    )
    check(
      typeof dailyLimit === 'number' && Number.isSafeInteger(dailyLimit) && dailyLimit > 0,
      '每日上限应为正整数',
    )
    const periods = tagList(input.periods).filter((p): p is MealPeriod =>
      (PERIODS as readonly string[]).includes(p),
    )
    check(periods.length > 0, '请至少选择一个供餐餐次')
    check(!db.prepare('SELECT id FROM canteen_dishes WHERE code=?').get(code), '套餐编号已存在', 409)
    const dietTags = tagList(input.dietTags).filter((p): p is DietRequirement =>
      (DIETS as readonly string[]).includes(p),
    )
    const result = db
      .prepare(
        `INSERT INTO canteen_dishes
         (code,name,periods,price_cents,contents,diet_tags,allergen_keywords,chronic_warnings,daily_limit)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        code,
        name,
        periods.join(','),
        priceCents,
        contents,
        (dietTags.length ? dietTags : ['regular']).join(','),
        tagList(input.allergenKeywords).join(','),
        tagList(input.chronicWarnings).join(','),
        dailyLimit,
      )
    reply.code(201)
    return { id: Number(result.lastInsertRowid) }
  })

  // 菜单调整：上下架、修改限量或价格。
  app.patch<{ Params: { id: string } }>(prefix + '/dishes/:id', access('canteen'), (req) => {
    const id = positive(Number(req.params.id))
    getDish(id)
    const input = body(req.body)
    const sets: string[] = []
    const values: (number | string)[] = []
    if (input.active !== undefined) {
      check(typeof input.active === 'boolean', '上下架状态无效')
      sets.push('active=?')
      values.push(input.active ? 1 : 0)
    }
    if (input.dailyLimit !== undefined) {
      check(
        typeof input.dailyLimit === 'number' &&
          Number.isSafeInteger(input.dailyLimit) &&
          input.dailyLimit > 0,
        '每日上限应为正整数',
      )
      sets.push('daily_limit=?')
      values.push(input.dailyLimit)
    }
    if (input.priceCents !== undefined) {
      check(
        typeof input.priceCents === 'number' &&
          Number.isInteger(input.priceCents) &&
          input.priceCents >= 0,
        '价格应为不小于 0 的整数（分）',
      )
      sets.push('price_cents=?')
      values.push(input.priceCents)
    }
    check(sets.length > 0, '没有需要更新的字段')
    values.push(id)
    db.prepare(`UPDATE canteen_dishes SET ${sets.join(',')} WHERE id=?`).run(...values)
    return { id }
  })

  // 居民本人下单，或食堂管理员代老人登记。命中禁忌且未确认时返回 409，确认后才允许提交。
  app.post(prefix + '/orders', access('signedIn'), (req, reply) => {
    const viewer = req.viewer!
    const input = body(req.body)
    // 食堂权限可代登记并必须指定老人；居民只能给本人下单，忽略请求里的 residentId。
    const staffOrder = viewer.permissions.includes('canteen')
    let residentId: number
    if (staffOrder) {
      residentId = positive(input.residentId, '订餐老人')
      check(
        db.prepare('SELECT id FROM residents WHERE id=?').get(residentId),
        '订餐老人不存在或未入档',
        404,
      )
    } else {
      check(viewer.role === 'resident' && viewer.residentId, '请使用居民账号下单', 403)
      residentId = viewer.residentId
    }
    const dishId = positive(input.dishId, '套餐')
    const quantity = input.quantity ?? 1
    check(
      typeof quantity === 'number' && Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 20,
      '数量应为 1 至 20 的整数',
    )
    check(validDate(input.mealDate) && input.mealDate >= beijingToday(), '供餐日期不能早于今天')
    const mealDate = input.mealDate
    const period = oneOf(input.period, PERIODS, '餐次')
    const dineType = oneOf(input.dineType, DINE_TYPES, '就餐方式')
    const dietRequirement = oneOf(input.dietRequirement ?? 'regular', DIETS, '膳食要求')
    const expectedTime = text(input.expectedTime, '期望时间', 20)
    const payMethod = oneOf(input.payMethod ?? 'offline', PAY_METHODS, '支付方式')

    const dish = getDish(dishId, true)
    check(splitTags(dish.periods).includes(period), '该套餐在所选餐次不供应', 409)
    const amountCents = quantity * dish.price_cents

    const profile = db
      .prepare(
        `SELECT coalesce(allergies,'') AS allergies, coalesce(chronic,'') AS chronic
         FROM med_profiles WHERE resident_id=?`,
      )
      .get(residentId) as { allergies: string; chronic: string } | undefined
    const conflicts = detectConflicts(mapDish(dish), profile)
    if (conflicts.length > 0 && input.confirm !== true) {
      return reply.code(409).send({
        statusCode: 409,
        code: 'CONFLICT_NEED_CONFIRM',
        message: '存在膳食禁忌冲突，请确认后再提交',
        conflicts,
      })
    }

    // 余额不足在进入写事务前给出明确提示；事务内仍有条件扣款防止并发超支。
    if (payMethod === 'balance') {
      const account = db
        .prepare('SELECT balance_cents FROM canteen_accounts WHERE resident_id=?')
        .get(residentId) as { balance_cents: number } | undefined
      if (!account || account.balance_cents < amountCents) {
        return reply.code(402).send({
          statusCode: 402,
          code: 'INSUFFICIENT_BALANCE',
          message: '食堂余额不足，请先充值或选择到店支付',
        })
      }
    }

    return transaction(() => {
      // 每日数量上限按供餐日、餐次和套餐汇总，取消的订单不占用额度。
      const used = db
        .prepare(
          `SELECT coalesce(sum(quantity),0) AS n FROM canteen_orders
           WHERE dish_id=? AND meal_date=? AND period=? AND status<>'cancelled'`,
        )
        .get(dishId, mealDate, period) as { n: number }
      check(Number(used.n) + quantity <= dish.daily_limit, '该套餐当日该餐次已达数量上限', 409)

      let address = text(input.address, '送达地址', 200)
      if (dineType === 'delivery' && !address) {
        const house = db
          .prepare(
            `SELECT h.address FROM houses h
             JOIN residents r ON r.house_id=h.id WHERE r.id=?`,
          )
          .get(residentId) as { address: string } | undefined
        address = house?.address ?? ''
      }
      check(dineType !== 'delivery' || address.length > 0, '配送订单请填写送达地址', 400)

      const compact = mealDate.replace(/-/g, '')
      const orderPrefix = `MEAL-${compact}-`
      const count = db
        .prepare('SELECT count(*) AS n FROM canteen_orders WHERE order_no LIKE ?')
        .get(orderPrefix + '%') as { n: number }
      const orderNo = orderPrefix + String(Number(count.n) + 1).padStart(4, '0')
      const pickupCode = String(randomInt(100000, 1000000))
      const checkResult: CheckResult = conflicts.length > 0 ? 'confirmed' : 'passed'

      let paid = 0
      let balanceAfterCents: number | null = null
      if (payMethod === 'balance') {
        db.prepare(
          `INSERT INTO canteen_accounts(resident_id, balance_cents) VALUES(?, 0)
           ON CONFLICT(resident_id) DO NOTHING`,
        ).run(residentId)
        const deduct = db
          .prepare(
            `UPDATE canteen_accounts
             SET balance_cents=balance_cents-?, updated_at=CURRENT_TIMESTAMP
             WHERE resident_id=? AND balance_cents>=?`,
          )
          .run(amountCents, residentId, amountCents)
        check(deduct.changes === 1, '余额扣款失败或余额不足，请重试', 409)
        const after = db
          .prepare('SELECT balance_cents FROM canteen_accounts WHERE resident_id=?')
          .get(residentId) as { balance_cents: number }
        balanceAfterCents = after.balance_cents
        paid = 1
      }

      const result = db
        .prepare(
          `INSERT INTO canteen_orders
           (order_no,resident_id,dish_id,quantity,meal_date,period,dine_type,address,expected_time,
            diet_requirement,conflict_warnings,check_result,confirmed,pickup_code,created_by,
            amount_cents,pay_method,paid)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          orderNo,
          residentId,
          dishId,
          quantity,
          mealDate,
          period,
          dineType,
          address,
          expectedTime,
          dietRequirement,
          JSON.stringify(conflicts),
          checkResult,
          conflicts.length > 0 ? 1 : 0,
          pickupCode,
          viewer.id,
          amountCents,
          payMethod,
          paid,
        )
      const id = Number(result.lastInsertRowid)

      if (payMethod === 'balance' && balanceAfterCents !== null) {
        db.prepare(
          `INSERT INTO canteen_transactions
             (resident_id, order_id, type, amount_cents, balance_after_cents, note)
           VALUES (?, ?, 'payment', ?, ?, '食堂订餐支付')`,
        ).run(residentId, id, amountCents, balanceAfterCents)
      }

      reply.code(201)
      return { id, orderNo, pickupCode, checkResult, conflicts, amountCents, paid: paid === 1 }
    })
  })

  // 居民取消尚未备餐的订单。
  app.post<{ Params: { id: string } }>(
    prefix + '/orders/:id/cancel',
    access('signedIn'),
    (req) =>
      transaction(() => {
        const viewer = req.viewer!
        const id = positive(Number(req.params.id))
        const order = getOrder(id)
        check(viewer.role === 'resident' && viewer.residentId === order.resident_id, '只能取消本人订单', 403)
        check(order.status === 'pending', '订单已进入备餐或配送，不能在线取消', 409)
        db.prepare(
          "UPDATE canteen_orders SET status='cancelled', cancelled_at=CURRENT_TIMESTAMP WHERE id=?",
        ).run(id)

        // 余额支付且尚未退款的订单，在取消时原路退回食堂钱包。
        let refundedAmountCents = 0
        if (order.paid === 1 && order.refunded === 0) {
          db.prepare(
            `INSERT INTO canteen_accounts(resident_id, balance_cents) VALUES(?, 0)
             ON CONFLICT(resident_id) DO NOTHING`,
          ).run(order.resident_id)
          db.prepare(
            `UPDATE canteen_accounts
             SET balance_cents=balance_cents+?, updated_at=CURRENT_TIMESTAMP
             WHERE resident_id=?`,
          ).run(order.amount_cents, order.resident_id)
          const after = db
            .prepare('SELECT balance_cents FROM canteen_accounts WHERE resident_id=?')
            .get(order.resident_id) as { balance_cents: number }
          db.prepare(
            `INSERT INTO canteen_transactions
               (resident_id, order_id, type, amount_cents, balance_after_cents, note)
             VALUES (?, ?, 'refund', ?, ?, '取消订单自动退款')`,
          ).run(order.resident_id, id, order.amount_cents, after.balance_cents)
          db.prepare('UPDATE canteen_orders SET refunded=1 WHERE id=?').run(id)
          refundedAmountCents = order.amount_cents
        }
        return { id, refundedAmountCents }
      }),
  )

  // 居民对已完成订单评价，每单一次。
  app.post<{ Params: { id: string } }>(
    prefix + '/orders/:id/review',
    access('signedIn'),
    (req) =>
      transaction(() => {
        const viewer = req.viewer!
        const id = positive(Number(req.params.id))
        const order = getOrder(id)
        check(viewer.role === 'resident' && viewer.residentId === order.resident_id, '只能评价本人订单', 403)
        check(order.status === 'completed', '订单完成后才能评价', 409)
        check(order.score == null, '该订单已评价', 409)
        const input = body(req.body)
        const score = input.score
        check(
          typeof score === 'number' && Number.isInteger(score) && score >= 1 && score <= 5,
          '评分应为 1 至 5 的整数',
        )
        const review = text(input.review, '评价内容', 300)
        db.prepare(
          `UPDATE canteen_orders SET score=?, review=?, reviewed_at=CURRENT_TIMESTAMP WHERE id=?`,
        ).run(score, review, id)
        return { id, score }
      }),
  )

  // 食堂按状态机备餐、出餐、配送与核销。堂食/自取核销需核对取餐码，配送以签收完成。
  app.post<{ Params: { id: string } }>(
    prefix + '/orders/:id/transition',
    access('canteen'),
    (req) =>
      transaction(() => {
        const id = positive(Number(req.params.id))
        const order = getOrder(id)
        const input = body(req.body)
        const action = oneOf(
          input.action,
          ['prepare', 'ready', 'deliver', 'complete'] as const,
          '操作类型',
        )
        const deliveryPerson = text(input.deliveryPerson, '配送员', 30)

        if (action === 'complete') {
          if (order.dine_type === 'delivery') {
            check(order.status === 'delivering', '仅配送中的订单可以签收', 409)
          } else {
            check(order.status === 'ready', '请先出餐，再凭取餐码核销', 409)
            const code = text(input.pickupCode, '取餐码', 10, true)
            check(code === order.pickup_code, '取餐码不正确', 409)
          }
        } else {
          const rule = TRANSITIONS[action]
          check(rule, '不支持的状态操作')
          check(rule.from.includes(order.status), '当前状态不能执行该操作', 409)
          if (rule.deliveryOnly) check(order.dine_type === 'delivery', '只有配送订单需要安排配送', 409)
        }

        const nextStatus: CanteenStatus =
          action === 'prepare'
            ? 'preparing'
            : action === 'ready'
              ? 'ready'
              : action === 'deliver'
                ? 'delivering'
                : 'completed'
        // 每个履约动作记录对应时间戳，完成动作记录核销/签收时间。
        const timestampColumn =
          action === 'prepare'
            ? 'prepared_at'
            : action === 'ready'
              ? 'ready_at'
              : action === 'deliver'
                ? 'delivered_at'
                : 'verified_at'
        db.prepare(
          `UPDATE canteen_orders
           SET status=?,
               delivery_person=CASE WHEN ?<>'' THEN ? ELSE delivery_person END,
               ${timestampColumn}=CURRENT_TIMESTAMP
           WHERE id=?`,
        ).run(nextStatus, deliveryPerson, deliveryPerson, id)
        return { id, status: nextStatus }
      }),
  )
}
