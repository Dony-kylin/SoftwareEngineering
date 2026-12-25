import type { Booking, MedicalData, Period } from '../../../shared/medical.ts'
import { capacity } from '../../../shared/medical.ts'
import { request } from '../../api.ts'

/** 用 type 区分弹窗操作，并限定各自需要的参数。resourceId 随预约类型指向医生或疫苗。 */
export type Action =
  | { type: '预约挂号' | '疫苗预约'; resourceId: number }
  | { type: '编辑健康档案' }
  | { type: '接诊' | '取消预约' | '登记接种' | '门诊病历' | '接种凭证' | '挂号凭证'; row: Booking }
  | { type: '登记药品' | '补货'; kind: 'drug' | 'vaccine'; id: number | null }

/** 页面根据上次加载的数据估算余号。只有取消才释放号源，最终结果以服务端事务为准。 */
export function remaining(
  data: MedicalData,
  vaccine: boolean,
  id: number,
  day: string,
  period: Period,
) {
  return (
    capacity -
    data.bookings.filter(
      (b) =>
        b.status !== 'cancelled' &&
        b.day === day &&
        b.period === period &&
        (vaccine ? b.vaccineId : b.doctorId) === id,
    ).length
  )
}

export const loadMedical = () => request<MedicalData>('medical')

/** 写入成功后只返回记录编号，工作台据此刷新相关列表、库存和凭证。 */
export function submit(path: string, payload: unknown, method = 'POST') {
  return request<{ id: number }>('medical/' + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

/** 过期是根据日期推导出的显示状态。未办理的过期预约仍可取消并释放预留库存。 */
export function status(row: Booking, today: string) {
  if (row.status === 'cancelled') return '已取消'
  if (row.status === 'done') return row.vaccineId ? '已接种' : '已归档'
  if (row.day < today) return '已过期'
  return row.vaccineId ? '待接种' : '待接诊'
}
