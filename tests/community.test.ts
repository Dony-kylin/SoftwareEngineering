import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asAdmin } from './client.ts'
import { createApp } from '../server/app.ts'
import type { Directory, Resident } from '../shared/community.ts'

test('健康检查与基础名录', async (t) => {
  const app = await asAdmin(createApp(':memory:'))
  t.after(() => app.close())
  assert.deepEqual((await app.inject('/api/health')).json(), { ok: true })
  const data = (await app.inject('/api/directory')).json<Directory>()
  assert.ok(data.doctors.length && data.houses.length && data.residents.length)
  for (const r of data.residents) {
    assert.equal(data.houses.find((h) => h.id === r.houseId)?.address, r.address)
  }
})

test('拒绝空姓名、超长姓名和无效住宅', async (t) => {
  const app = await asAdmin(createApp(':memory:'))
  t.after(() => app.close())
  for (const payload of [
    { name: ' ', houseId: 1 },
    { name: '李'.repeat(33), houseId: 1 },
    { name: '测试', houseId: 999 },
    { name: '测试', houseId: '1' },
  ]) {
    const result = await app.inject({ method: 'POST', url: '/api/residents', payload })
    assert.equal(result.statusCode, 400)
  }
})

test('先登记再审核，业务列表只返回已通过的档案', async (t) => {
  const app = await asAdmin(createApp(':memory:'))
  t.after(() => app.close())
  const result = await app.inject({
    method: 'POST',
    url: '/api/residents',
    payload: { name: ' 测试居民 ', houseId: 1, status: 'approved' },
  })
  assert.equal(result.statusCode, 201)
  const resident = result.json<Resident>()
  assert.equal(resident.name, '测试居民')
  assert.equal(resident.status, 'pending')
  const listed = async () =>
    (await app.inject('/api/residents')).json<Resident[]>().some((row) => row.id === resident.id)
  assert.equal(await listed(), false)
  const approve = (id: number) =>
    app.inject({ method: 'POST', url: '/api/residents/' + id + '/approve' })
  assert.equal((await approve(99999)).statusCode, 404)
  assert.equal((await approve(resident.id)).statusCode, 200)
  assert.equal(await listed(), true)
  assert.equal((await approve(resident.id)).statusCode, 409)
})

test('重启保留新档案且不重复写入初始数据', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'community-'))
  const path = join(dir, 'test.sqlite')
  const key = join(dir, 'identity.key')
  let app = await asAdmin(createApp(path, key))
  try {
    const list = async () => (await app.inject('/api/directory')).json<Directory>().residents
    const count = (await list()).length
    const response = await app.inject({
      method: 'POST',
      url: '/api/residents',
      payload: { name: '存储测试', houseId: 2 },
    })
    assert.equal(response.statusCode, 201)
    await app.close()
    app = await asAdmin(createApp(path, key))
    const rows = await list()
    assert.equal(rows.length, count + 1)
    assert.equal(rows[0].name, '存储测试')
  } finally {
    await app.close()
    rmSync(dir, { recursive: true })
  }
})
