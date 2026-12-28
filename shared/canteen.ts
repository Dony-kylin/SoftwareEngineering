/** 社区食堂模块前后端共享的类型、枚举与禁忌核对规则。 */

export type MealPeriod = 'breakfast' | 'lunch' | 'dinner'
export type DineType = 'dine_in' | 'self_pickup' | 'delivery'
export type DietRequirement = 'regular' | 'low_salt' | 'low_sugar' | 'soft' | 'liquid'
export type CanteenStatus =
  | 'pending'
  | 'preparing'
  | 'ready'
  | 'delivering'
  | 'completed'
  | 'cancelled'
export type CheckResult = 'passed' | 'confirmed'
export type PayMethod = 'offline' | 'balance'
export type WalletTxnType = 'recharge' | 'payment' | 'refund'

/** 菜单中的一个套餐（菜品与套餐在课程项目中共用一张表）。 */
export interface Dish {
  id: number
  /** 套餐编号，例如 SET-L-012。 */
  code: string
  name: string
  periods: MealPeriod[]
  /** 以分为单位，避免浮点误差。 */
  priceCents: number
  contents: string
  dietTags: DietRequirement[]
  /** 本套餐含有的食物过敏原关键词，例如“花生”“鱼”。 */
  allergenKeywords: string[]
  /** 本套餐需要提示的慢病人群关键词，例如“糖尿病”“高血压”。 */
  chronicWarnings: string[]
  dailyLimit: number
  active: boolean
}

export interface CanteenConflict {
  kind: 'allergy' | 'chronic'
  keyword: string
  message: string
}

/** 食堂端代登记时可选的在档老人，附带用于下单核对的健康标签。 */
export interface CanteenResident {
  id: number
  name: string
  /** 展示用档案编号，例如 ELD-2026-00001。 */
  code: string
  allergies: string
  chronic: string
}

export interface CanteenOrder {
  id: number
  /** 展示用订单号，例如 MEAL-20261124-0312。 */
  orderNo: string
  residentId: number
  residentName?: string
  /** 展示用档案编号 ELD-YYYY-序号。 */
  residentCode?: string
  dishId: number
  dishName?: string
  dishCode?: string
  contents?: string
  quantity: number
  mealDate: string
  period: MealPeriod
  dineType: DineType
  address: string
  expectedTime: string
  dietRequirement: DietRequirement
  /** 下单时命中的禁忌提示快照。 */
  conflicts: CanteenConflict[]
  /** passed 表示无冲突；confirmed 表示有冲突但居民已确认提交。 */
  checkResult: CheckResult
  confirmed: boolean
  status: CanteenStatus
  pickupCode: string
  deliveryPerson: string
  score: number | null
  review: string
  reviewedAt: string | null
  verifiedAt: string | null
  /** 成交金额（分）与支付/退款状态快照。 */
  amountCents: number
  payMethod: PayMethod
  paid: boolean
  refunded: boolean
  /** 履约各环节时间戳（UTC 文本），用于进度时间线。 */
  preparedAt: string | null
  readyAt: string | null
  deliveredAt: string | null
  createdAt: string
}

export interface CanteenStats {
  date: string
  total: number
  dineIn: number
  selfPickup: number
  delivery: number
  completed: number
  cancelled: number
  /** 已完成订单占有订单（不含取消）的比例，0–100。 */
  completionRate: number
  /** 已完成订单的营收，单位分。 */
  revenueCents: number
  avgScore: number | null
  pending: number
  /** 履约准时率：有期望时间且已核销/签收的订单中，实际完成不晚于期望时间的比例；无样本为 null。 */
  onTimeRate: number | null
  /** 超时完成，或超过期望时间仍未完成的非取消订单数。 */
  exceptionCount: number
  /** 准时完成订单数。 */
  onTimeCount: number
  /** 纳入准时率统计的已完成订单数。 */
  onTimeTotal: number
}

export interface CanteenAccount {
  balanceCents: number
}

export interface CanteenTransaction {
  id: number
  orderId: number | null
  type: WalletTxnType
  amountCents: number
  balanceAfterCents: number
  note: string
  createdAt: string
}

/** GET /api/canteen 按角色返回不同数据范围。 */
export interface CanteenData {
  today: string
  dishes: Dish[]
  /** 食堂管理端：全部订单。 */
  orders?: CanteenOrder[]
  /** 食堂管理端：可代登记的在档老人名录。 */
  residents?: CanteenResident[]
  /** 居民端：仅本人订单。 */
  myOrders?: CanteenOrder[]
  /** 居民端：本人过敏史与慢病标签，用于页面预览。 */
  profile?: { allergies: string; chronic: string }
  /** 居民端：模拟钱包余额与最近流水。 */
  account?: CanteenAccount
  transactions?: CanteenTransaction[]
  stats?: CanteenStats
}

export interface CreateOrderInput {
  /** 食堂管理员代登记时指定老人；居民下单由后端强制取本人 id。 */
  residentId?: number
  dishId: number
  quantity: number
  mealDate: string
  period: MealPeriod
  dineType: DineType
  address?: string
  expectedTime?: string
  dietRequirement: DietRequirement
  /** 命中冲突后，居民二次确认时传 true。 */
  confirm?: boolean
  /** offline 为到店支付/记账（默认），balance 为余额即时支付。 */
  payMethod?: PayMethod
}

export const periodNames: Record<MealPeriod, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
}
export const dineNames: Record<DineType, string> = {
  dine_in: '堂食',
  self_pickup: '自取',
  delivery: '配送',
}
export const dietNames: Record<DietRequirement, string> = {
  regular: '常规',
  low_salt: '低盐',
  low_sugar: '低糖',
  soft: '软食',
  liquid: '流食',
}
export const statusNames: Record<CanteenStatus, string> = {
  pending: '待备餐',
  preparing: '备餐中',
  ready: '待取餐',
  delivering: '配送中',
  completed: '已完成',
  cancelled: '已取消',
}
export const payMethodNames: Record<PayMethod, string> = {
  offline: '到店支付',
  balance: '余额支付',
}
export const txnTypeNames: Record<WalletTxnType, string> = {
  recharge: '充值',
  payment: '消费',
  refund: '退款',
}

/** 数据库用逗号分隔保存标签，兼容中文顿号、分号和斜杠。 */
export function splitTags(value: string | null | undefined): string[] {
  return (value ?? '')
    .split(/[,，、;；/\/\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

/**
 * 按关键词把套餐风险标签与健康档案文本做包含匹配。
 * 健康档案是医生填写的自由文本，因此只匹配套餐显式配置的食物/慢病关键词，
 * 不把“青霉素”等非食物过敏误判为食堂冲突。最终结论以后端下单校验为准。
 */
export function detectConflicts(
  dish: Pick<Dish, 'allergenKeywords' | 'chronicWarnings'>,
  profile: { allergies?: string | null; chronic?: string | null } | null | undefined,
): CanteenConflict[] {
  const allergies = (profile?.allergies ?? '').replace(/\s+/g, '')
  const chronic = (profile?.chronic ?? '').replace(/\s+/g, '')
  const conflicts: CanteenConflict[] = []
  for (const keyword of dish.allergenKeywords) {
    const key = keyword.replace(/\s+/g, '')
    if (key && allergies.includes(key)) {
      conflicts.push({
        kind: 'allergy',
        keyword,
        message: `本套餐含有“${keyword}”，与健康档案过敏史相关，请确认是否仍要下单。`,
      })
    }
  }
  for (const keyword of dish.chronicWarnings) {
    const key = keyword.replace(/\s+/g, '')
    if (key && chronic.includes(key)) {
      conflicts.push({
        kind: 'chronic',
        keyword,
        message: `本套餐对“${keyword}”人群可能不适合，与慢病标签相关，请确认后再提交。`,
      })
    }
  }
  return conflicts
}
