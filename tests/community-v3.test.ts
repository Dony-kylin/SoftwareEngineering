import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrations, openDatabase } from '../server/database.ts'
import { asAdmin } from './client.ts'
import { createApp } from '../server/app.ts'
import type { Directory, Resident } from '../shared/community.ts'
import type { MedicalData } from '../shared/medical.ts'

async function setup(t: TestContext) {
  const app = await asAdmin(createApp(':memory:'))
  t.after(() => app.close())
  const directory = async () => (await app.inject('/api/directory')).json<Directory>()
  const register = (fields: object) =>
    app.inject({
      method: 'POST',
      url: '/api/residents',
      payload: { name: '测试居民', houseId: 2, ...fields },
    })
  const patch = (id: number, payload: object) =>
    app.inject({ method: 'PATCH', url: '/api/residents/' + id, payload })
  return { app, directory, register, patch }
}

test('从 V2 迁移原生日、病史及挂号，自建住户留空待补录', () => {
  const dir = mkdtempSync(join(tmpdir(), 'community-v3-'))
  const path = join(dir, 'upgrade.sqlite')
  try {
    const old = new DatabaseSync(path)
    for (const script of ['001-initial.sql', '002-medical.sql']) {
      old.exec(readFileSync(new URL('../server/migrations/' + script, import.meta.url), 'utf8'))
    }
    old.exec(`INSERT INTO residents(name,house_id,status) VALUES('自建住户',10,'approved');
   INSERT INTO med_profiles(resident_id,birth_date,history,screening) VALUES(1,'1950-02-03','旧记录','clear');
   INSERT INTO med_bookings(resident_id,doctor_id,day,period) VALUES(1,2,'2026-12-25','现场');
   PRAGMA user_version=2`)
    old.close()
    for (let i = 0; i < 2; i++) {
      const db = openDatabase(path)
      try {
        assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, migrations.length)
        assert.equal(
          db.prepare('SELECT birth_date FROM residents WHERE id=1').get()?.birth_date,
          '1950-02-03',
        )
        assert.equal(
          db.prepare('SELECT history FROM med_profiles WHERE resident_id=1').get()?.history,
          '旧记录',
        )
        assert.equal(
          db.prepare('SELECT doctor_id FROM med_bookings WHERE id=1').get()?.doctor_id,
          2,
        )
        assert.equal(
          db.prepare('SELECT relationship FROM residents WHERE id=11').get()?.relationship,
          null,
        )
        assert.equal(db.prepare('SELECT use_type FROM houses WHERE id=10').get()?.use_type, null)
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
        assert.throws(() => db.exec('UPDATE residents SET house_id=4 WHERE id=2'), /家庭关系/)
      } finally {
        db.close()
      }
    }
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('网格、住宅、医生及户主关系按编号关联，跨住宅或自指绑定失败', async (t) => {
  const { directory, register, patch } = await setup(t)
  const { houses, doctors, residents } = await directory()
  assert.equal(houses[1].room, '302')
  assert.ok(houses[1].grid && houses[1].areaM2 && doctors[0].institution && doctors[0].title)
  assert.equal(residents.find((r) => r.id === 2)?.headId, 1)
  assert.equal((await register({ headId: 3, relationship: '子女' })).statusCode, 400)
  assert.equal((await patch(1, { relationship: null })).statusCode, 400)
  assert.equal((await patch(2, { headId: 2 })).statusCode, 400)
  assert.equal((await register({ headId: 1, relationship: '子女' })).statusCode, 201)
})

test('联系方式仅保存掩码，业务摘要不返回证件、手机号或紧急联系人', async (t) => {
  const { app, directory, register, patch } = await setup(t)
  const res = await register({
    identityType: '居民身份证',
    identityTail: '123x',
    mobile: '13800000001',
    contactName: '示例',
    contactMobile: '13900000002',
  })
  assert.equal(res.statusCode, 201)
  const row = res.json<Resident>()
  assert.equal(row.mobile, '138****0001')
  assert.equal(row.identityTail, '123X')
  assert.equal(row.contactMobile, '139****0002')
  const saved = await patch(row.id, { status: 'approved', houseId: 4, movedIn: '2020-01-01' })
  assert.equal(saved.json().status, 'pending')
  assert.equal(saved.json().houseId, 2)
  const result = await app.inject({ method: 'POST', url: '/api/residents/' + row.id + '/approve' })
  assert.ok(result.json().approvedAt)
  const summary = (await app.inject('/api/residents')).json()[0]
  assert.equal(summary.id, row.id)
  for (const field of ['mobile', 'identityTail', 'contactName', 'contactMobile'])
    assert.equal(field in summary, false)
  assert.equal((await directory()).residents[0].mobile, '138****0001')
})

test('登记待审核时仍为空置，审核后清除空置标记并等待核实用途', async (t) => {
  const { app, register, directory } = await setup(t)
  const row = (await register({ houseId: 10 })).json<Resident>()
  const use = async () => (await directory()).houses.find((h) => h.id === 10)?.useType
  assert.equal(await use(), '空置')
  const result = await app.inject({ method: 'POST', url: '/api/residents/' + row.id + '/approve' })
  assert.equal(result.statusCode, 200)
  assert.equal(await use(), null)
})

test('资料校验拒绝无效日期、选项、联系方式及超长证件号码', async (t) => {
  const { register } = await setup(t)
  for (const fields of [
    { sex: '3' },
    { registrationType: '常住' },
    { birthDate: '2019-02-29' },
    { movedIn: '2000-01-01', birthDate: '2001-01-01' },
    { mobile: '123' },
    { identityTail: '123456789' },
    { identityType: '居民身份证', identityTail: 'abcX' },
    { contactMobile: '138****0001' },
  ]) {
    assert.equal((await register(fields)).statusCode, 400)
  }
})

test('居民与医疗共享出生日期，健康档案校验失败不会改动居民数据', async (t) => {
  const { app, directory, patch } = await setup(t)
  const profiles = async () => (await app.inject('/api/medical')).json<MedicalData>().profiles
  assert.equal((await patch(1, { birthDate: '1963-06-08' })).statusCode, 200)
  assert.equal((await profiles()).find((r) => r.residentId === 1)?.birthDate, '1963-06-08')
  const save = (history: string) =>
    app.inject({
      method: 'PUT',
      url: '/api/medical/profiles/1',
      payload: {
        birthDate: '1951-02-28',
        history,
        allergies: '',
        chronic: '',
        screening: 'unknown',
      },
    })
  assert.equal((await save('测'.repeat(501))).statusCode, 400)
  assert.equal((await directory()).residents.find((r) => r.id === 1)?.birthDate, '1963-06-08')
  assert.equal((await save('演示')).statusCode, 200)
  assert.equal((await directory()).residents.find((r) => r.id === 1)?.birthDate, '1951-02-28')
})
