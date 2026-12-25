import type { DatabaseSync } from 'node:sqlite'
import {
  identityTypes,
  registrationTypes,
  relationships,
  sexNames,
} from '../../shared/community.ts'

function requireField(ok: unknown, message: string): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode: 400 })
}
function optional(value: unknown, label: string, limit = 32) {
  if (value == null || value === '') return null
  requireField(typeof value === 'string' && value.trim().length <= limit, label + '格式错误')
  return value.trim() || null
}
function choice(value: unknown, items: readonly string[], label: string) {
  const result = optional(value, label)
  requireField(!result || items.includes(result), label + '选项无效')
  return result
}
// 接受完整的演示手机号或从界面回填的掩码。只把掩码传入 SQL。
function maskMobile(value: unknown) {
  const phone = optional(value, '手机号码')
  if (!phone) return null
  requireField(/^1[3-9]\d(?:\d{4}|\*{4})\d{4}$/.test(phone), '请输入 11 位演示手机号')
  return phone.slice(0, 3) + '****' + phone.slice(-4)
}
function pastDate(value: unknown, label: string) {
  const day = optional(value, label)
  if (!day) return null
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  const parsed = new Date(day + 'T00:00:00Z')
  requireField(
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
      day >= '1900-01-01' &&
      day <= today &&
      Number.isFinite(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === day,
    label + '无效',
  )
  return day
}

/** 只允许写入补充资料字段，忽略客户端传入的审核状态、编号和时间。 */
export function residentDetails(
  db: DatabaseSync,
  raw: Record<string, unknown>,
  houseId: number,
  id?: number,
) {
  const birthDate = pastDate(raw.birthDate, '出生日期')
  const movedIn = pastDate(raw.movedIn, '入住日期')
  requireField(!birthDate || !movedIn || birthDate <= movedIn, '入住日期不能早于出生日期')
  const identityType = choice(raw.identityType, identityTypes, '证件类型')
  const identityTail = optional(raw.identityTail, '证件尾号', 4)?.toUpperCase() ?? null
  if (identityTail) {
    requireField(identityType, '请先选择证件类型')
    const pattern = identityType === '居民身份证' ? /^\d{3}[0-9X]$/ : /^[0-9A-Z]{4}$/
    requireField(pattern.test(identityTail), '请仅填写证件末四位')
  }
  const contactName = optional(raw.contactName, '联系人姓名')
  const contactMobile = maskMobile(raw.contactMobile)
  requireField(!contactMobile || contactName, '请填写联系人姓名')
  const relationship = choice(raw.relationship, relationships, '与户主关系')
  const headId = raw.headId ?? null
  if (relationship && relationship !== '户主') {
    requireField(
      typeof headId === 'number' &&
        Number.isSafeInteger(headId) &&
        headId !== id &&
        db
          .prepare(
            "SELECT id FROM residents WHERE id=? AND house_id=? AND relationship='户主' AND status='approved'",
          )
          .get(headId, houseId),
      '请选择同一住宅内已入档的户主',
    )
  } else requireField(headId === null, '户主本人或未绑定家庭时请勿指定户主编号')
  if (id && relationship !== '户主') {
    requireField(
      !db.prepare('SELECT id FROM residents WHERE head_id=?').get(id),
      '请先调整已关联的家庭成员',
    )
  }
  return {
    sex: choice(raw.sex, Object.keys(sexNames), '性别') ?? '0',
    birthDate,
    movedIn,
    registrationType: choice(raw.registrationType, registrationTypes, '常住类型'),
    identityType,
    identityTail,
    mobile: maskMobile(raw.mobile),
    contactName,
    contactMobile,
    headId,
    relationship,
  }
}
