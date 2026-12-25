import type { Directory, Registration, Resident } from '../shared/community.ts'

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api/' + path, options)
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new Error(error?.message || '服务暂时不可用，请检查后端后重试')
  }
  return response.json()
}

export const api = {
  directory: () => request<Directory>('directory'),
  register: (data: Registration) =>
    request<Resident>('residents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  approve: (id: number) => request<Resident>('residents/' + id + '/approve', { method: 'POST' }),
}
