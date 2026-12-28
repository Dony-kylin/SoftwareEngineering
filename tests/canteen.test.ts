import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { asAdmin, client } from './client.ts'
import { createApp } from '../server/app.ts'

// 每个测试使用独立内存库。管理员拥有 canteen、clinical、accounts 等全部权限。
async function setup(t: TestContext) {
  const app = createApp(':memory:')
  const staff = await asAdmin(app)
  t.after(() => staff.close())

  // 给 1 号居民写入过敏史与慢病标签（医疗模块的 med_profiles）。
  const profile = await staff.inject({
    method: 'PUT',
    url: '/api/medical/profiles/1',
    payload: {
      birthDate: '1950-05-03',
      history: '',
      allergies: '花生',
      chronic: '糖尿病',
      screening: 'clear',
    },
  })
  assert.equal(profile.statusCode, 200, profile.body)

  // 创建绑定 1 号居民的订餐账号并登录。
  const created = await staff.inject({
    method: 'POST',
    url: '/api/users',
    payload: {
      username: 'resident_one',
      displayName: '居民甲',
      role: 'resident',
      residentId: 1,
      password: 'Resident-pass-123',
    },
  })
  assert.equal(created.statusCode, 201, created.body)
  const residentLogin = await client(app).inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: 'resident_one', password: 'Resident-pass-123' },
  })
  assert.equal(residentLogin.statusCode, 200, residentLogin.body)
  const residentCookie = String(residentLogin.headers['set-cookie']).split(';')[0]
  const resident = client(app, residentCookie)

  const mealDate = new Date(Date.now() + 8 * 3600000 + 86400000).toISOString().slice(0, 10)
  const order = (changes: object = {}) => ({
    // 2 号菜为午餐/晚餐供应的低盐鲈鱼套餐，默认下单午餐。
    dishId: 2,
    quantity: 1,
    mealDate,
    period: 'lunch',
    dineType: 'dine_in',
    dietRequirement: 'regular',
    ...changes,
  })
  return { app, staff, resident, mealDate, order }
}

test('未登录和越权访问被拒绝，居民只能读取本人订单', async (t) => {
  const { app, resident } = await setup(t)
  const anonymous = client(app)
  assert.equal((await anonymous.inject('/api/canteen')).statusCode, 401)

  const forbidden = await resident.inject({
    method: 'POST',
    url: '/api/canteen/dishes',
    payload: { code: 'X', name: '越权菜', priceCents: 100, periods: ['lunch'] },
  })
  assert.equal(forbidden.statusCode, 403)

  const mine = await resident.inject('/api/canteen')
  assert.equal(mine.statusCode, 200)
  const body = mine.json()
  assert.equal(Array.isArray(body.dishes), true)
  assert.deepEqual(body.myOrders, [])
})

test('命中过敏和慢病冲突时必须二次确认，确认后保存核对快照', async (t) => {
  const { resident, order } = await setup(t)
  // 3 号菜含花生，并标注糖尿病、高血压提示；居民档案为花生过敏、糖尿病。
  const blocked = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ dishId: 3 }),
  })
  assert.equal(blocked.statusCode, 409, blocked.body)
  const blockedBody = blocked.json()
  assert.equal(blockedBody.code, 'CONFLICT_NEED_CONFIRM')
  assert.ok(blockedBody.conflicts.length >= 2)

  const before = await resident.inject('/api/canteen')
  assert.equal(before.json().myOrders.length, 0)

  const confirmed = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ dishId: 3, confirm: true }),
  })
  assert.equal(confirmed.statusCode, 201, confirmed.body)
  const created = confirmed.json()
  assert.equal(created.checkResult, 'confirmed')
  assert.match(created.orderNo, /^MEAL-\d{8}-\d{4}$/)
  assert.match(created.pickupCode, /^\d{6}$/)

  const list = await resident.inject('/api/canteen')
  const saved = list.json().myOrders[0]
  assert.equal(saved.checkResult, 'confirmed')
  assert.equal(saved.confirmed, true)
  assert.ok(saved.conflicts.some((c: { kind: string }) => c.kind === 'allergy'))
})

test('无冲突直接下单、每日限量与取消规则', async (t) => {
  const { staff, resident, order } = await setup(t)
  // 2 号菜含鱼，居民只对花生过敏，应直接通过。
  const passed = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ dishId: 2 }),
  })
  assert.equal(passed.statusCode, 201, passed.body)
  assert.equal(passed.json().checkResult, 'passed')

  // 新建每日限量 1 份的菜，一次订 2 份应被拒绝。
  const dish = await staff.inject({
    method: 'POST',
    url: '/api/canteen/dishes',
    payload: {
      code: 'SET-T-LIMIT',
      name: '限量测试套餐',
      priceCents: 100,
      periods: ['lunch'],
      dailyLimit: 1,
    },
  })
  assert.equal(dish.statusCode, 201, dish.body)
  const limited = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ dishId: dish.json().id, quantity: 2 }),
  })
  assert.equal(limited.statusCode, 409)

  // 待备餐订单可取消，取消后不能重复取消。
  const cancelId = passed.json().id
  const cancelled = await resident.inject({
    method: 'POST',
    url: `/api/canteen/orders/${cancelId}/cancel`,
  })
  assert.equal(cancelled.statusCode, 200, cancelled.body)
  const again = await resident.inject({
    method: 'POST',
    url: `/api/canteen/orders/${cancelId}/cancel`,
  })
  assert.equal(again.statusCode, 409)
})

test('堂食凭取餐码核销后评价，配送单走配送与签收', async (t) => {
  const { staff, resident, mealDate, order } = await setup(t)

  const dineIn = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ dishId: 2 }),
  })
  assert.equal(dineIn.statusCode, 201, dineIn.body)
  const dineId = dineIn.json().id
  const pickupCode = dineIn.json().pickupCode

  // 居民不能推进食堂状态。
  const forbidden = await resident.inject({
    method: 'POST',
    url: `/api/canteen/orders/${dineId}/transition`,
    payload: { action: 'prepare' },
  })
  assert.equal(forbidden.statusCode, 403)

  assert.equal(
    (
      await staff.inject({
        method: 'POST',
        url: `/api/canteen/orders/${dineId}/transition`,
        payload: { action: 'prepare' },
      })
    ).statusCode,
    200,
  )
  assert.equal(
    (
      await staff.inject({
        method: 'POST',
        url: `/api/canteen/orders/${dineId}/transition`,
        payload: { action: 'ready' },
      })
    ).statusCode,
    200,
  )
  const wrongCode = await staff.inject({
    method: 'POST',
    url: `/api/canteen/orders/${dineId}/transition`,
    payload: { action: 'complete', pickupCode: '000000' },
  })
  assert.equal(wrongCode.statusCode, 409)
  const done = await staff.inject({
    method: 'POST',
    url: `/api/canteen/orders/${dineId}/transition`,
    payload: { action: 'complete', pickupCode },
  })
  assert.equal(done.statusCode, 200, done.body)
  assert.equal(done.json().status, 'completed')

  const review = await resident.inject({
    method: 'POST',
    url: `/api/canteen/orders/${dineId}/review`,
    payload: { score: 5, review: '低盐套餐很合适' },
  })
  assert.equal(review.statusCode, 200, review.body)
  const duplicate = await resident.inject({
    method: 'POST',
    url: `/api/canteen/orders/${dineId}/review`,
    payload: { score: 4 },
  })
  assert.equal(duplicate.statusCode, 409)

  // 配送订单：备餐 -> 安排配送 -> 签收，不需要取餐码。
  const delivery = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ dineType: 'delivery', address: '幸福社区 3 栋 2 单元 501' }),
  })
  const deliveryId = delivery.json().id
  await staff.inject({
    method: 'POST',
    url: `/api/canteen/orders/${deliveryId}/transition`,
    payload: { action: 'prepare' },
  })
  const delivering = await staff.inject({
    method: 'POST',
    url: `/api/canteen/orders/${deliveryId}/transition`,
    payload: { action: 'deliver', deliveryPerson: '赵强' },
  })
  assert.equal(delivering.statusCode, 200, delivering.body)
  const signed = await staff.inject({
    method: 'POST',
    url: `/api/canteen/orders/${deliveryId}/transition`,
    payload: { action: 'complete' },
  })
  assert.equal(signed.statusCode, 200, signed.body)

  const list = await staff.inject('/api/canteen?date=' + mealDate)
  assert.equal(list.statusCode, 200)
  assert.ok(list.json().stats.completed >= 2)
})

test('模拟充值、余额支付下单与取消自动退款', async (t) => {
  const { resident, order } = await setup(t)

  const before = await resident.inject('/api/canteen')
  assert.equal(before.statusCode, 200)
  assert.equal(before.json().account.balanceCents, 0)

  // 未充值时余额支付被拒绝，且不生成订单。
  const insufficient = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ payMethod: 'balance' }),
  })
  assert.equal(insufficient.statusCode, 402, insufficient.body)
  assert.equal(insufficient.json().code, 'INSUFFICIENT_BALANCE')
  assert.equal((await resident.inject('/api/canteen')).json().myOrders.length, 0)

  const recharge = await resident.inject({
    method: 'POST',
    url: '/api/canteen/wallet/recharge',
    payload: { amountCents: 5000 },
  })
  assert.equal(recharge.statusCode, 201, recharge.body)
  assert.equal(recharge.json().balanceCents, 5000)

  // 2 号套餐 1800 分，余额支付后扣款并写消费流水。
  const paid = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ payMethod: 'balance' }),
  })
  assert.equal(paid.statusCode, 201, paid.body)
  assert.equal(paid.json().paid, true)
  assert.equal(paid.json().amountCents, 1800)
  const id = paid.json().id as number

  const afterPay = await resident.inject('/api/canteen')
  assert.equal(afterPay.json().account.balanceCents, 3200)
  const saved = afterPay.json().myOrders.find((o: { id: number }) => o.id === id)
  assert.equal(saved.payMethod, 'balance')
  assert.equal(saved.paid, true)
  assert.ok(
    afterPay
      .json()
      .transactions.some((x: { type: string; amountCents: number }) => x.type === 'payment' && x.amountCents === 1800),
  )

  // 待备餐订单取消后原路退款，只退一次。
  const cancelled = await resident.inject({
    method: 'POST',
    url: `/api/canteen/orders/${id}/cancel`,
  })
  assert.equal(cancelled.statusCode, 200, cancelled.body)
  assert.equal(cancelled.json().refundedAmountCents, 1800)

  const afterRefund = await resident.inject('/api/canteen')
  assert.equal(afterRefund.json().account.balanceCents, 5000)
  const refunded = afterRefund.json().myOrders.find((o: { id: number }) => o.id === id)
  assert.equal(refunded.refunded, true)
  assert.ok(
    afterRefund
      .json()
      .transactions.some((x: { type: string; amountCents: number }) => x.type === 'refund' && x.amountCents === 1800),
  )
})

test('备餐、出餐、配送与核销推进时记录履约时间戳', async (t) => {
  const { staff, resident, order } = await setup(t)

  const dineIn = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ dishId: 2 }),
  })
  const dineId = dineIn.json().id as number
  const pickupCode = dineIn.json().pickupCode as string

  await staff.inject({
    method: 'POST',
    url: `/api/canteen/orders/${dineId}/transition`,
    payload: { action: 'prepare' },
  })
  let staffList = await staff.inject('/api/canteen')
  let dine = staffList.json().orders.find((o: { id: number }) => o.id === dineId)
  assert.ok(dine.preparedAt, '备餐时间应被记录')

  await staff.inject({
    method: 'POST',
    url: `/api/canteen/orders/${dineId}/transition`,
    payload: { action: 'ready' },
  })
  await staff.inject({
    method: 'POST',
    url: `/api/canteen/orders/${dineId}/transition`,
    payload: { action: 'complete', pickupCode },
  })
  staffList = await staff.inject('/api/canteen')
  dine = staffList.json().orders.find((o: { id: number }) => o.id === dineId)
  assert.ok(dine.readyAt, '出餐时间应被记录')
  assert.ok(dine.verifiedAt, '核销时间应被记录')

  const delivery = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ dineType: 'delivery', address: '幸福社区 3 栋 2 单元 501' }),
  })
  const deliveryId = delivery.json().id as number
  await staff.inject({
    method: 'POST',
    url: `/api/canteen/orders/${deliveryId}/transition`,
    payload: { action: 'prepare' },
  })
  await staff.inject({
    method: 'POST',
    url: `/api/canteen/orders/${deliveryId}/transition`,
    payload: { action: 'deliver', deliveryPerson: '赵强' },
  })
  staffList = await staff.inject('/api/canteen')
  const delivered = staffList.json().orders.find((o: { id: number }) => o.id === deliveryId)
  assert.ok(delivered.deliveredAt, '配送时间应被记录')
})

test('食堂管理员可代老人登记，居民请求中的 residentId 被忽略', async (t) => {
  const { staff, resident, order } = await setup(t)

  const directory = await staff.inject('/api/canteen')
  assert.equal(directory.statusCode, 200)
  const elder = directory.json().residents.find((r: { id: number }) => r.id === 1)
  assert.ok(elder, '管理员应能看到在档老人名录')
  assert.match(elder.code, /^ELD-\d{4}-00001$/)

  const missing = await staff.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({}),
  })
  assert.equal(missing.statusCode, 400)

  const unknown = await staff.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ residentId: 999 }),
  })
  assert.equal(unknown.statusCode, 404)

  const created = await staff.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ residentId: 1, dineType: 'delivery', address: '代登记地址 1 号' }),
  })
  assert.equal(created.statusCode, 201, created.body)
  const id = created.json().id as number

  const list = await staff.inject('/api/canteen')
  const saved = list.json().orders.find((o: { id: number }) => o.id === id)
  assert.equal(saved.residentId, 1)
  assert.match(saved.residentCode, /^ELD-\d{4}-00001$/)
  assert.equal(saved.address, '代登记地址 1 号')

  // 居民即使伪造 residentId，也只能给本人下单（本人为 1，且不会因 999 报老人不存在）。
  const spoof = await resident.inject({
    method: 'POST',
    url: '/api/canteen/orders',
    payload: order({ residentId: 999 }),
  })
  assert.equal(spoof.statusCode, 201, spoof.body)
  const mine = await resident.inject('/api/canteen')
  assert.ok(
    mine.json().myOrders.every((o: { residentId: number }) => o.residentId === 1),
    '居民订单必须全部属于本人',
  )
})

test('按期望时间与签收时间统计履约准时率和异常单', async (t) => {
  const { staff, order } = await setup(t)
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  // 生成相对当前北京时间偏移 N 分钟的 datetime-local 字符串。
  const beijingWall = (offsetMinutes: number) =>
    new Date(Date.now() + 8 * 3600000 + offsetMinutes * 60000).toISOString().slice(0, 16)

  const createDelivery = async (expectedTime?: string) => {
    const res = await staff.inject({
      method: 'POST',
      url: '/api/canteen/orders',
      payload: order({
        residentId: 1,
        mealDate: today,
        dineType: 'delivery',
        address: '准时率测试地址',
        ...(expectedTime ? { expectedTime } : {}),
      }),
    })
    assert.equal(res.statusCode, 201, res.body)
    return res.json().id as number
  }
  const finishDelivery = async (id: number) => {
    for (const payload of [
      { action: 'prepare' },
      { action: 'deliver', deliveryPerson: '测试配送员' },
      { action: 'complete' },
    ]) {
      const res = await staff.inject({
        method: 'POST',
        url: `/api/canteen/orders/${id}/transition`,
        payload,
      })
      assert.equal(res.statusCode, 200, res.body)
    }
  }

  // 期望时间在未来，立即签收 => 准时。
  const onTimeId = await createDelivery(beijingWall(120))
  await finishDelivery(onTimeId)

  // 期望时间已过，签收更晚 => 超时完成，计入异常。
  const lateDoneId = await createDelivery(beijingWall(-120))
  await finishDelivery(lateDoneId)

  // 期望时间已过但仍待处理 => 超时在途，计入异常。
  await createDelivery(beijingWall(-60))

  // 未填期望时间的完成单不进入准时率分母。
  const noExpectedId = await createDelivery()
  await finishDelivery(noExpectedId)

  const res = await staff.inject('/api/canteen?date=' + today)
  assert.equal(res.statusCode, 200)
  const stats = res.json().stats
  assert.equal(stats.onTimeTotal, 2)
  assert.equal(stats.onTimeCount, 1)
  assert.equal(stats.onTimeRate, 50)
  assert.equal(stats.exceptionCount, 2)
})
