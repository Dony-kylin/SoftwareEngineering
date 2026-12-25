import { access } from '../access.ts'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { capacity, periods, type Period } from '../../shared/medical.ts'

/** 失败时将 HTTP 状态码交给 Fastify，成功时 asserts 让 TypeScript 缩小后续变量的类型范围。 */
function check(condition: unknown, message: string, statusCode = 400): asserts condition {
  if (!condition) throw Object.assign(new Error(message), { statusCode })
}

// 网络请求在运行时可能包含任意值，先验证对象形态，再由各接口校验具体字段。
function body(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value), '需要 JSON 对象')
  return value as Record<string, unknown>
}
function positive(value: unknown) {
  check(
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0,
    '编号或数量应为正整数',
  )
  return value
}
function field(value: unknown, label: string, required = true, limit = 500) {
  check(
    typeof value === 'string' && (!required || value.trim()) && value.trim().length <= limit,
    label + '格式错误或超出长度限制',
  )
  return value.trim()
}

// Date 可能把 2 月 31 日自动换算到 3 月。转回字符串再比较，才能识别这种无效日期。
function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
// 预约日按北京时间切换，数据库时间戳仍使用 UTC。
function days() {
  const now = Date.now() + 8 * 3600000
  return Array.from({ length: 7 }, (_, i) =>
    new Date(now + i * 86400000).toISOString().slice(0, 10),
  )
}

/** 注册医疗接口。居民身份和审核状态以基础表为准，医疗记录通过编号关联。 */
export function registerMedical(app: FastifyInstance, db: DatabaseSync) {
  const prefix = '/api/medical'
  const resident = db.prepare("SELECT id FROM residents WHERE id=? AND status='approved'")
  // 跨服务检查同一居民的时间冲突，已完成的记录仍占用原时段。
  const active = db.prepare(
    "SELECT id FROM med_bookings WHERE resident_id=? AND day=? AND period=? AND status<>'cancelled'",
  )
  const bookings = `SELECT id,resident_id AS residentId,doctor_id AS doctorId,vaccine_id AS vaccineId,
 day,period,status,finished_at AS finishedAt FROM med_bookings`
  // 尚未补录病史时也能读取基础档案中的出生日期，禁忌核验保持“未知”。
  const profiles = `SELECT r.id AS residentId,r.birth_date AS birthDate,
   coalesce(p.history,'') AS history,coalesce(p.allergies,'') AS allergies,
   coalesce(p.chronic,'') AS chronic,coalesce(p.screening,'unknown') AS screening
   FROM residents r LEFT JOIN med_profiles p ON p.resident_id=r.id WHERE r.status='approved'`

  function approved(id: number) {
    check(resident.get(id), '请选择已审核入档的居民', 409)
  }
  // 号源、库存、归档和状态在同一写锁中检查并提交。
  // 回调必须同步执行。若传入异步函数，COMMIT 会早于异步操作完成。
  function transaction<T>(operation: () => T) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = operation()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  /** 预约和到站登记都要读取最新档案，防止两次操作之间核验结果发生变化。 */
  function verifyVaccine(residentId: number, vaccineId: number, day: string) {
    const vaccine = db.prepare('SELECT min_age,max_age FROM med_vaccines WHERE id=?').get(vaccineId)
    check(vaccine, '疫苗不存在', 404)
    const profile = db.prepare(profiles + ' AND r.id=?').get(residentId)
    const birth = profile?.birthDate
    check(typeof birth === 'string', '请先在健康档案中补充出生日期', 409)
    // 按预约日计算周岁。当年的生日还没到时，年份差需减一。
    const age =
      Number(day.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(day.slice(5) < birth.slice(5))
    check(
      age >= Number(vaccine.min_age) && age <= Number(vaccine.max_age),
      '不符合该示例疫苗的年龄范围',
      409,
    )
    check(profile?.screening === 'clear', '接种禁忌未核验通过，请检查健康档案', 409)
  }

  app.get(prefix, access('medical'), (req) => {
    const user = req.viewer!
    const self = user.role === 'resident',
      doctor = user.role === 'doctor',
      pharmacy = user.role === 'pharmacy'
    check(user.role === 'admin' || self || doctor || pharmacy, '当前角色没有医疗数据范围', 403)
    const dates = days()
    // 所有明细共用同一个预约范围，接种由社区医生共同办理。
    const scope = self
      ? ' WHERE resident_id=?'
      : doctor
        ? ' WHERE doctor_id=? OR vaccine_id IS NOT NULL'
        : pharmacy
          ? ` WHERE id IN (SELECT v.booking_id FROM med_visits v JOIN med_prescriptions p
        ON p.booking_id=v.booking_id WHERE v.pharmacist IS NULL)`
          : ''
    const params = self ? [user.residentId] : doctor ? [user.doctorId] : []
    const allowed = ' WHERE booking_id IN (SELECT id FROM med_bookings' + scope + ')'
    const rx = db
      .prepare(
        'SELECT booking_id,drug_id AS drugId,quantity,instructions FROM med_prescriptions' +
          allowed,
      )
      .all(...params)
    const records = db
      .prepare(
        'SELECT booking_id AS bookingId,pharmacist' +
          (pharmacy
            ? ''
            : ',complaint,present_illness AS presentIllness,diagnosis,plan,revisit_date AS revisitDate') +
          ' FROM med_visits' +
          allowed +
          ' ORDER BY booking_id DESC',
      )
      .all(...params)
    // 按挂号编号归集处方明细，避免为每份病历单独查库。无处方的病历返回空数组。
    const byVisit = new Map<number, typeof rx>()
    for (const item of rx) {
      const key = Number(item.booking_id)
      if (!byVisit.has(key)) byVisit.set(key, [])
      byVisit
        .get(key)!
        .push({ drugId: item.drugId, quantity: item.quantity, instructions: item.instructions })
    }
    return {
      today: dates[0],
      days: dates,
      drugs: self
        ? db
            .prepare(
              'SELECT id,name,spec FROM med_drugs WHERE id IN (SELECT drug_id FROM med_prescriptions' +
                allowed +
                ')',
            )
            .all(...params)
        : db.prepare('SELECT * FROM med_drugs ORDER BY id').all(),
      vaccines: db
        .prepare(
          'SELECT id,name,min_age AS minAge,max_age AS maxAge,stock FROM med_vaccines ORDER BY id',
        )
        .all(),
      // 用汇总数计算余号，居民无需读取其他人的预约明细。
      usage: db
        .prepare(
          `SELECT doctor_id AS doctorId,vaccine_id AS vaccineId,day,period,count(*) AS used
        FROM med_bookings WHERE status<>'cancelled' AND day>=? GROUP BY doctor_id,vaccine_id,day,period`,
        )
        .all(dates[0]),
      bookings: db.prepare(bookings + scope + ' ORDER BY id DESC').all(...params),
      profiles: pharmacy
        ? []
        : self
          ? db.prepare(profiles + ' AND r.id=?').all(user.residentId)
          : db.prepare(profiles).all(),
      visits: records.map((row) => ({ ...row, drugs: byVisit.get(Number(row.bookingId)) ?? [] })),
    }
  })

  // 此处的 id 是居民编号。首次保存时创建档案，随后更新同一行。
  app.put(prefix + '/profiles/:id', access('clinical'), (req) => {
    const id = positive(Number(body(req.params).id))
    approved(id)
    const { birthDate, screening, history, allergies, chronic } = body(req.body)
    check(
      birthDate === null ||
        (validDate(birthDate) && birthDate >= '1900-01-01' && birthDate <= days()[0]),
      '出生日期无效',
    )
    check(
      screening === 'unknown' || screening === 'clear' || screening === 'blocked',
      '请核实接种禁忌',
    )
    return transaction(() => {
      // 居民绑定身份证后，仍可编辑健康资料，但不能借此改写或清空生日。
      check(
        !db
          .prepare(
            'SELECT id FROM residents WHERE id=? AND identity_digest IS NOT NULL AND birth_date IS NOT ?',
          )
          .get(id, birthDate),
        '已绑定身份证，不能修改出生日期',
        409,
      )
      // 保留旧版医疗表单的出生日期入口，但统一写回居民主表。
      const changed = db
        .prepare(
          `UPDATE residents SET birth_date=?, updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND (? IS NULL OR moved_in IS NULL OR moved_in>=?)`,
        )
        .run(birthDate, id, birthDate, birthDate)
      check(changed.changes, '出生日期不能晚于入住日期')
      db.prepare(
        `INSERT INTO med_profiles(resident_id,history,allergies,chronic,screening)
   VALUES(?,?,?,?,?) ON CONFLICT(resident_id) DO UPDATE SET
   history=excluded.history, allergies=excluded.allergies,
   chronic=excluded.chronic, screening=excluded.screening,updated_at=CURRENT_TIMESTAMP`,
      ).run(
        id,
        field(history, '既往史', false),
        field(allergies, '过敏史', false),
        field(chronic, '慢病标签', false),
        screening,
      )
      return { id }
    })
  })

  app.post(prefix + '/bookings', access('booking'), (req, reply) =>
    transaction(() => {
      const input = body(req.body)
      const residentId = positive(input.residentId)
      check(
        req.viewer!.role === 'admin' || req.viewer!.residentId === residentId,
        '只能为本人预约',
        403,
      )
      approved(residentId)
      const doctorId = input.doctorId == null ? null : positive(input.doctorId)
      const vaccineId = input.vaccineId == null ? null : positive(input.vaccineId)
      check(Boolean(doctorId) !== Boolean(vaccineId), '请选择一位医生或一种疫苗')
      const { day, period } = input
      const dates = days()
      check(
        typeof day === 'string' &&
          dates.includes(day) &&
          typeof period === 'string' &&
          periods(day, dates[0]).includes(period as Period),
        '预约日期或时段无效，请刷新',
      )
      check(!active.get(residentId, day, period), '该居民在此时段已有预约', 409)
      // 每位医生或每种疫苗独立计数。两个外键必有一个为 NULL，SQLite 用 IS 匹配空值。
      const used = db
        .prepare(
          `SELECT count(*) AS n FROM med_bookings WHERE day=? AND period=? AND
    doctor_id IS ? AND vaccine_id IS ? AND status<>'cancelled'`,
        )
        .get(day, period, doctorId, vaccineId)
      check(Number(used?.n) < capacity, '该时段已约满', 409)
      if (doctorId)
        check(db.prepare('SELECT id FROM doctors WHERE id=?').get(doctorId), '医生不存在', 404)
      if (vaccineId) {
        verifyVaccine(residentId, vaccineId, day)
        check(
          !db
            .prepare(
              "SELECT id FROM med_bookings WHERE resident_id=? AND vaccine_id=? AND status='booked'",
            )
            .get(residentId, vaccineId),
          '已有同种疫苗待接种',
          409,
        )
        // 用一次条件更新完成库存检查和预留。后续写入预约失败时，事务会退回库存。
        check(
          db.prepare('UPDATE med_vaccines SET stock=stock-1 WHERE id=? AND stock>0').run(vaccineId)
            .changes,
          '疫苗库存不足',
          409,
        )
      }
      const { lastInsertRowid: id } = db
        .prepare(
          'INSERT INTO med_bookings(resident_id,doctor_id,vaccine_id,day,period) VALUES(?,?,?,?,?)',
        )
        .run(residentId, doctorId, vaccineId, day, period)
      reply.code(201)
      return { id }
    }),
  )

  /** 取消、接种和接诊共用此检查，已办结的预约不能再次扣减或退还库存。 */
  function pending(id: number) {
    const row = db.prepare(bookings + ' WHERE id=?').get(id)
    check(row, '未找到预约', 404)
    check(row.status === 'booked', '该预约已处理，请刷新', 409)
    return row
  }
  const finish = db.prepare(
    'UPDATE med_bookings SET status=?,finished_at=CURRENT_TIMESTAMP WHERE id=?',
  )
  app.post(prefix + '/bookings/:id/cancel', access('booking'), (req) =>
    transaction(() => {
      const id = positive(Number(body(req.params).id))
      check(
        req.viewer!.role === 'admin' ||
          db
            .prepare('SELECT id FROM med_bookings WHERE id=? AND resident_id=?')
            .get(id, req.viewer!.residentId),
        '只能取消本人预约',
        403,
      )
      const row = pending(id)
      if (row.vaccineId)
        db.prepare('UPDATE med_vaccines SET stock=stock+1 WHERE id=?').run(row.vaccineId)
      finish.run('cancelled', id)
      return { id }
    }),
  )

  // 预约时已经预留一份疫苗，此处只登记完成状态和时间。
  app.post(prefix + '/bookings/:id/vaccinate', access('clinical'), (req) =>
    transaction(() => {
      const id = positive(Number(body(req.params).id))
      const row = pending(id)
      check(row.vaccineId, '该预约不是疫苗预约')
      check(row.day === days()[0], '仅能登记当日接种', 409)
      approved(Number(row.residentId))
      verifyVaccine(Number(row.residentId), Number(row.vaccineId), row.day)
      finish.run('done', id)
      return { id }
    }),
  )

  app.post(prefix + '/bookings/:id/visit', access('clinical'), (req) =>
    transaction(() => {
      const id = positive(Number(body(req.params).id))
      check(
        req.viewer!.role === 'admin' ||
          db
            .prepare('SELECT id FROM med_bookings WHERE id=? AND doctor_id=?')
            .get(id, req.viewer!.doctorId),
        '只能接诊本人名下的挂号',
        403,
      )
      const row = pending(id)
      check(row.doctorId, '该预约不是门诊挂号')
      const today = days()[0]
      check(row.day === today, '仅能接诊当日挂号', 409)
      approved(Number(row.residentId))
      const { complaint, presentIllness, diagnosis, plan, revisitDate, drugs } = body(req.body)
      check(
        revisitDate === null || (validDate(revisitDate) && revisitDate > today),
        '复诊日必须晚于今天',
      )
      check(Array.isArray(drugs) && drugs.length <= 10, '单次处方最多 10 种药品')
      db.prepare(
        `INSERT INTO med_visits(booking_id,complaint,present_illness,diagnosis,plan,revisit_date)
    VALUES (?,?,?,?,?,?)`,
      ).run(
        id,
        field(complaint, '主诉'),
        field(presentIllness, '现病史'),
        field(diagnosis, '诊断'),
        field(plan, '处理意见'),
        revisitDate,
      )
      // 每种药品只能有一行。任一明细失败时，已写入的病历和之前的扣库操作都会回滚。
      const seen = new Set<number>()
      for (const line of drugs) {
        const item = body(line)
        const drugId = positive(item.drugId),
          quantity = positive(item.quantity)
        check(!seen.has(drugId), '处方药品重复，请合并数量')
        seen.add(drugId)
        check(
          db
            .prepare('UPDATE med_drugs SET stock=stock-? WHERE id=? AND stock>=?')
            .run(quantity, drugId, quantity).changes,
          '药品未登记或库存不足',
          409,
        )
        db.prepare('INSERT INTO med_prescriptions VALUES(?,?,?,?)').run(
          id,
          drugId,
          quantity,
          field(item.instructions, '用法用量', true, 120),
        )
      }
      finish.run('done', id)
      return { id }
    }),
  )

  // 只允许复核有明细且尚未签名的处方，防止重复提交覆盖已有签名。
  app.post(prefix + '/bookings/:id/review', access('pharmacy'), (req) => {
    const id = positive(Number(body(req.params).id))
    const signer = req.viewer!.displayName
    const result = db
      .prepare(
        `UPDATE med_visits SET pharmacist=? WHERE booking_id=? AND pharmacist IS NULL
   AND EXISTS(SELECT 1 FROM med_prescriptions WHERE booking_id=?)`,
      )
      .run(signer, id, id)
    check(result.changes, '没有待复核的处方', 409)
    return { id }
  })

  app.post(prefix + '/stock', access('pharmacy'), (req) =>
    transaction(() => {
      const { kind, id, quantity, name, spec } = body(req.body)
      const n = positive(quantity)
      check(n <= 10000, '单次入库最多 10000')
      // 新药登记依靠药名和规格的联合唯一约束去重。给现有药品或疫苗补货时使用编号。
      if (kind === 'drug' && id === null) {
        const result = db
          .prepare('INSERT OR IGNORE INTO med_drugs(name,spec,stock) VALUES(?,?,?)')
          .run(field(name, '药名', true, 50), field(spec, '规格', true, 50), n)
        check(result.changes, '该药品和规格已存在，请直接补货', 409)
        return { id: result.lastInsertRowid }
      }
      check(kind === 'drug' || kind === 'vaccine', '库存类型无效')
      const sql =
        kind === 'drug'
          ? 'UPDATE med_drugs SET stock=stock+? WHERE id=?'
          : 'UPDATE med_vaccines SET stock=stock+? WHERE id=?'
      check(db.prepare(sql).run(n, positive(id)).changes, '库存条目不存在', 404)
      return { id }
    }),
  )
}
