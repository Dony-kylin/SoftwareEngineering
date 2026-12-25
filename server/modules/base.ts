import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { Registration } from '../../shared/community.ts'
import { residentDetails } from './resident-details.ts'

export function registerBase(app: FastifyInstance, db: DatabaseSync) {
  // 住宅地址始终取自 houses。SQL 别名与前端 Resident 的字段保持一致。
  const summary = `SELECT r.id, r.name, r.house_id AS houseId, h.address,
    r.status, r.created_at AS createdAt`
  const join = ' FROM residents r JOIN houses h ON r.house_id = h.id'
  const query =
    summary +
    `, r.sex,r.birth_date AS birthDate,r.registration_type AS registrationType,
    r.identity_type AS identityType,r.identity_tail AS identityTail,r.mobile,
    r.contact_name AS contactName,r.contact_mobile AS contactMobile,r.moved_in AS movedIn,
    r.head_id AS headId,r.relationship,r.approved_at AS approvedAt,r.updated_at AS updatedAt` +
    join
  const byId = db.prepare(query + ' WHERE r.id = ?')
  const house = db.prepare('SELECT id FROM houses WHERE id = ?')
  const insert = db.prepare(`INSERT INTO residents
    (name,house_id,sex,birth_date,registration_type,identity_type,identity_tail,mobile,
    contact_name,contact_mobile,moved_in,head_id,relationship)
    VALUES ($name,$houseId,$sex,$birthDate,$registrationType,$identityType,$identityTail,$mobile,
    $contactName,$contactMobile,$movedIn,$headId,$relationship)`)
  const update = db.prepare(`UPDATE residents SET sex=$sex,birth_date=$birthDate,
    registration_type=$registrationType,identity_type=$identityType,identity_tail=$identityTail,
    mobile=$mobile,contact_name=$contactName,contact_mobile=$contactMobile,moved_in=$movedIn,
    head_id=$headId,relationship=$relationship,updated_at=CURRENT_TIMESTAMP WHERE id=$id`)
  // 将审核前置条件写进 UPDATE。两个请求同时审核时，只有第一个请求能修改这行。
  const approve = db.prepare(
    "UPDATE residents SET status = 'approved',approved_at=CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'",
  )

  // 管理端联调视图，包含待审记录。
  app.get('/api/directory', () => ({
    houses: db
      .prepare(
        `SELECT id,address,community,grid,estate,building,unit,room,floor,
      area_m2 AS areaM2,use_type AS useType FROM houses ORDER BY id`,
      )
      .all(),
    doctors: db
      .prepare('SELECT id,name,department,institution,title,specialty FROM doctors ORDER BY id')
      .all(),
    residents: db.prepare(query + ' ORDER BY r.id DESC').all(),
  }))

  // 供业务模块选择已生效档案。
  app.get('/api/residents', () =>
    db.prepare(summary + join + " WHERE r.status = 'approved' ORDER BY r.id DESC").all(),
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
    const details = residentDetails(db, { ...request.body }, houseId)
    const { lastInsertRowid } = insert.run({ name: name.trim(), houseId, ...details })
    return reply.code(201).send(byId.get(lastInsertRowid))
  })

  // 管理员补录不改变原来的审核状态、姓名、住宅和业务关联。
  app.patch<{ Params: { id: string } }>('/api/residents/:id', (request, reply) => {
    const id = Number(request.params.id)
    const row = Number.isSafeInteger(id) && byId.get(id)
    if (!row) return reply.code(404).send({ message: '未找到该居民' })
    const input = request.body
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return reply.code(400).send({ message: '请提交补充资料' })
    const details = residentDetails(db, { ...row, ...input }, Number(row.houseId), id)
    update.run({ id, ...details })
    return byId.get(id)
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
