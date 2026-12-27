import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asAdmin, client, credentials } from './client.ts'
import { createApp } from '../server/app.ts'
import { migrations, openDatabase } from '../server/database.ts'
import type { CareData } from '../shared/care.ts'

async function setup(t: TestContext, path = ':memory:') {
  const app = createApp(path)
  if (path === ':memory:') t.after(() => app.close())
  const admin = await asAdmin(app)
  const get = async () => (await admin.inject('/api/care')).json<CareData>()
  const send = async (path: string, payload: object = {}, expected = 200) => {
    const response = await admin.inject({
      method: 'POST',
      url: '/api/care' + path,
      payload,
    })
    assert.equal(response.statusCode, expected, response.body)
    return response.json<{ id: number }>().id
  }
  const { today } = await get()
  return { app, admin, get, send, today }
}

function daysBefore(value: string, days: number) {
  const date = new Date(value + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString().slice(0, 10)
}

test('初始床位、申请登记与重复申请校验', async (t) => {
  const { get, send, today } = await setup(t)
  const data = await get()
  assert.equal(data.beds.length, 12)
  assert.equal(data.beds.filter((bed) => bed.status === 'free').length, 11)
  assert.equal(data.beds.find((bed) => bed.id === 12)?.status, 'maintenance')
  assert.equal(data.applications.length, 0)
  // 没有申请单时不返回任何居民健康摘要。
  assert.equal(data.profiles.length, 0)
  const id = await send(
    '/applications',
    { residentId: 1, careLevel: '二级', careNeed: '术后短期照护', expectedOn: today },
    201,
  )
  const saved = await get()
  assert.equal(saved.applications[0].id, id)
  assert.equal(saved.applications[0].status, 'pending')
  assert.equal(saved.applications[0].bedId, null)
  assert.deepEqual(
    saved.profiles.map((profile) => profile.residentId).sort((a, b) => a - b),
    [1],
  )
  await send(
    '/applications',
    { residentId: 1, careLevel: '一级', careNeed: '重复申请', expectedOn: today },
    409,
  )
  await send(
    '/applications',
    { residentId: 7, careLevel: '一级', careNeed: '待审核居民', expectedOn: today },
    409,
  )
  await send(
    '/applications',
    { residentId: 2, careLevel: '特级', careNeed: '无效等级', expectedOn: today },
    400,
  )
  await send(
    '/applications',
    { residentId: 2, careLevel: '一级', careNeed: ' ', expectedOn: today },
    400,
  )
  await send(
    '/applications',
    { residentId: 2, careLevel: '一级', careNeed: '过去日期', expectedOn: '2020-01-01' },
    400,
  )
})

test('评估预留床位、同床不可重复分配与入住', async (t) => {
  const { get, send, today } = await setup(t)
  const first = await send(
    '/applications',
    { residentId: 1, careLevel: '二级', careNeed: '行动不便', expectedOn: today },
    201,
  )
  await send(`/applications/${first}/assess`, {
    approved: true,
    careLevel: '二级',
    assessment: 'ADL 评分 62 分，建议二级照护',
    bedId: 1,
  })
  // 入住日期不能早于申请提交日期。
  await send(
    `/applications/${first}/admit`,
    { bedId: 1, admittedOn: '1900-01-01', payment: '月付' },
    400,
  )
  let data = await get()
  assert.equal(data.beds.find((bed) => bed.id === 1)?.status, 'reserved')
  assert.equal(data.applications.find((row) => row.id === first)?.bedId, 1)

  const second = await send(
    '/applications',
    { residentId: 2, careLevel: '二级', careNeed: '需要日常照护', expectedOn: today },
    201,
  )
  // 同一张床已经被第一张申请预留。
  await send(
    `/applications/${second}/assess`,
    { approved: true, careLevel: '二级', assessment: '通过', bedId: 1 },
    409,
  )
  // 床位等级与评估等级不一致。
  await send(
    `/applications/${second}/assess`,
    { approved: true, careLevel: '二级', assessment: '通过', bedId: 5 },
    409,
  )
  await send(`/applications/${second}/assess`, {
    approved: true,
    careLevel: '二级',
    assessment: '通过，入住时再分配床位',
  })
  // 没有预留床位时退回评估同样可以成功。
  await send(`/applications/${second}/withdraw`)
  await send(`/applications/${second}/assess`, {
    approved: true,
    careLevel: '二级',
    assessment: '通过，入住时再分配床位',
  })

  // 退回评估会释放预留床位，可重新评估并入住。
  await send(`/applications/${first}/withdraw`)
  data = await get()
  assert.equal(data.beds.find((bed) => bed.id === 1)?.status, 'free')
  assert.equal(data.applications.find((row) => row.id === first)?.status, 'pending')
  await send(`/applications/${first}/assess`, {
    approved: true,
    careLevel: '二级',
    assessment: '通过',
    bedId: 1,
  })
  await send(`/applications/${first}/admit`, { bedId: 1, admittedOn: today, payment: '月付' })
  data = await get()
  assert.equal(data.beds.find((bed) => bed.id === 1)?.status, 'occupied')
  assert.equal(data.beds.find((bed) => bed.id === 1)?.residentId, 1)
  assert.equal(data.applications.find((row) => row.id === first)?.status, 'admitted')
  // 已占用的床位不能再次分配，也不能直接改成维修。
  await send(`/applications/${second}/admit`, {}, 400)
  await send(`/applications/${second}/admit`, { bedId: 1, admittedOn: today, payment: '月付' }, 409)
  await send('/beds/1/status', { status: 'maintenance' }, 409)
  // 等级不匹配的空床同样拒绝。
  await send(`/applications/${second}/admit`, { bedId: 5, admittedOn: today, payment: '月付' }, 409)
})

test('照护记录、转床与退住释放床位', async (t) => {
  const { get, send, today } = await setup(t)
  const id = await send(
    '/applications',
    { residentId: 1, careLevel: '二级', careNeed: '日常照护', expectedOn: today },
    201,
  )
  await send(`/applications/${id}/assess`, {
    approved: true,
    careLevel: '二级',
    assessment: '通过',
    bedId: 1,
  })
  await send(`/applications/${id}/admit`, { bedId: 1, admittedOn: today, payment: '月付' })
  await send(`/applications/${id}/records`, { content: '照'.repeat(501) }, 400)
  await send(`/applications/${id}/records`, { content: '上午协助洗浴，午餐进食正常' }, 201)
  let data = await get()
  assert.equal(data.records.length, 2)
  assert.ok(data.records.some((record) => record.content.includes('办理入住：')))
  assert.equal(data.records[0].recordedBy, '测试管理员')

  await send(`/applications/${id}/transfer`, { bedId: 2, note: '家属要求靠近护理站' })
  data = await get()
  assert.equal(data.beds.find((bed) => bed.id === 1)?.status, 'free')
  assert.equal(data.beds.find((bed) => bed.id === 2)?.status, 'occupied')
  assert.equal(data.beds.find((bed) => bed.id === 2)?.residentId, 1)
  assert.equal(data.beds.find((bed) => bed.id === 2)?.admittedOn, today)
  assert.equal(data.applications.find((row) => row.id === id)?.bedId, 2)
  assert.ok(data.records.some((record) => record.content.includes('转床')))

  await send(`/applications/${id}/discharge`, { dischargedOn: today, note: '家属接回家中照护' })
  data = await get()
  assert.equal(data.beds.find((bed) => bed.id === 2)?.status, 'free')
  assert.equal(data.beds.find((bed) => bed.id === 2)?.residentId, null)
  assert.equal(data.applications.find((row) => row.id === id)?.status, 'discharged')
  assert.ok(data.records.some((record) => record.content.includes('退住')))

  // 退住后同一居民可以重新申请。
  await send(
    '/applications',
    { residentId: 1, careLevel: '二级', careNeed: '再次入住', expectedOn: today },
    201,
  )
})

test('转床后退住日期不能早于当前床位转入日', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'care-transfer-'))
  const path = join(dir, 'db.sqlite')
  const { app, get, send, today } = await setup(t, path)
  try {
    const id = await send(
      '/applications',
      { residentId: 1, careLevel: '二级', careNeed: '转床后退住', expectedOn: today },
      201,
    )
    await send(`/applications/${id}/assess`, {
      approved: true,
      careLevel: '二级',
      assessment: '通过',
      bedId: 1,
    })
    await send(`/applications/${id}/admit`, { bedId: 1, admittedOn: today, payment: '月付' })
    // 模拟首次入住发生在 10 天前，再在今天转床；直接改库避免依赖系统时钟。
    const firstAdmittedOn = daysBefore(today, 10)
    const db = new DatabaseSync(path)
    db.exec('PRAGMA busy_timeout=3000')
    db.exec(
      `UPDATE care_beds SET admitted_on='${firstAdmittedOn}' WHERE id=1;
       UPDATE care_applications SET admitted_on='${firstAdmittedOn}' WHERE id=${id}`,
    )
    db.close()
    await send(`/applications/${id}/transfer`, { bedId: 2 })
    const data = await get()
    assert.equal(data.beds.find((bed) => bed.id === 2)?.admittedOn, today)
    // 5 天前晚于申请单首次入住日，但早于当前床位转入日，必须拒绝。
    await send(`/applications/${id}/discharge`, { dischargedOn: daysBefore(today, 5) }, 400)
    await send(`/applications/${id}/discharge`, { dischargedOn: today })
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('入住改选床位会释放原预留床并写入住记录', async (t) => {
  const { get, send, today } = await setup(t)
  const id = await send(
    '/applications',
    { residentId: 1, careLevel: '二级', careNeed: '改选床位', expectedOn: today },
    201,
  )
  await send(`/applications/${id}/assess`, {
    approved: true,
    careLevel: '二级',
    assessment: '通过',
    bedId: 1,
  })
  await send(`/applications/${id}/admit`, { bedId: 2, admittedOn: today, payment: '季付' })
  const data = await get()
  assert.equal(data.beds.find((bed) => bed.id === 1)?.status, 'free')
  assert.equal(data.beds.find((bed) => bed.id === 2)?.status, 'occupied')
  assert.equal(data.applications.find((row) => row.id === id)?.bedId, 2)
  assert.ok(
    data.records.some(
      (record) =>
        record.content.includes('办理入住：') &&
        record.content.includes('B-002') &&
        record.content.includes('季付'),
    ),
  )
})

test('转床与退住说明可以省略，退住说明受记录长度上限约束', async (t) => {
  const { get, send, today } = await setup(t)
  const first = await send(
    '/applications',
    { residentId: 1, careLevel: '二级', careNeed: '日常照护', expectedOn: today },
    201,
  )
  await send(`/applications/${first}/assess`, {
    approved: true,
    careLevel: '二级',
    assessment: '通过',
    bedId: 1,
  })
  await send(`/applications/${first}/admit`, { bedId: 1, admittedOn: today, payment: '月付' })
  // note 完全省略时按空值处理，不能因为缺字段被判为格式错误。
  await send(`/applications/${first}/transfer`, { bedId: 2 })
  await send(`/applications/${first}/discharge`, { dischargedOn: today })
  let data = await get()
  assert.equal(data.applications.find((row) => row.id === first)?.status, 'discharged')
  assert.ok(data.records.some((record) => record.content.includes('转床')))
  // 退住说明留空也要保留一条带日期的退住记录。
  assert.ok(data.records.some((record) => record.content.startsWith('退住：')))
  // 退住后申请归档，不再允许补写日常照护记录。
  await send(`/applications/${first}/records`, { content: '退住后补记' }, 409)

  const second = await send(
    '/applications',
    { residentId: 2, careLevel: '二级', careNeed: '长度边界', expectedOn: today },
    201,
  )
  await send(`/applications/${second}/assess`, {
    approved: true,
    careLevel: '二级',
    assessment: '通过',
    bedId: 1,
  })
  await send(`/applications/${second}/admit`, { bedId: 1, admittedOn: today, payment: '月付' })
  // 前缀“退住：”占 3 个字，500 字说明应在写库前被拒绝，而不是触发 SQLite 500 错误。
  await send(
    `/applications/${second}/discharge`,
    { dischargedOn: today, note: '满'.repeat(500) },
    400,
  )
  assert.equal((await get()).applications.find((row) => row.id === second)?.status, 'admitted')
  await send(`/applications/${second}/discharge`, { dischargedOn: today, note: '退'.repeat(497) })
  assert.equal((await get()).applications.find((row) => row.id === second)?.status, 'discharged')
})

test('评估未通过、待评估不能记照护、维修床位不可分配', async (t) => {
  const { get, send, today } = await setup(t)
  const id = await send(
    '/applications',
    { residentId: 1, careLevel: '一级', careNeed: '需要评估', expectedOn: today },
    201,
  )
  await send(`/applications/${id}/records`, { content: '提前记录' }, 409)
  // 未通过时不能同时分配床位。
  await send(
    `/applications/${id}/assess`,
    {
      approved: false,
      careLevel: '一级',
      assessment: '不符合入住条件',
      bedId: 5,
    },
    400,
  )
  await send(`/applications/${id}/assess`, {
    approved: false,
    careLevel: '一级',
    assessment: '不符合入住条件',
  })
  let data = await get()
  assert.equal(data.applications.find((row) => row.id === id)?.status, 'rejected')
  await send(`/applications/${id}/admit`, { bedId: 5, admittedOn: today, payment: '月付' }, 409)

  const second = await send(
    '/applications',
    { residentId: 2, careLevel: '一级', careNeed: '等待维修完成', expectedOn: today },
    201,
  )
  // 12 号床位初始为维修状态。
  await send(
    `/applications/${second}/assess`,
    { approved: true, careLevel: '一级', assessment: '通过', bedId: 12 },
    409,
  )
  await send('/beds/12/status', { status: 'free' })
  await send(`/applications/${second}/assess`, {
    approved: true,
    careLevel: '一级',
    assessment: '通过',
    bedId: 12,
  })
  data = await get()
  assert.equal(data.beds.find((bed) => bed.id === 12)?.status, 'reserved')
})

test('新增床位按位置去重，可在空闲与维修之间切换', async (t) => {
  const { get, send } = await setup(t)
  const bed = {
    center: '青禾颐养中心',
    floor: 9,
    room: '901',
    bedNo: '01',
    bedType: '自理',
    roomType: '双人间',
    careLevel: '一级',
    feeMonth: 2600,
  }
  const id = await send('/beds', bed, 201)
  await send('/beds', bed, 409)
  // 月收费必须与其他数值字段一致，只接受 number。
  await send('/beds', { ...bed, feeMonth: '2600' }, 400)
  await send('/beds', { ...bed, bedType: '特级' }, 400)
  await send(`/beds/${id}/status`, { status: 'maintenance' })
  let data = await get()
  assert.equal(data.beds.find((item) => item.id === id)?.status, 'maintenance')
  await send(`/beds/${id}/status`, { status: 'free' })
  data = await get()
  assert.equal(data.beds.find((item) => item.id === id)?.status, 'free')
})

test('颐养床位权限与居民目录范围', async (t) => {
  const { app, admin, send, today } = await setup(t)
  const login = async (username: string) => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-community-request': '1' },
      payload: { username, password: credentials.password },
    })
    assert.equal(response.statusCode, 200, response.body)
    return client(app, String(response.headers['set-cookie']).split(';')[0])
  }
  const staff = async (username: string, role: string, binding: object = {}) => {
    const response = await admin.inject({
      method: 'POST',
      url: '/api/users',
      payload: {
        username,
        displayName: username,
        password: credentials.password,
        role,
        ...binding,
      },
    })
    assert.equal(response.statusCode, 201, response.body)
    return login(username)
  }

  const caregiver = await staff('caregiver', 'care')
  assert.equal((await caregiver.inject('/api/care')).statusCode, 200)
  // 未绑定居民的 care 账号不能使用本人视图。
  assert.equal((await caregiver.inject('/api/care/mine')).statusCode, 403)
  const directory = (await caregiver.inject('/api/directory')).json()
  assert.equal(directory.residents.length, 8)
  assert.ok(directory.residents[0].birthDate)
  assert.equal(directory.houses.length, 0)
  assert.doesNotMatch(
    (await caregiver.inject('/api/directory')).body,
    /identityTail|mobile|contactName|address/i,
  )

  const resident = await staff('patient', 'resident', { residentId: 1 })
  assert.equal((await resident.inject('/api/care')).statusCode, 403)
  const mine = await resident.inject('/api/care/mine')
  assert.equal(mine.statusCode, 200)
  assert.equal(mine.json().applications.length, 0)

  await send(
    '/applications',
    { residentId: 1, careLevel: '二级', careNeed: '本人申请', expectedOn: today },
    201,
  )
  const second = await send(
    '/applications',
    { residentId: 2, careLevel: '一级', careNeed: '他人申请', expectedOn: today },
    201,
  )
  const own = (await resident.inject('/api/care/mine')).json()
  assert.equal(own.applications.length, 1)
  assert.equal(own.applications[0].residentId, 1)
  assert.equal(own.beds.length, 0)
  assert.equal(own.records.length, 0)

  const nurse = await staff('nurse1', 'nurse')
  assert.equal((await nurse.inject('/api/care')).statusCode, 403)
  assert.equal((await nurse.inject('/api/care/mine')).statusCode, 403)
  assert.equal((await nurse.inject('/api/care/nurse')).json().applications.length, 0)
  assert.equal((await nurse.inject('/api/directory')).json().residents.length, 0)

  // 护士只能看到已入住居民，并且只能写照护记录。
  const first = own.applications[0].id
  await send(`/applications/${first}/assess`, {
    approved: true,
    careLevel: '二级',
    assessment: '通过',
    bedId: 1,
  })
  await send(`/applications/${first}/admit`, { bedId: 1, admittedOn: today, payment: '月付' })
  const nurseData = (await nurse.inject('/api/care/nurse')).json()
  assert.equal(nurseData.applications.length, 1)
  assert.equal(nurseData.applications[0].residentId, 1)
  assert.equal(nurseData.beds.length, 1)
  assert.equal(nurseData.records.length, 1)
  assert.equal(
    (
      await nurse.inject({
        method: 'POST',
        url: `/api/care/applications/${first}/records`,
        payload: { content: '照护员记录：午餐进食正常' },
      })
    ).statusCode,
    201,
  )
  assert.equal(
    (
      await nurse.inject({
        method: 'POST',
        url: `/api/care/applications/${second}/assess`,
        payload: { approved: true, careLevel: '一级', assessment: '越权评估' },
      })
    ).statusCode,
    403,
  )
  const nurseDirectory = (await nurse.inject('/api/directory')).json()
  assert.equal(nurseDirectory.residents.length, 1)
  assert.equal(nurseDirectory.residents[0].id, 1)

  const community = await staff('office', 'community')
  assert.equal((await community.inject('/api/care')).statusCode, 403)
})

test('从 V5 升级到当前版本，重复启动保留床位和旧数据', () => {
  const dir = mkdtempSync(join(tmpdir(), 'care-'))
  const path = join(dir, 'upgrade.sqlite')
  try {
    const old = new DatabaseSync(path)
    for (const script of [
      '001-initial.sql',
      '002-medical.sql',
      '003-community.sql',
      '004-identity.sql',
      '005-access.sql',
    ])
      old.exec(readFileSync(new URL('../server/migrations/' + script, import.meta.url), 'utf8'))
    old.exec(
      "INSERT INTO residents(name,house_id,status) VALUES('旧库居民',10,'approved'); PRAGMA user_version=5",
    )
    old.close()
    for (let round = 0; round < 2; round++) {
      const db = openDatabase(path)
      try {
        assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, migrations.length)
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM care_beds').get()?.n, 12)
        assert.equal(
          db.prepare("SELECT COUNT(*) AS n FROM residents WHERE name='旧库居民'").get()?.n,
          1,
        )
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
      } finally {
        db.close()
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
