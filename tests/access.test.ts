import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../server/app.ts'
import { asAdmin, client, credentials } from './client.ts'
import type { AccessList } from '../shared/access.ts'
import type { MedicalData } from '../shared/medical.ts'

type Client = ReturnType<typeof client>
const password = credentials.password
async function write(
  actor: Client,
  url: string,
  payload: object = {},
  code = 200,
  method: 'POST' | 'PATCH' | 'PUT' = 'POST',
) {
  const result = await actor.inject({ method, url: '/api/' + url, payload })
  assert.equal(result.statusCode, code, result.body)
  return result
}
async function setup(t: TestContext) {
  const app = createApp(':memory:')
  t.after(() => app.close())
  const guest = client(app),
    admin = await asAdmin(app)
  async function login(username: string) {
    const result = await write(guest, 'auth/login', { username, password })
    assert.match(String(result.headers['set-cookie']), /HttpOnly; SameSite=Strict/)
    return client(app, String(result.headers['set-cookie']).split(';')[0])
  }
  async function staff(username: string, role: string, binding: object = {}) {
    await write(
      admin,
      'users',
      { username, displayName: username, password, role, ...binding },
      201,
    )
    return login(username)
  }
  return { guest, app, admin, login, staff }
}

test('首次初始化、未登录拦截、自主注册、审核绑定与停用会话', async (t) => {
  const { guest, app, admin, login } = await setup(t)
  for (const url of ['/api/directory', '/api/users', '/api/medical', '/api/residents'])
    assert.equal((await guest.inject(url)).statusCode, 401)
  assert.equal((await app.inject({ url: '/api/auth/logout', method: 'POST' })).statusCode, 403)
  await write(guest, 'auth/setup', credentials, 409)
  await write(guest, 'auth/login', { ...credentials, password: 'incorrect' }, 401)
  const payload = {
    username: 'NewUser',
    password,
    displayName: '测试居民',
    role: 'admin',
    status: 'active',
    residentId: 1,
  }
  await write(guest, 'auth/register', payload, 201)
  await write(guest, 'auth/register', { ...payload, username: 'newuser' }, 409)
  await write(guest, 'auth/login', payload, 403)
  const response = await admin.inject('/api/users')
  assert.doesNotMatch(response.body, /password|token_hash|session/i)
  const { users, roles } = response.json<AccessList>()
  assert.equal(roles.length, 8)
  assert.equal(users[0].role, 'resident')
  assert.equal(users[0].residentId, null)
  assert.equal(users[0].status, 'pending')
  const path = 'users/' + users[0].id
  await write(admin, 'users/' + users[1].id, { status: 'disabled' }, 409, 'PATCH')
  await write(admin, path, { role: 'admin', status: 'active' }, 400, 'PATCH')
  await write(admin, path, { status: 'active', residentId: 7 }, 400, 'PATCH')
  await write(admin, path, { status: 'active', residentId: 1 }, 200, 'PATCH')
  await write(admin, 'users', { ...payload, username: 'other', role: 'resident' }, 409)
  const resident = await login('newuser')
  assert.equal((await resident.inject('/api/users')).statusCode, 403)
  await write(resident, path, { role: 'admin' }, 403, 'PATCH')
  await write(admin, path, { status: 'disabled' }, 200, 'PATCH')
  assert.equal((await resident.inject('/api/medical')).statusCode, 401)
  await write(guest, 'auth/login', payload, 403)
})

test('账号角色切换、修改密码、重置密码、退出后原会话均失效', async (t) => {
  const { guest, admin, login, staff } = await setup(t)
  const community = await staff('office', 'community')
  assert.equal((await community.inject('/api/directory')).json().residents.length, 10)
  assert.equal((await community.inject('/api/medical')).statusCode, 403)
  await write(admin, 'users/2', { role: 'canteen' }, 200, 'PATCH')
  assert.equal((await community.inject('/api/directory')).statusCode, 401)
  const canteen = await login('office')
  assert.deepEqual((await canteen.inject('/api/directory')).json().residents, [])
  await write(canteen, 'residents', { name: '无权限', houseId: 1 }, 403)
  const next = 'Another-pass-01'
  await write(canteen, 'auth/password', { currentPassword: password, password: next })
  assert.equal((await canteen.inject('/api/directory')).statusCode, 401)
  await write(guest, 'auth/login', { username: 'office', password }, 401)
  await write(guest, 'auth/login', { username: 'office', password: next })
  await write(admin, 'users/2', { password }, 200, 'PATCH')
  await write(guest, 'auth/login', { username: 'office', password: next }, 401)
  const renewed = await login('office')
  await write(renewed, 'auth/logout')
  assert.equal((await renewed.inject('/api/directory')).statusCode, 401)
})

test('居民只能预约及读取本人记录，医生限本人门诊，药房只能复核处方和管理库存', async (t) => {
  const { admin, staff } = await setup(t)
  const user = await staff('patient', 'resident', { residentId: 1 })
  const doctor = await staff('clinician', 'doctor', { doctorId: 1 })
  const pharmacy = await staff('pharm', 'pharmacy')
  const get = async (actor: Client) => (await actor.inject('/api/medical')).json<MedicalData>()
  const day = (await get(user)).today
  const input = { day, period: '现场', residentId: 1, doctorId: 1 }
  const booking = 'medical/bookings'
  const other = (await write(admin, booking, { ...input, residentId: 2, doctorId: 2 }, 201)).json()
    .id
  const own = (await write(user, booking, input, 201)).json().id
  const path = booking + '/' + own
  await write(user, booking, { ...input, residentId: 3 }, 403)
  await write(user, booking + '/' + other + '/cancel', {}, 403)
  await write(user, path + '/visit', {}, 403)
  await write(user, 'medical/profiles/1', {}, 403, 'PUT')
  await write(doctor, booking, input, 403)
  await write(doctor, booking + '/' + other + '/visit', {}, 403)
  await write(doctor, 'medical/stock', {}, 403)
  const directory = (await user.inject('/api/directory')).json()
  assert.deepEqual(
    directory.residents.map((r: { id: number }) => r.id),
    [1],
  )
  assert.equal(directory.houses.length, 0)
  assert.doesNotMatch(
    (await doctor.inject('/api/directory')).body,
    /identityTail|mobile|contactName|address/i,
  )
  assert.deepEqual(
    (await get(user)).profiles.map((p) => p.residentId),
    [1],
  )
  assert.deepEqual(
    (await get(doctor)).bookings.map((b) => b.id),
    [own],
  )
  assert.equal((await get(user)).usage.length, 2)
  await write(doctor, path + '/visit', {
    complaint: '受限内容',
    presentIllness: '测试',
    diagnosis: '演示',
    plan: '模拟',
    revisitDate: null,
    drugs: [{ drugId: 1, quantity: 1, instructions: '仅供演示' }],
  })
  await write(user, path + '/review', {}, 403)
  assert.doesNotMatch((await pharmacy.inject('/api/medical')).body, /受限内容|complaint|diagnosis/)
  assert.deepEqual((await get(pharmacy)).profiles, [])
  await write(pharmacy, path + '/review', { pharmacist: '伪造姓名' })
  assert.equal((await get(user)).visits[0].pharmacist, 'pharm')
  assert.equal((await get(pharmacy)).visits.length, 0)
  assert.equal((await get(user)).bookings.length, 1)
  await write(pharmacy, 'medical/stock', { kind: 'drug', id: 1, quantity: 1 })
})
