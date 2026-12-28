/** 住宅独立建档，同一套住宅可以关联多位居民。 */
export interface House {
  /** 住宅编号，居民登记时用它作为 houseId。 */
  id: number
  /** 由楼栋、单元和房号组成的完整地址，在住宅表中唯一。 */
  address: string
  /** 社区与小区分开记录。旧版无法拆分的地址保留原文，新字段可空。 */
  community: string | null
  grid: string | null
  estate: string | null
  building: string | null
  unit: string | null
  room: string | null
  floor: number | null
  areaM2: number | null
  useType: string | null
}

/** 医生名录中的一条记录。挂号时按科室筛选，再用医生编号提交预约。 */
export interface Doctor {
  /** 医生编号，挂号时用它作为 doctorId。 */
  id: number
  /** 医生姓名，允许重名。 */
  name: string
  /** 所属科室，供门诊按科室筛选医生。 */
  department: string
  institution: string | null
  title: string | null
  specialty: string | null
}

export const sexNames = { '0': '未知', '1': '男', '2': '女', '9': '未说明' } as const
export const registrationTypes = ['户籍', '非户籍'] as const
export const identityTypes = ['居民身份证', '护照', '其他'] as const
export const relationships = ['户主', '配偶', '子女', '父母', '其他'] as const

/** 名录仅返回手机号掩码和证件尾号，完整身份证号只能通过写入请求提交。 */
export interface ResidentDetails {
  sex: keyof typeof sexNames
  birthDate: string | null
  registrationType: (typeof registrationTypes)[number] | null
  identityType: (typeof identityTypes)[number] | null
  identityTail: string | null
  mobile: string | null
  contactName: string | null
  contactMobile: string | null
  movedIn: string | null
  /** 仅家庭成员填写户主的居民编号。户主本人和未绑定家庭的居民都留空。 */
  headId: number | null
  relationship: (typeof relationships)[number] | null
}

/** 兼容早期只传姓名和住宅编号的登记请求。审核状态和登记时间由服务端生成。 */
export type ResidentInput = Partial<ResidentDetails> & { identityNumber?: string }
export interface Registration extends ResidentInput {
  /** 居民姓名。服务端去掉首尾空白后，要求长度为 1 至 32。 */
  name: string
  /** 对应 houses.id，地址变更时只需维护住宅表。 */
  houseId: number
}

/** 跨模块选人时仅使用基础摘要，不返回联系人和证件信息。 */
export interface ResidentSummary extends Pick<Registration, 'name' | 'houseId'> {
  /** 各业务模块共用的居民编号。页面上的 R0001 对应数字 1。 */
  id: number
  /** 通过 houseId 关联查询得到的住宅地址。 */
  address: string
  /** 新登记为 pending（待审核），审核通过后变为 approved（已入档）。 */
  status: 'pending' | 'approved'
  /** 首次登记的 UTC 时间，审核通过时保持不变。 */
  createdAt: string
}

export interface Resident extends ResidentSummary, ResidentDetails {
  /** 是否已保存完整号码，仅表示已录入，不表示通过实名认证。 */
  hasIdentityNumber: boolean
  approvedAt: string | null
  updatedAt: string | null
}

export function houseLabel(h: House) {
  return [h.estate, h.address].filter(Boolean).join(' · ')
}

/** 管理端一次加载的基础名录，供各页面共用。 */
export interface Directory {
  scope: 'full'
  /** 登记表单可选的住宅列表。 */
  houses: House[]
  /** 医生名录与社区医疗共用的医生列表。 */
  doctors: Doctor[]
  /** 同时包含待审核和已入档居民，办理业务时只允许选择 approved 记录。 */
  residents: Resident[]
}

/** 业务工作台只依赖选人必需字段，药房不会收到生日和证件信息。颐养床位另需年龄。 */
export type ServiceResident = Pick<Resident, 'id' | 'name' | 'status'> & {
  hasIdentityNumber?: boolean
  sex?: ResidentDetails['sex']
  birthDate?: string | null
}
export type ScopedDirectory =
  | Directory
  | {
      scope: 'limited'
      houses: House[]
      doctors: Doctor[]
      residents: ServiceResident[]
    }
