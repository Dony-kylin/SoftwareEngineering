import type { Application, Bed, CareData, CareNurseData } from '../../../shared/care.ts'
import { request } from '../../api.ts'

/** 弹窗按操作类型区分，各自只携带需要的申请单或床位。 */
export type Action =
  | { type: '登记申请' }
  | { type: '评估'; row: Application }
  | { type: '办理入住'; row: Application }
  | { type: '照护记录'; row: Application }
  | { type: '转床'; row: Application }
  | { type: '退住'; row: Application }
  | { type: '退回评估'; row: Application }
  | { type: '查看申请'; row: Application }
  | { type: '新增床位' }
  | { type: '床位状态'; row: Bed }

export const loadCare = () => request<CareData>('care')
export const loadNurse = () => request<CareNurseData>('care/nurse')

/** 写入成功后只返回编号，工作台据此刷新床位和申请列表。 */
export function submit(path: string, payload: unknown = {}, method = 'POST') {
  return request<{ id: number }>('care/' + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}
