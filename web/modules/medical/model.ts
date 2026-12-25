import type { Booking, MedicalData, Period } from '../../../shared/medical.ts'
import { capacity } from '../../../shared/medical.ts'
import { request } from '../../api.ts'

export type Action =
  | { type: '预约挂号' | '疫苗预约'; resourceId: number }
  | { type: '编辑健康档案' }
  | { type: '接诊' | '取消预约' | '登记接种' | '门诊病历' | '接种凭证' | '挂号凭证'; row: Booking }
  | { type: '登记药品' | '补货'; kind: 'drug' | 'vaccine'; id: number | null }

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
export function submit(path: string, payload: unknown, method = 'POST') {
  return request<{ id: number }>('medical/' + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
}
export function status(row: Booking, today: string) {
  if (row.status === 'cancelled') return '已取消'
  if (row.status === 'done') return row.vaccineId ? '已接种' : '已归档'
  if (row.day < today) return '已过期'
  return row.vaccineId ? '待接种' : '待接诊'
}
