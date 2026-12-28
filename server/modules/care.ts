import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { access } from '../access.ts'
import {
  bedLabel,
  bedTypes,
  beijingDate,
  careLevels,
  paymentMethods,
  roomTypes,
  type Application,
  type Bed,
} from '../../shared/care.ts'
import { transaction as runTransaction } from '../sql.ts'

/** 失败时把状态码交给 Fastify。成功时 asserts 让后续字段类型收窄。 */
function check(condition: unknown, message: string, statusCode = 400): asserts condition {
  if (!condition) throw Object.assign(new Error(message), { statusCode })
}
function body(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value), '需要 JSON 对象')
  return value as Record<string, unknown>
}
function positive(value: unknown, label = '编号') {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value > 0, label + '应为正整数')
  return value
}
function choice<T extends string>(value: unknown, items: readonly T[], label: string): T {
  check(typeof value === 'string' && items.includes(value as T), label + '无效')
  return value as T
}
function text(value: unknown, label: string, required = true, limit = 200) {
  // 可选字段允许完全省略，省略和空串都按空值处理。
  if (!required && (value == null || value === '')) return ''
  check(
    typeof value === 'string' && (!required || value.trim()) && value.trim().length <= limit,
    label + '格式错误或超出长度限制',
  )
  return value.trim()
}
// Date 会把 2 月 31 日换算到 3 月。转回字符串再比较，才能识别无效日期。
function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
function dateField(value: unknown, label: string) {
  check(validDate(value), label + '无效')
  return value
}
// 床位业务按北京时间切换日期，数据库时间戳仍使用 UTC。
const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)

/** 颐养中心床位、申请与照护记录。所有接口由 care 权限保护。 */
export function registerCare(app: FastifyInstance, db: DatabaseSync) {
  const prefix = '/api/care'
  const bedQuery = `SELECT id,center,floor,room,bed_no AS bedNo,bed_type AS bedType,
    room_type AS roomType,care_level AS careLevel,fee_month AS feeMonth,status,
    resident_id AS residentId,admitted_on AS admittedOn,updated_at AS updatedAt
    FROM care_beds`
  const applicationQuery = `SELECT id,resident_id AS residentId,care_level AS careLevel,
    care_need AS careNeed,expected_on AS expectedOn,status,bed_id AS bedId,assessment,
    assessed_by AS assessedBy,assessed_at AS assessedAt,admitted_on AS admittedOn,
    discharged_on AS dischargedOn,payment,created_at AS createdAt,updated_at AS updatedAt
    FROM care_applications`
  const bedById = db.prepare(bedQuery + ' WHERE id=?')
  const applicationById = db.prepare(applicationQuery + ' WHERE id=?')
  const approved = db.prepare("SELECT id FROM residents WHERE id=? AND status='approved'")
  const activeApplication = db.prepare(
    "SELECT id FROM care_applications WHERE resident_id=? AND status IN ('pending','approved','admitted')",
  )
  const reservedByApplication = db.prepare(
    "SELECT id FROM care_applications WHERE bed_id=? AND status IN ('approved','admitted')",
  )

  // 号源、床位和状态在同一写锁中检查并提交，回调必须同步执行。
  const transaction = <T>(operation: () => T) => runTransaction(db, operation)
  function unique(error: unknown) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed: care_beds'))
      throw Object.assign(new Error('该床位已登记'), { statusCode: 409 })
    throw error
  }
  function releaseBed(id: number) {
    check(
      db
        .prepare(
          "UPDATE care_beds SET status='free',resident_id=NULL,admitted_on=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='occupied'",
        )
        .run(id).changes,
      '床位占用状态已变化，请刷新',
      409,
    )
  }

  app.get(prefix, access('care'), () => ({
    today: today(),
    beds: db.prepare(bedQuery + ' ORDER BY floor,room,bed_no,id').all(),
    applications: db.prepare(applicationQuery + ' ORDER BY id DESC').all(),
    records: db
      .prepare(
        `SELECT id,application_id AS applicationId,content,
       recorded_by AS recordedBy,recorded_at AS recordedAt
       FROM care_records ORDER BY id DESC`,
      )
      .all(),
    // 床位匹配需要健康档案中的既往史、过敏史和慢病标签，只返回有申请单的居民。
    profiles: db
      .prepare(
        `SELECT r.id AS residentId,r.birth_date AS birthDate,
       coalesce(p.history,'') AS history,coalesce(p.allergies,'') AS allergies,
       coalesce(p.chronic,'') AS chronic
       FROM residents r LEFT JOIN med_profiles p ON p.resident_id=r.id
       WHERE r.status='approved' AND r.id IN (SELECT resident_id FROM care_applications)`,
      )
      .all(),
  }))

  // 居民只读自己的床位进度，不能复用返回全社区数据的工作台接口。
  app.get(prefix + '/mine', access('signedIn'), (req) => {
    const residentId = req.viewer!.residentId
    check(residentId, '当前账号未绑定居民', 403)
    return {
      today: today(),
      applications: db
        .prepare(applicationQuery + ' WHERE resident_id=? ORDER BY id DESC')
        .all(residentId),
      beds: db
        .prepare(
          bedQuery +
            ` WHERE resident_id=? OR id IN (
           SELECT bed_id FROM care_applications WHERE resident_id=? AND bed_id IS NOT NULL
         ) ORDER BY floor,room,bed_no,id`,
        )
        .all(residentId, residentId)
        // 历史床位可能已由其他居民入住，本人视图不返回他人的 residentId。
        .map((row) => {
          const bed = row as unknown as Bed
          return {
            ...bed,
            residentId: bed.residentId === residentId ? residentId : null,
          }
        }),
      records: db
        .prepare(
          `SELECT id,application_id AS applicationId,content,
         recorded_by AS recordedBy,recorded_at AS recordedAt
         FROM care_records
         WHERE application_id IN (SELECT id FROM care_applications WHERE resident_id=?)
         ORDER BY id DESC`,
        )
        .all(residentId),
    }
  })

  // 照护员只读取在住申请和当前床位，不能访问待评估、已退住或床位管理数据。
  app.get(prefix + '/nurse', access('careRecord'), () => ({
    today: today(),
    applications: db.prepare(applicationQuery + " WHERE status='admitted' ORDER BY id DESC").all(),
    beds: db
      .prepare(
        bedQuery +
          ` WHERE id IN (
         SELECT bed_id FROM care_applications WHERE status='admitted' AND bed_id IS NOT NULL
       ) ORDER BY floor,room,bed_no,id`,
      )
      .all(),
    records: db
      .prepare(
        `SELECT id,application_id AS applicationId,content,
       recorded_by AS recordedBy,recorded_at AS recordedAt
       FROM care_records
       WHERE application_id IN (SELECT id FROM care_applications WHERE status='admitted')
       ORDER BY id DESC`,
      )
      .all(),
  }))

  app.post(prefix + '/applications', access('care'), (req, reply) =>
    transaction(() => {
      const input = body(req.body)
      const residentId = positive(input.residentId, '居民编号')
      check(approved.get(residentId), '请选择已审核入档的居民', 409)
      check(!activeApplication.get(residentId), '该居民已有未办结的床位申请', 409)
      const careLevel = choice(input.careLevel, careLevels, '护理等级')
      const careNeed = text(input.careNeed, '照护需求', true, 200)
      const expectedOn = dateField(input.expectedOn, '期望入住日期')
      check(expectedOn >= today(), '期望入住日期不能早于今天')
      const result = db
        .prepare(
          `INSERT INTO care_applications(resident_id,care_level,care_need,expected_on)
       VALUES(?,?,?,?)`,
        )
        .run(residentId, careLevel, careNeed, expectedOn)
      reply.code(201)
      return { id: Number(result.lastInsertRowid) }
    }),
  )

  // 评估可同时预留一张等级匹配的空床。预留使用条件更新，失败时整笔回滚。
  app.post<{ Params: { id: string } }>(prefix + '/applications/:id/assess', access('care'), (req) =>
    transaction(() => {
      const id = positive(Number(req.params.id))
      const row = applicationById.get(id) as unknown as Application | undefined
      check(row, '未找到床位申请', 404)
      check(row.status === 'pending', '该申请已经评估，请刷新', 409)
      const input = body(req.body)
      check(typeof input.approved === 'boolean', '请选择评估结论')
      const careLevel = choice(input.careLevel, careLevels, '护理等级')
      const assessment = text(input.assessment, '评估结论', true, 500)
      const bedId = input.bedId == null ? null : positive(input.bedId, '床位编号')
      check(input.approved || bedId === null, '未通过的申请不能分配床位')
      if (input.approved && bedId !== null) {
        const bed = bedById.get(bedId) as unknown as Bed | undefined
        check(bed, '床位不存在', 404)
        check(bed.status === 'free', '该床位当前不可分配', 409)
        check(bed.careLevel === careLevel, '床位护理等级与评估等级不一致', 409)
        check(
          db
            .prepare(
              "UPDATE care_beds SET status='reserved',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='free'",
            )
            .run(bedId).changes,
          '该床位已被占用，请刷新',
          409,
        )
      }
      check(
        db
          .prepare(
            `UPDATE care_applications SET status=?,care_level=?,assessment=?,
         assessed_by=?,assessed_at=CURRENT_TIMESTAMP,bed_id=?,updated_at=CURRENT_TIMESTAMP
         WHERE id=? AND status='pending'`,
          )
          .run(
            input.approved ? 'approved' : 'rejected',
            careLevel,
            assessment,
            req.viewer!.displayName,
            input.approved ? bedId : null,
            id,
          ).changes,
        '申请状态已变化，请刷新',
        409,
      )
      return { id }
    }),
  )

  // 将已评估的申请退回待评估，并释放预留床位，便于修改评估结论后重办。
  app.post<{ Params: { id: string } }>(
    prefix + '/applications/:id/withdraw',
    access('care'),
    (req) =>
      transaction(() => {
        const id = positive(Number(req.params.id))
        const row = applicationById.get(id) as unknown as Application | undefined
        check(row, '未找到床位申请', 404)
        check(row.status === 'approved', '仅评估通过的申请可以退回', 409)
        if (row.bedId !== null)
          check(
            db
              .prepare(
                "UPDATE care_beds SET status='free',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='reserved'",
              )
              .run(row.bedId).changes,
            '预留床位状态已变化，请刷新',
            409,
          )
        check(
          db
            .prepare(
              `UPDATE care_applications SET status='pending',assessment=NULL,assessed_by=NULL,
         assessed_at=NULL,bed_id=NULL,updated_at=CURRENT_TIMESTAMP
         WHERE id=? AND status='approved'`,
            )
            .run(id).changes,
          '申请状态已变化，请刷新',
          409,
        )
        return { id }
      }),
  )

  app.post<{ Params: { id: string } }>(prefix + '/applications/:id/admit', access('care'), (req) =>
    transaction(() => {
      const id = positive(Number(req.params.id))
      const row = applicationById.get(id) as unknown as Application | undefined
      check(row, '未找到床位申请', 404)
      check(row.status === 'approved', '仅评估通过的申请可以办理入住', 409)
      check(approved.get(row.residentId), '该居民档案已不可用', 409)
      const input = body(req.body)
      const bedId = positive(input.bedId ?? row.bedId, '床位编号')
      const admittedOn = dateField(input.admittedOn, '入住日期')
      const current = today()
      check(admittedOn <= current, '入住日期不能晚于今天')
      check(admittedOn >= beijingDate(row.createdAt), '入住日期不能早于申请提交日期')
      const payment = choice(input.payment, paymentMethods, '缴费方式')
      const bed = bedById.get(bedId) as unknown as Bed | undefined
      check(bed, '床位不存在', 404)
      check(bed.careLevel === row.careLevel, '床位护理等级与申请等级不一致', 409)
      check(
        bed.status === 'free' || (bed.status === 'reserved' && row.bedId === bedId),
        '该床位已被预留或占用',
        409,
      )
      if (row.bedId !== null && row.bedId !== bedId)
        check(
          db
            .prepare(
              "UPDATE care_beds SET status='free',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='reserved'",
            )
            .run(row.bedId).changes,
          '原预留床位状态已变化，请刷新',
          409,
        )
      check(
        db
          .prepare(
            `UPDATE care_beds SET status='occupied',resident_id=?,admitted_on=?,
         updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('free','reserved')`,
          )
          .run(row.residentId, admittedOn, bedId).changes,
        '该床位已被占用，请刷新',
        409,
      )
      check(
        db
          .prepare(
            `UPDATE care_applications SET status='admitted',bed_id=?,admitted_on=?,
         payment=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='approved'`,
          )
          .run(bedId, admittedOn, payment, id).changes,
        '申请状态已变化，请刷新',
        409,
      )
      db.prepare('INSERT INTO care_records(application_id,content,recorded_by) VALUES(?,?,?)').run(
        id,
        '办理入住：' + bedLabel(bed) + ' · ' + payment,
        req.viewer!.displayName,
      )
      return { id }
    }),
  )

  app.post<{ Params: { id: string } }>(
    prefix + '/applications/:id/transfer',
    access('care'),
    (req) =>
      transaction(() => {
        const id = positive(Number(req.params.id))
        const row = applicationById.get(id) as unknown as Application | undefined
        check(row, '未找到床位申请', 404)
        check(row.status === 'admitted', '仅已入住的申请可以转床', 409)
        const oldBedId = positive(row.bedId, '原床位编号')
        const input = body(req.body)
        const bedId = positive(input.bedId, '目标床位编号')
        const transferOn = today()
        check(bedId !== oldBedId, '目标床位不能与原床位相同')
        const bed = bedById.get(bedId) as unknown as Bed | undefined
        check(bed, '床位不存在', 404)
        check(bed.status === 'free', '目标床位当前不可用', 409)
        check(bed.careLevel === row.careLevel, '目标床位护理等级与申请等级不一致', 409)
        const oldBed = bedById.get(oldBedId) as unknown as Bed | undefined
        check(oldBed, '原床位不存在', 404)
        const note = text(input.note, '转床说明', false, 300)
        const summary = '转床：' + bedLabel(oldBed) + ' → ' + bedLabel(bed)
        const content = note ? summary + '。' + note : summary
        check([...content].length <= 500, '转床说明过长')
        releaseBed(oldBedId)
        check(
          db
            .prepare(
              `UPDATE care_beds SET status='occupied',resident_id=?,admitted_on=?,
         updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='free'`,
            )
            .run(row.residentId, transferOn, bedId).changes,
          '目标床位已被占用，请刷新',
          409,
        )
        check(
          db
            .prepare(
              `UPDATE care_applications SET bed_id=?,updated_at=CURRENT_TIMESTAMP
         WHERE id=? AND status='admitted'`,
            )
            .run(bedId, id).changes,
          '申请状态已变化，请刷新',
          409,
        )
        db.prepare(
          'INSERT INTO care_records(application_id,content,recorded_by) VALUES(?,?,?)',
        ).run(id, content, req.viewer!.displayName)
        return { id }
      }),
  )

  app.post<{ Params: { id: string } }>(
    prefix + '/applications/:id/discharge',
    access('care'),
    (req) =>
      transaction(() => {
        const id = positive(Number(req.params.id))
        const row = applicationById.get(id) as unknown as Application | undefined
        check(row, '未找到床位申请', 404)
        check(row.status === 'admitted', '仅已入住的申请可以退住', 409)
        const bedId = positive(row.bedId, '床位编号')
        const bed = bedById.get(bedId) as unknown as Bed | undefined
        check(bed, '床位不存在', 404)
        const input = body(req.body)
        const dischargedOn = dateField(input.dischargedOn, '退住日期')
        const current = today()
        check(dischargedOn <= current, '退住日期不能晚于今天')
        const firstAdmittedOn = String(row.admittedOn)
        const startOn =
          bed.admittedOn && bed.admittedOn > firstAdmittedOn ? bed.admittedOn : firstAdmittedOn
        check(dischargedOn >= startOn, '退住日期不能早于当前床位入住日期')
        const note = text(input.note, '退住说明', false, 497)
        const content = note ? '退住：' + note : '退住：' + dischargedOn
        releaseBed(bedId)
        check(
          db
            .prepare(
              `UPDATE care_applications SET status='discharged',discharged_on=?,
         updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='admitted'`,
            )
            .run(dischargedOn, id).changes,
          '申请状态已变化，请刷新',
          409,
        )
        db.prepare(
          'INSERT INTO care_records(application_id,content,recorded_by) VALUES(?,?,?)',
        ).run(id, content, req.viewer!.displayName)
        return { id }
      }),
  )

  app.post<{ Params: { id: string } }>(
    prefix + '/applications/:id/records',
    access('careRecord'),
    (req, reply) =>
      transaction(() => {
        const id = positive(Number(req.params.id))
        const row = applicationById.get(id) as unknown as Application | undefined
        check(row, '未找到床位申请', 404)
        check(row.status === 'admitted', '仅已入住的申请可以记录照护', 409)
        const content = text(body(req.body).content, '照护记录', true, 500)
        const result = db
          .prepare('INSERT INTO care_records(application_id,content,recorded_by) VALUES(?,?,?)')
          .run(id, content, req.viewer!.displayName)
        reply.code(201)
        return { id: Number(result.lastInsertRowid) }
      }),
  )

  app.post(prefix + '/beds', access('care'), (req, reply) =>
    transaction(() => {
      const input = body(req.body)
      const center = text(input.center, '颐养中心', true, 50)
      const floor = positive(input.floor, '楼层')
      check(floor <= 99, '楼层无效')
      const room = text(input.room, '房间号', true, 20)
      const bedNo = text(input.bedNo, '床号', true, 10)
      const bedType = choice(input.bedType, bedTypes, '床位类型')
      const roomType = choice(input.roomType, roomTypes, '房间类型')
      const careLevel = choice(input.careLevel, careLevels, '护理等级')
      const feeMonth = input.feeMonth
      check(
        typeof feeMonth === 'number' &&
          Number.isFinite(feeMonth) &&
          feeMonth > 0 &&
          feeMonth <= 100000,
        '月收费无效',
      )
      check(
        !db
          .prepare('SELECT id FROM care_beds WHERE center=? AND floor=? AND room=? AND bed_no=?')
          .get(center, floor, room, bedNo),
        '该床位已登记',
        409,
      )
      const id = (() => {
        try {
          return db
            .prepare(
              `INSERT INTO care_beds(center,floor,room,bed_no,bed_type,room_type,care_level,fee_month)
         VALUES(?,?,?,?,?,?,?,?)`,
            )
            .run(center, floor, room, bedNo, bedType, roomType, careLevel, feeMonth).lastInsertRowid
        } catch (error) {
          unique(error)
        }
      })()
      reply.code(201)
      return { id: Number(id) }
    }),
  )

  // 只允许在空闲与维修之间切换。占用和预留床位必须通过入住、退住或评估流程处理。
  app.post<{ Params: { id: string } }>(prefix + '/beds/:id/status', access('care'), (req) =>
    transaction(() => {
      const id = positive(Number(req.params.id))
      const row = bedById.get(id) as unknown as Bed | undefined
      check(row, '床位不存在', 404)
      check(
        row.status === 'free' || row.status === 'maintenance',
        '占用或预留床位不能直接修改状态',
        409,
      )
      const status = choice(body(req.body).status, ['free', 'maintenance'] as const, '床位状态')
      if (status === 'maintenance')
        check(!reservedByApplication.get(id), '该床位仍被申请单引用，不能停用', 409)
      check(
        db
          .prepare(
            `UPDATE care_beds SET status=?,updated_at=CURRENT_TIMESTAMP
         WHERE id=? AND status IN ('free','maintenance')`,
          )
          .run(status, id).changes,
        '床位状态已变化，请刷新',
        409,
      )
      return { id }
    }),
  )
}
