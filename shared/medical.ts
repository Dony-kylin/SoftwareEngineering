export type Period = '现场' | '上午' | '下午'
export type Screening = 'unknown' | 'clear' | 'blocked'
export interface Profile {
  residentId: number
  birthDate: string | null
  history: string
  allergies: string
  chronic: string
  screening: Screening
}
export interface Stock {
  id: number
  name: string
  stock: number
}
export interface Vaccine extends Stock {
  minAge: number
  maxAge: number
}
export interface Drug extends Stock {
  spec: string
}
export interface BookingInput {
  residentId: number
  doctorId: number | null
  vaccineId: number | null
  day: string
  period: Period
}
export interface Booking extends BookingInput {
  id: number
  status: 'booked' | 'cancelled' | 'done'
  finishedAt: string | null
}
export interface Prescription {
  drugId: number
  quantity: number
  instructions: string
}
export interface Consultation {
  complaint: string
  presentIllness: string
  diagnosis: string
  plan: string
  revisitDate: string | null
  drugs: Prescription[]
}
export interface Visit extends Consultation {
  bookingId: number
  pharmacist: string | null
}
export interface MedicalData {
  today: string
  days: string[]
  profiles: Profile[]
  drugs: Drug[]
  vaccines: Vaccine[]
  bookings: Booking[]
  visits: Visit[]
}

export const capacity = 2
export function periods(day: string, today: string): Period[] {
  return day === today ? ['现场'] : ['上午', '下午']
}
export function ticket(b: Booking) {
  return (b.vaccineId ? 'YM' : 'MZ') + String(b.id).padStart(5, '0')
}
export const screeningNames = { unknown: '未核验', clear: '已核验，无禁忌', blocked: '存在禁忌' }
