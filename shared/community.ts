export interface House {
  id: number
  address: string
}
export interface Doctor {
  id: number
  name: string
  department: string
}
export interface Registration {
  name: string
  houseId: number
}
export interface Resident extends Registration {
  id: number
  address: string
  status: 'pending' | 'approved'
  createdAt: string
}
export interface Directory {
  houses: House[]
  doctors: Doctor[]
  residents: Resident[]
}
