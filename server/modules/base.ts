import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { Registration } from '../../shared/community.ts'

export function registerBase(app: FastifyInstance, db: DatabaseSync) {
  // 住宅地址始终取自 houses。SQL 别名与前端 Resident 的字段保持一致。
  const query = `SELECT r.id, r.name, r.house_id AS houseId, h.address,
    r.status, r.created_at AS createdAt
    FROM residents r JOIN houses h ON r.house_id = h.id`
  const byId = db.prepare(query + ' WHERE r.id = ?')
  const house = db.prepare('SELECT id FROM houses WHERE id = ?')
  const insert = db.prepare('INSERT INTO residents (name, house_id) VALUES (?, ?)')
  // 将审核前置条件写进 UPDATE。两个请求同时审核时，只有第一个请求能修改这行。
  const approve = db.prepare(
    "UPDATE residents SET status = 'approved' WHERE id = ? AND status = 'pending'",
  )

  // 管理端联调视图，包含待审记录。
  app.get('/api/directory', () => ({
    houses: db.prepare('SELECT id, address FROM houses ORDER BY id').all(),
    doctors: db.prepare('SELECT id, name, department FROM doctors ORDER BY id').all(),
    residents: db.prepare(query + ' ORDER BY r.id DESC').all(),
  }))

  // 供业务模块选择已生效档案。
  app.get('/api/residents', () =>
    db.prepare(query + " WHERE r.status = 'approved' ORDER BY r.id DESC").all(),
  )

  app.post<{ Body: Registration }>('/api/residents', (request, reply) => {
    const { name, houseId } = request.body ?? {}
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 32) {
      return reply.code(400).send({ message: '姓名需为 1 至 32 个字符' })
    }
    if (!Number.isSafeInteger(houseId) || !house.get(houseId)) {
      return reply.code(400).send({ message: '请选择已登记的住宅' })
    }
    // 只写入登记字段。即使请求携带 status，数据库仍按默认值 pending 建档。
    const { lastInsertRowid } = insert.run(name.trim(), houseId)
    return reply.code(201).send(byId.get(lastInsertRowid))
  })

  app.post<{ Params: { id: string } }>('/api/residents/:id/approve', (request, reply) => {
    const id = Number(request.params.id)
    if (!Number.isSafeInteger(id) || id < 1 || !byId.get(id)) {
      return reply.code(404).send({ message: '未找到该居民' })
    }
    if (approve.run(id).changes === 0) {
      return reply.code(409).send({ message: '该档案已经审核，请刷新列表' })
    }
    return byId.get(id)
  })
}
