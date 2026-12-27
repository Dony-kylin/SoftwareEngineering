import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asAdmin } from './client.ts'
import { createApp } from '../server/app.ts'
import { migrations } from '../server/database.ts'
import type { Resident } from '../shared/community.ts'

// 使用虚构地址码，校验位为 X。只用于结构校验及接口测试。
const identityNumber = '99000019870103068X'
function register(app: Awaited<ReturnType<typeof asAdmin>>, fields: object) {
  return app.inject({
    method: 'POST',
    url: '/api/residents',
    payload: { name: '测试住户', houseId: 1, ...fields },
  })
}

test('拒绝错误号码和身份信息冲突，不回显提交的号码', async (t) => {
  const app = await asAdmin(createApp(':memory:'))
  t.after(() => app.close())
  for (const fields of [
    { identityNumber: null },
    { identityNumber: 123456 },
    { identityNumber: '' },
    { identityNumber: identityNumber.slice(0, 17) },
    { identityNumber: identityNumber.replace('X', '0') },
    { identityNumber: identityNumber.replace('0103', '0231') },
    { identityNumber, identityType: '护照' },
    { identityNumber, sex: '1' },
    { identityNumber, birthDate: '1987-01-04' },
  ]) {
    const result = await register(app, fields)
    assert.equal(result.statusCode, 400)
    assert.doesNotMatch(result.body, /990000/)
  }
})

test('登记、审核、名录、业务查询均隐藏完整证件，医疗端不能清空或改写生日', async (t) => {
  const app = await asAdmin(createApp(':memory:'))
  t.after(() => app.close())
  const result = await register(app, {
    identityNumber: identityNumber.toLowerCase(),
    identityTail: '9999',
  })
  assert.equal(result.statusCode, 201)
  const row = result.json<Resident>()
  assert.equal(row.hasIdentityNumber, true)
  assert.equal(row.identityType, '居民身份证')
  assert.equal(row.identityTail, '068X')
  assert.equal(row.birthDate, '1987-01-03')
  assert.equal(row.sex, '2')
  const url = '/api/residents/' + row.id
  const patch = (payload: object) => app.inject({ method: 'PATCH', url, payload })
  for (const fields of [
    { identityNumber },
    { sex: '1' },
    { birthDate: null },
    { identityTail: '9999' },
    { identityType: '护照' },
  ])
    assert.equal((await patch({ hasIdentityNumber: false, ...fields })).statusCode, 409)
  const saved = await patch({ contactName: '演示联系人' })
  assert.equal(saved.json().hasIdentityNumber, true)
  const approved = await app.inject({ method: 'POST', url: url + '/approve' })
  assert.equal(approved.statusCode, 200)
  const profile = (birthDate: string | null) =>
    app.inject({
      method: 'PUT',
      url: '/api/medical/profiles/' + row.id,
      payload: { birthDate, history: '测试', allergies: '', chronic: '', screening: 'unknown' },
    })
  assert.equal((await profile(null)).statusCode, 409)
  assert.equal((await profile('1987-01-04')).statusCode, 409)
  assert.equal((await profile(row.birthDate)).statusCode, 200)
  const list = await app.inject('/api/residents')
  assert.doesNotMatch(list.body, /identity/i)
  for (const response of [
    result,
    saved,
    approved,
    list,
    await app.inject('/api/directory'),
    await app.inject('/api/medical'),
  ]) {
    assert.doesNotMatch(response.body, /990000|"identityNumber"|ciphertext|digest/i)
  }
})

test('V3 尾号保留，补录后加密并查重，重启时检验原密钥', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'community-v4-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.sqlite')
  const key = join(dir, 'identity.key')
  const db = new DatabaseSync(path)
  try {
    for (const script of ['001-initial.sql', '002-medical.sql', '003-community.sql'])
      db.exec(readFileSync(new URL('../server/migrations/' + script, import.meta.url), 'utf8'))
    db.exec(
      "INSERT INTO residents(name,house_id,identity_type,identity_tail) VALUES('旧住户',1,'居民身份证','1234'); PRAGMA user_version=3",
    )
  } finally {
    db.close()
  }
  const app = await asAdmin(createApp(path, key))
  try {
    const old = (await app.inject('/api/directory')).json().residents[0]
    assert.equal(old.identityTail, '1234')
    assert.equal(old.hasIdentityNumber, false)
    const patch = (id: number) =>
      app.inject({ method: 'PATCH', url: '/api/residents/' + id, payload: { identityNumber } })
    const saved = await patch(old.id)
    assert.equal(saved.statusCode, 200)
    assert.equal(saved.json().identityTail, '068X')
    const other = (await register(app, {})).json()
    assert.equal((await patch(other.id)).statusCode, 409)
  } finally {
    await app.close()
  }
  assert.equal(readFileSync(path).includes(identityNumber), false)
  const upgraded = new DatabaseSync(path)
  try {
    assert.equal(upgraded.prepare('PRAGMA user_version').get()?.user_version, migrations.length)
    assert.deepEqual(upgraded.prepare('PRAGMA foreign_key_check').all(), [])
    const record = upgraded
      .prepare(
        'SELECT identity_ciphertext,identity_digest FROM residents WHERE identity_digest IS NOT NULL',
      )
      .get()!
    assert.equal((record.identity_ciphertext as Uint8Array).length, 46)
    assert.equal((record.identity_digest as Uint8Array).length, 32)
    assert.throws(
      () => upgraded.exec("UPDATE residents SET sex='1' WHERE identity_digest IS NOT NULL"),
      /已绑定身份证/,
    )
  } finally {
    upgraded.close()
  }
  const restarted = await asAdmin(createApp(path, key))
  try {
    const duplicate = await register(restarted, { identityNumber: identityNumber.toLowerCase() })
    assert.equal(duplicate.statusCode, 409)
    assert.match(duplicate.json().message, /已登记/)
  } finally {
    await restarted.close()
  }
  const wrong = join(dir, 'wrong.key')
  assert.throws(() => createApp(path, wrong), /密钥丢失/)
  assert.equal(existsSync(wrong), false)
  writeFileSync(wrong, Buffer.alloc(64))
  assert.throws(() => createApp(path, wrong), /不匹配/)
})
