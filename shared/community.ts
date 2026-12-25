/** 住宅独立建档，同一套住宅可以关联多位居民。 */
export interface House {
  /** 住宅编号，居民登记时用它作为 houseId。 */
  id: number
  /** 由楼栋、单元和房号组成的完整地址，在住宅表中唯一。 */
  address: string
}

/** 医生名录中的一条记录。挂号时按科室筛选，再用医生编号提交预约。 */
export interface Doctor {
  /** 医生编号，挂号时用它作为 doctorId。 */
  id: number
  /** 医生姓名，允许重名。 */
  name: string
  /** 所属科室，供门诊按科室筛选医生。 */
  department: string
}

/** 新登记只提交姓名和住宅编号。审核状态和登记时间由服务端生成。 */
export interface Registration {
  /** 居民姓名。服务端去掉首尾空白后，要求长度为 1 至 32。 */
  name: string
  /** 对应 houses.id，地址变更时只需维护住宅表。 */
  houseId: number
}

/** 查询返回的居民档案。extends 表示沿用登记时的 name 和 houseId 两个字段。 */
export interface Resident extends Registration {
  /** 各业务模块共用的居民编号。页面上的 R0001 对应数字 1。 */
  id: number
  /** 通过 houseId 关联查询得到的住宅地址。 */
  address: string
  /** 新登记为 pending（待审核），审核通过后变为 approved（已入档）。 */
  status: 'pending' | 'approved'
  /** 首次登记的 UTC 时间，审核通过时保持不变。 */
  createdAt: string
}

/** 管理端一次加载的基础名录，供各页面共用。 */
export interface Directory {
  /** 登记表单可选的住宅列表。 */
  houses: House[]
  /** 医生名录与社区医疗共用的医生列表。 */
  doctors: Doctor[]
  /** 同时包含待审核和已入档居民，办理业务时只允许选择 approved 记录。 */
  residents: Resident[]
}
