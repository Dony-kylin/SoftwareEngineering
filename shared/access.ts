export type Role =
  | 'admin'
  | 'community'
  | 'resident'
  | 'doctor'
  | 'pharmacy'
  | 'care'
  | 'nurse'
  | 'family'
  | 'canteen'
export type Permission =
  | 'accounts'
  | 'directory'
  | 'medical'
  | 'booking'
  | 'clinical'
  | 'pharmacy'
  | 'care'
  | 'careRecord'
  | 'family'
  | 'canteen'
export interface Account {
  id: number
  username: string
  displayName: string
  role: Role
  roleName: string
  status: 'active' | 'disabled' | 'pending'
  residentId: number | null
  doctorId: number | null
  createdAt: string
}
export interface Viewer extends Account {
  permissions: Permission[]
}
export interface SessionState {
  needsSetup: boolean
  user: Viewer | null
}
export interface AccessList {
  users: Account[]
  roles: { code: Role; name: string; permissions: string[] }[]
}
