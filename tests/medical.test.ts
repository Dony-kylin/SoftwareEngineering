import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asAdmin } from './client.ts'
import { createApp } from '../server/app.ts'
import { migrations, openDatabase } from '../server/database.ts'
import type { MedicalData } from '../shared/medical.ts'

// 每个接口测试使用独立内存库。app.inject 直接请求 Fastify 路由，无需启动监听端口。
async function setup(t: TestContext) {
  const app = await asAdmin(createApp(':memory:'))
  t.after(() => app.close())
  const data = async () => (await app.inject('/api/medical')).json<MedicalData>()
  const send = async (path: string, payload: object = {}, expected = 200) => {
    const res = await app.inject({
      method: path.startsWith('/profiles') ? 'PUT' : 'POST',
      url: '/api/medical' + path,
      payload,
    })
    assert.equal(res.statusCode, expected, res.body)
    return res.json<{ id: number }>().id
  }
  const { today, days } = await data()
  const base = { residentId: 1, doctorId: 1, day: today, period: '现场' }
  const book = (changes: object = {}, status = 201) =>
    send('/bookings', { ...base, ...changes }, status)
  return { data, send, book, today, days }
}

test('从 V1 升级并重启，保留原档案与医疗库存', () => {
  const dir = mkdtempSync(join(tmpdir(), 'medical-'))
  const path = join(dir, 'upgrade.sqlite')
  try {
    // 手动构造只执行过 001 的旧库，额外插入一位居民，检验升级过程是否保留用户数据。
    const old = new DatabaseSync(path)
    old.exec(readFileSync(new URL('../server/migrations/001-initial.sql', import.meta.url), 'utf8'))
    old.exec("INSERT INTO residents(name,house_id) VALUES('旧库测试',1); PRAGMA user_version=1")
    old.close()
    const db = openDatabase(path)
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, migrations.length)
    assert.equal(db.prepare('SELECT count(*) AS n FROM residents').get()?.n, 11)
    assert.equal(db.prepare('SELECT name FROM residents WHERE id=11').get()?.name, '旧库测试')
    db.exec('UPDATE med_drugs SET stock=17 WHERE id=1')
    db.close()
    const next = openDatabase(path)
    assert.equal(next.prepare('SELECT stock FROM med_drugs WHERE id=1').get()?.stock, 17)
    assert.deepEqual(next.prepare('PRAGMA foreign_key_check').all(), [])
    next.close()
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('挂号校验、时段冲突、满号、取消释放与未来号限制', async (t) => {
  const { book, send, days } = await setup(t)
  // 初始数据中的 7 号居民仍处于待审核状态。
  await book({ residentId: 7 }, 409)
  await book({ doctorId: 88 }, 404)
  await book({ period: '晚上' }, 400)
  await book({ day: '2020-01-01' }, 400)
  await book({ vaccineId: 1 }, 400)
  const id = await book()
  await book({ doctorId: 2 }, 409)
  await book({ residentId: 2 })
  await book({ residentId: 3 }, 409)
  await send('/bookings/' + id + '/cancel')
  await send('/bookings/' + id + '/cancel', {}, 409)
  await book({ residentId: 3 })
  const later = await book({ day: days[1], period: '上午' })
  await send('/bookings/' + later + '/visit', {}, 409)
})

test('问诊原子归档、重复开药、库存回滚与药师复核', async (t) => {
  const { book, send, data, today, days } = await setup(t)
  const path = '/bookings/' + (await book())
  const drug = { drugId: 1, quantity: 2, instructions: '演示记录' }
  const visit = {
    complaint: '测试',
    presentIllness: '测试',
    diagnosis: '演示',
    plan: '记录',
    revisitDate: days[2],
    drugs: [drug],
  }
  await send(path + '/visit', { ...visit, revisitDate: today }, 400)
  // 第二行重复或库存不足时，第一行已经执行的扣库也必须撤销。
  await send(path + '/visit', { ...visit, drugs: [drug, drug] }, 400)
  await send(
    path + '/visit',
    { ...visit, drugs: [drug, { ...drug, drugId: 2, quantity: 999 }] },
    409,
  )
  assert.equal((await data()).visits.length, 0)
  assert.equal((await data()).drugs[0].stock, 40)
  await send(path + '/visit', visit)
  await send(path + '/visit', visit, 409)
  await send(path + '/cancel', {}, 409)
  await send(path + '/review', { pharmacist: '药师甲' })
  await send(path + '/review', { pharmacist: '药师乙' }, 409)
  const state = await data()
  assert.equal(state.drugs[0].stock, 38)
  assert.equal(state.visits[0].pharmacist, '测试管理员')
  assert.deepEqual(state.visits[0].drugs, [drug])
  assert.equal(state.bookings[0].status, 'done')
})

test('接种年龄、禁忌复核、库存预留、退回和完成', async (t) => {
  const { send, book, data, days } = await setup(t)
  const vaccine = { vaccineId: 2, doctorId: null }
  const profile = {
    birthDate: '1950-05-03',
    history: '',
    chronic: '',
    allergies: '',
    screening: 'clear',
  }
  await book(vaccine, 409)
  await send('/profiles/1', { ...profile, birthDate: '2000-02-31' }, 400)
  await send('/profiles/1', { ...profile, birthDate: '2000-02-01' })
  await book(vaccine, 409)
  await send('/profiles/1', profile)
  const first = await book(vaccine)
  await book({ ...vaccine, day: days[2], period: '下午' }, 409)
  assert.equal((await data()).vaccines[1].stock, 5)
  await send('/bookings/' + first + '/cancel')
  assert.equal((await data()).vaccines[1].stock, 6)
  const path = '/bookings/' + (await book(vaccine))
  await send('/profiles/1', { ...profile, screening: 'blocked' })
  await send(path + '/vaccinate', {}, 409)
  await send('/profiles/1', profile)
  await send(path + '/vaccinate')
  await send(path + '/vaccinate', {}, 409)
  assert.equal((await data()).vaccines[1].stock, 5)
  assert.equal((await data()).bookings[0].status, 'done')
})

test('药品登记按名称与规格去重，补货拒绝非正整数', async (t) => {
  const { data, send } = await setup(t)
  const line = { kind: 'drug', name: '演示', spec: '测试', quantity: 4, id: null }
  const id = await send('/stock', line)
  await send('/stock', line, 409)
  await send('/stock', { ...line, id, quantity: -1 }, 400)
  await send('/stock', { ...line, id, quantity: 1.2 }, 400)
  await send('/stock', { ...line, id })
  assert.equal((await data()).drugs.find((d) => d.id === id)?.stock, 8)
})

test('最后一份疫苗预留后拒绝继续预约，补货后可再次预约', async (t) => {
  const { send, book, data, days } = await setup(t)
  for (const residentId of [1, 2, 3, 4, 5, 6, 8]) {
    await send('/profiles/' + residentId, {
      birthDate: '1950-03-20',
      history: '',
      allergies: '',
      chronic: '',
      screening: 'clear',
    })
  }
  const vaccine = { vaccineId: 2, doctorId: null, period: '上午' }
  for (let i = 0; i < 6; i++) {
    await book({ ...vaccine, residentId: i + 1, day: days[1 + Math.floor(i / 2)] })
  }
  const extra = { ...vaccine, residentId: 8, day: days[4] }
  await book(extra, 409)
  assert.equal((await data()).bookings.length, 6)
  await send('/stock', { kind: 'vaccine', id: 2, quantity: 1 })
  await book(extra)
  assert.equal((await data()).vaccines[1].stock, 0)
})

test('无处方就诊也能归档，不允许药师复核或跨类型办理', async (t) => {
  const { send, book, data } = await setup(t)
  const path = '/bookings/' + (await book())
  await send(path + '/vaccinate', {}, 400)
  await send(path + '/visit', {
    complaint: '演示',
    presentIllness: '演示',
    diagnosis: '演示',
    plan: '演示',
    revisitDate: null,
    drugs: [],
  })
  await send(path + '/review', { pharmacist: '测试' }, 409)
  const state = await data()
  assert.equal(state.visits.length, 1)
  assert.deepEqual(state.visits[0].drugs, [])
  assert.equal(state.drugs[0].stock, 40)
})
