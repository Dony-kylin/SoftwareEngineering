/** 床位使用状态，与纸质《颐养中心床位信息登记表》保持一致。 */
export const bedStatusNames = {
  free: '空闲',
  occupied: '占用',
  reserved: '预约',
  maintenance: '维修',
} as const
export type BedStatus = keyof typeof bedStatusNames

/** 申请单状态。待评估、评估通过、已入住、已退住、未通过。 */
export const applicationStatusNames = {
  pending: '待评估',
  approved: '评估通过',
  admitted: '已入住',
  discharged: '已退住',
  rejected: '未通过',
} as const
export type ApplicationStatus = keyof typeof applicationStatusNames

/** 护理等级按案例纸质表使用一级、二级、三级，分配床位时要求完全匹配。 */
export const careLevels = ['一级', '二级', '三级'] as const
export type CareLevel = (typeof careLevels)[number]
export const bedTypes = ['自理', '半自理', '失能', '特护'] as const
export type BedType = (typeof bedTypes)[number]
export const roomTypes = ['单人间', '双人间', '多人间'] as const
export type RoomType = (typeof roomTypes)[number]
export const paymentMethods = ['月付', '季付', '年付'] as const
export type PaymentMethod = (typeof paymentMethods)[number]

/** 床位主数据。入住居民通过 residentId 关联居民档案，不重复保存姓名。 */
export interface Bed {
  id: number
  center: string
  floor: number
  room: string
  bedNo: string
  bedType: BedType
  roomType: RoomType
  careLevel: CareLevel
  /** 每月收费标准，单位元。 */
  feeMonth: number
  status: BedStatus
  /** 当前在住居民，仅占用状态有值。 */
  residentId: number | null
  admittedOn: string | null
  updatedAt: string
}

/** 一张床位申请贯穿评估、分配、入住和退住，退住后保留历史。 */
export interface Application {
  id: number
  residentId: number
  /** 护理等级评估后可调整，分配床位时与床位等级比较。 */
  careLevel: CareLevel
  careNeed: string
  expectedOn: string
  status: ApplicationStatus
  /** 评估通过后可预留床位，入住时正式占用。 */
  bedId: number | null
  assessment: string | null
  assessedBy: string | null
  assessedAt: string | null
  admittedOn: string | null
  dischargedOn: string | null
  payment: PaymentMethod | null
  createdAt: string
  updatedAt: string
}

/** 日常照护、转床和退住说明，按申请单归档。 */
export interface CareRecord {
  id: number
  applicationId: number
  content: string
  /** 记录人使用当前登录账号的显示姓名。 */
  recordedBy: string
  recordedAt: string
}

/** 颐养中心可读取的健康档案字段，不包含接种禁忌等与床位无关的数据。 */
export interface CareProfile {
  residentId: number
  birthDate: string | null
  history: string
  allergies: string
  chronic: string
}

/** GET /api/care 返回的床位工作台数据。居民姓名和年龄来自基础名录。 */
export interface CareData {
  /** 服务端北京时间日期，用于年龄和入住日期校验。 */
  today: string
  beds: Bed[]
  applications: Application[]
  records: CareRecord[]
  profiles: CareProfile[]
}

/** 居民本人只读的床位进度，仅包含本人申请、关联床位和记录。 */
export interface CareSelfData {
  today: string
  applications: Application[]
  beds: Bed[]
  records: CareRecord[]
}

/** 颐养照护员工作台，只返回在住申请、当前床位和记录。 */
export interface CareNurseData {
  today: string
  applications: Application[]
  beds: Bed[]
  records: CareRecord[]
}

/** 页面展示用床位编号。数据库主键从 1 开始，格式如 B-001。 */
export function bedCode(bed: Pick<Bed, 'id'>) {
  return 'B-' + String(bed.id).padStart(3, '0')
}

/** 床位完整位置，页面和照护记录共用。 */
export function bedLabel(bed: Pick<Bed, 'id' | 'floor' | 'room' | 'bedNo'>) {
  return bedCode(bed) + ' · ' + bed.floor + ' 层 ' + bed.room + ' 室 ' + bed.bedNo + ' 床'
}

/** SQLite 的 CURRENT_TIMESTAMP 是 UTC 文本，统一换算成北京时间展示。 */
function parseTimestamp(value: string) {
  const normalized = value.includes('T') ? value : value.replace(' ', 'T')
  return new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : normalized + 'Z')
}

/** 将数据库 UTC 时间格式化为北京时间日期，格式 YYYY-MM-DD。 */
export function beijingDate(value: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(parseTimestamp(value))
}

/** 将数据库 UTC 时间格式化为北京时间分钟，格式 YYYY-MM-DD HH:mm。 */
export function beijingDateTime(value: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(parseTimestamp(value))
}

/** 申请编号按北京时间提交年份和主键生成，页面上的 BED-2026-0001 不对应独立字段。 */
export function applicationCode(row: Pick<Application, 'id' | 'createdAt'>) {
  return 'BED-' + beijingDate(row.createdAt).slice(0, 4) + '-' + String(row.id).padStart(4, '0')
}

/** 按北京时间当天计算周岁。没有出生日期时返回 null，页面显示为“—”。 */
export function ageAt(birthDate: string | null | undefined, today: string) {
  if (!birthDate) return null
  const age =
    Number(today.slice(0, 4)) -
    Number(birthDate.slice(0, 4)) -
    Number(today.slice(5) < birthDate.slice(5))
  return age >= 0 ? age : null
}
