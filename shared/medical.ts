/** 北京时间当天开放现场号，后续可预约日期分上午和下午。 */
export type Period = '现场' | '上午' | '下午'

/** 人工录入的接种禁忌核验结果。未核验和存在禁忌都会阻止预约。 */
export type Screening = 'unknown' | 'clear' | 'blocked'

/** 居民补录的健康资料。历次门诊和接种记录通过预约关联，不重复存入这里。 */
export interface Profile {
  /** 对应居民表的主键，每位居民最多一份健康资料。 */
  residentId: number
  /** YYYY-MM-DD。允许稍后补录，预约疫苗时必须已填写。 */
  birthDate: string | null
  /** 既往史，与单次问诊记录的现病史 presentIllness 分开保存。 */
  history: string
  /** 过敏史。空字符串表示尚未填写。 */
  allergies: string
  /** 慢病标签，当前按文本保存。 */
  chronic: string
  /** 档案级别的人工核验结果，系统不会从过敏史自动推断。 */
  screening: Screening
}

/** 药品与疫苗共用的库存字段。两类物品各自编号，查询时还要区分类型。 */
export interface Stock {
  id: number
  name: string
  /** 当前可用数量。已预约的疫苗在预约时就扣除，取消时退回。 */
  stock: number
}

/** 模拟年龄范围以接种当日的周岁计算，包含上下限。 */
export interface Vaccine extends Stock {
  minAge: number
  maxAge: number
}

/** 药名和规格共同区分库存条目，同名不同规格分别计数。 */
export interface Drug extends Stock {
  spec: string
}

/** 门诊与接种共用预约接口。doctorId 和 vaccineId 必须恰好有一项为非空。 */
export interface BookingInput {
  residentId: number
  doctorId: number | null
  vaccineId: number | null
  /** 预约日期采用 YYYY-MM-DD，属于服务端返回的可预约日期。 */
  day: string
  period: Period
}

/** 预约成功后取得编号。门诊和接种共用状态，done 分别表示已归档和已接种。 */
export interface Booking extends BookingInput {
  id: number
  status: 'booked' | 'cancelled' | 'done'
  /** 取消或完成时写入的 UTC 时间，待处理时为 null。 */
  finishedAt: string | null
}

/** 一条处方明细。药名和规格从药品目录读取，同次问诊中每种药品只出现一次。 */
export interface Prescription {
  drugId: number
  /** 按所选规格计算的出库数量，必须为正整数。 */
  quantity: number
  /** 医生填写的用法用量，按原文保存在处方明细中。 */
  instructions: string
}

/** 接诊时提交的内容，居民和医生身份由挂号记录确定。 */
export interface Consultation {
  /** 主诉，记录居民此次就诊的主要原因。 */
  complaint: string
  /** 现病史，记录本次症状的发生和变化过程。 */
  presentIllness: string
  /** 本次问诊的诊断记录。 */
  diagnosis: string
  /** 处理意见，可在不开具处方时单独记录。 */
  plan: string
  /** 仅生成复诊提醒，不自动占用号源。 */
  revisitDate: string | null
  /** 未开处方时传空数组，病历仍可正常归档。 */
  drugs: Prescription[]
}

/** 已归档病历与挂号记录一一对应，使用 bookingId 查询处方和复核状态。 */
export interface Visit extends Consultation {
  bookingId: number
  /** 有处方且此字段为 null 时，病历进入待复核队列。 */
  pharmacist: string | null
}

/** GET /api/medical 返回的工作台数据。姓名、科室等基础信息来自 Directory。 */
export interface MedicalData {
  /** 使用服务端的北京时间日期，避免浏览器所在时区影响时段判断。 */
  today: string
  /** 从今天开始、按时间顺序排列的七个可预约日期。 */
  days: string[]
  usage: (Omit<BookingInput, 'residentId'> & { used: number })[]
  profiles: Profile[]
  /** 居民只收到本人处方引用的药名和规格。 */
  drugs: (Omit<Drug, 'stock'> & { stock?: number })[]
  vaccines: Vaccine[]
  bookings: Booking[]
  /** 药房仅收到处方和复核状态，临床字段不返回。 */
  visits: (Pick<Visit, 'bookingId' | 'pharmacist' | 'drugs'> & Partial<Consultation>)[]
}

/** 每位医生或每种疫苗在单个日期、单个时段内的号源上限。 */
export const capacity = 2

/** 前后端共用时段规则。日期是否在预约窗口内由服务端单独校验。 */
export function periods(day: string, today: string): Period[] {
  return day === today ? ['现场'] : ['上午', '下午']
}

/** 生成展示用凭证号。门诊用 MZ，疫苗用 YM，调用接口时仍传数字 id。 */
export function ticket(b: Booking) {
  return (b.vaccineId ? 'YM' : 'MZ') + String(b.id).padStart(5, '0')
}

/** 将数据库核验状态转换为页面使用的中文标签。 */
export const screeningNames = { unknown: '未核验', clear: '已核验，无禁忌', blocked: '存在禁忌' }
