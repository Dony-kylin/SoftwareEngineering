import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { Viewer } from '../../shared/access.ts'
import type { Registration } from '../../shared/community.ts'
import { residentDetails } from './resident-details.ts'
import { parseIdentity } from '../../shared/identity.ts'
import type { identityStore } from '../identity.ts'
import { access } from '../access.ts'

function publicRow(row: Record<string, unknown>) {
  return { ...row, hasIdentityNumber: Boolean(row.hasIdentityNumber) }
}
function reject(message: string, statusCode = 400): never {
  throw Object.assign(new Error(message), { statusCode })
}

// 以唯一索引为准，避免并发登记时先查再写造成重复。
function write<T>(save: () => T) {
  try {
    return save()
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('UNIQUE constraint failed: residents.identity_digest')
    )
      reject('该身份证号已登记，请勿重复建档', 409)
    throw error
  }
}

export function registerBase(
  app: FastifyInstance,
  db: DatabaseSync,
  protect: ReturnType<typeof identityStore>,
) {
  // 住宅地址始终取自 houses。SQL 别名与前端 Resident 的字段保持一致。
  const summary = `SELECT r.id, r.name, r.house_id AS houseId, h.address,
    r.status, r.created_at AS createdAt`
  const join = ' FROM residents r JOIN houses h ON r.house_id = h.id'
  const query =
    summary +
    `, r.sex,r.birth_date AS birthDate,r.registration_type AS registrationType,
    r.identity_type AS identityType,r.identity_tail AS identityTail,r.mobile,
    r.identity_digest IS NOT NULL AS hasIdentityNumber,
    r.contact_name AS contactName,r.contact_mobile AS contactMobile,r.moved_in AS movedIn,
    r.head_id AS headId,r.relationship,r.approved_at AS approvedAt,r.updated_at AS updatedAt` +
    join
  const byId = db.prepare(query + ' WHERE r.id = ?')
  const house = db.prepare('SELECT id FROM houses WHERE id = ?')
  const insert = db.prepare(`INSERT INTO residents
    (name,house_id,sex,birth_date,registration_type,identity_type,identity_tail,mobile,
    contact_name,contact_mobile,moved_in,head_id,relationship,identity_ciphertext,identity_digest)
    VALUES ($name,$houseId,$sex,$birthDate,$registrationType,$identityType,$identityTail,$mobile,
    $contactName,$contactMobile,$movedIn,$headId,$relationship,$ciphertext,$digest)`)
  const update = db.prepare(`UPDATE residents SET sex=$sex,birth_date=$birthDate,
    registration_type=$registrationType,identity_type=$identityType,identity_tail=$identityTail,
    mobile=$mobile,contact_name=$contactName,contact_mobile=$contactMobile,moved_in=$movedIn,
    head_id=$headId,relationship=$relationship,updated_at=CURRENT_TIMESTAMP,
    identity_ciphertext=coalesce($ciphertext,identity_ciphertext),
    identity_digest=coalesce($digest,identity_digest) WHERE id=$id`)
  // 将审核前置条件写进 UPDATE。两个请求同时审核时，只有第一个请求能修改这行。
  const approve = db.prepare(
    "UPDATE residents SET status = 'approved',approved_at=CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending'",
  )

  // 只从数据库读取绑定状态。原始号码不进入返回对象，也不传给 SQL。
  function prepareDetails(
    input: Record<string, unknown>,
    houseId: number,
    old?: Record<string, unknown>,
  ) {
    const fields = { ...old, ...input }
    const id = old ? Number(old.id) : undefined
    if (input.identityNumber !== undefined) {
      if (old?.hasIdentityNumber) reject('该档案已绑定身份证，不能重复绑定', 409)
      if (typeof input.identityNumber !== 'string') reject('身份证号须为字符串')
      const parsed = parseIdentity(input.identityNumber)
      if ('error' in parsed) reject(parsed.error)
      if (fields.identityType != null && fields.identityType !== '居民身份证')
        reject('请将证件类型设为居民身份证')
      if (
        fields.sex != null &&
        fields.sex !== '0' &&
        fields.sex !== '9' &&
        fields.sex !== parsed.sex
      )
        reject('性别与身份证号不符')
      if (
        fields.birthDate != null &&
        fields.birthDate !== '' &&
        fields.birthDate !== parsed.birthDate
      )
        reject('出生日期与身份证号不符')
      const details = residentDetails(
        db,
        {
          ...fields,
          identityType: '居民身份证',
          identityTail: parsed.number.slice(-4),
          sex: parsed.sex,
          birthDate: parsed.birthDate,
        },
        houseId,
        id,
      )
      return { ...details, ...protect(parsed.number) }
    }
    const details = residentDetails(db, fields, houseId, id)
    if (
      old?.hasIdentityNumber &&
      (details.identityType !== old.identityType ||
        details.identityTail !== old.identityTail ||
        details.sex !== old.sex ||
        details.birthDate !== old.birthDate)
    )
      reject('已绑定身份证，不能单独修改证件、性别或出生日期', 409)
    return { ...details, ciphertext: null, digest: null }
  }

  // 非管理端只给出本次业务所需的档案范围，不让前端接收整份名录再过滤。
  function scopedResidents(user: Viewer): Record<string, unknown>[] {
    if (user.role === 'resident') {
      const row = byId.get(user.residentId)
      return row?.status === 'approved' ? [publicRow(row)] : []
    }
    if (user.role === 'doctor')
      return db
        .prepare(
          `SELECT id,name,status,identity_digest IS NOT NULL AS hasIdentityNumber
       FROM residents WHERE status='approved' ORDER BY id`,
        )
        .all()
        .map(publicRow)
    if (user.role === 'pharmacy')
      return db
        .prepare(
          `SELECT DISTINCT r.id,r.name,r.status FROM residents r
       JOIN med_bookings b ON r.id=b.resident_id JOIN med_visits v ON b.id=v.booking_id
       JOIN med_prescriptions p ON v.booking_id=p.booking_id WHERE v.pharmacist IS NULL`,
        )
        .all()
    // 颐养床位按护理等级匹配床位，需要出生日期计算年龄，但不返回联系方式与证件信息。
    if (user.role === 'care')
      return db
        .prepare(
          `SELECT id,name,status,birth_date AS birthDate
       FROM residents WHERE status='approved' ORDER BY id`,
        )
        .all()
        .map(publicRow)
    // 颐养照护员只读取在住居民，姓名用于照护记录页面。
    if (user.role === 'nurse')
      return db
        .prepare(
          `SELECT r.id,r.name,r.status,r.birth_date AS birthDate
       FROM residents r
       WHERE r.status='approved'
         AND r.id IN (SELECT resident_id FROM care_applications WHERE status='admitted')
       ORDER BY r.id`,
        )
        .all()
        .map(publicRow)
    return []
  }
  app.get('/api/directory', access('signedIn'), (req) => {
    const user = req.viewer!
    const doctors = db
      .prepare('SELECT id,name,department,institution,title,specialty FROM doctors ORDER BY id')
      .all()
    if (!user.permissions.includes('directory'))
      return {
        scope: 'limited',
        houses: [],
        doctors: user.permissions.includes('medical') ? doctors : [],
        residents: scopedResidents(user),
      }
    return {
      scope: 'full',
      houses: db
        .prepare(
          `SELECT id,address,community,grid,estate,building,unit,room,floor,
      area_m2 AS areaM2,use_type AS useType FROM houses ORDER BY id`,
        )
        .all(),
      doctors,
      residents: db
        .prepare(query + ' ORDER BY r.id DESC')
        .all()
        .map(publicRow),
    }
  })

  // 供业务模块选择已生效档案。
  app.get('/api/residents', access('signedIn'), (req) => {
    const user = req.viewer!
    if (user.permissions.includes('directory'))
      return db.prepare(summary + join + " WHERE r.status = 'approved' ORDER BY r.id DESC").all()
    return scopedResidents(user).map(({ id, name, status }) => ({ id, name, status }))
  })

  app.post<{ Body: Registration }>('/api/residents', access('directory'), (request, reply) => {
    const { name, houseId } = request.body ?? {}
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 32) {
      return reply.code(400).send({ message: '姓名需为 1 至 32 个字符' })
    }
    if (!Number.isSafeInteger(houseId) || !house.get(houseId)) {
      return reply.code(400).send({ message: '请选择已登记的住宅' })
    }
    // 只写入登记字段。即使请求携带 status，数据库仍按默认值 pending 建档。
    const details = prepareDetails({ ...request.body }, houseId)
    const { lastInsertRowid } = write(() => insert.run({ name: name.trim(), houseId, ...details }))
    return reply.code(201).send(publicRow(byId.get(lastInsertRowid)!))
  })

  // 管理员补录不改变原来的审核状态、姓名、住宅和业务关联。
  app.patch<{ Params: { id: string } }>(
    '/api/residents/:id',
    access('directory'),
    (request, reply) => {
      const id = Number(request.params.id)
      const row = Number.isSafeInteger(id) && byId.get(id)
      if (!row) return reply.code(404).send({ message: '未找到该居民' })
      const input = request.body
      if (!input || typeof input !== 'object' || Array.isArray(input))
        return reply.code(400).send({ message: '请提交补充资料' })
      const details = prepareDetails({ ...input }, Number(row.houseId), row)
      write(() => update.run({ id, ...details }))
      return publicRow(byId.get(id)!)
    },
  )

  app.post<{ Params: { id: string } }>(
    '/api/residents/:id/approve',
    access('directory'),
    (request, reply) => {
      const id = Number(request.params.id)
      if (!Number.isSafeInteger(id) || id < 1 || !byId.get(id)) {
        return reply.code(404).send({ message: '未找到该居民' })
      }
      if (approve.run(id).changes === 0) {
        return reply.code(409).send({ message: '该档案已经审核，请刷新列表' })
      }
      return publicRow(byId.get(id)!)
    },
  )
}
