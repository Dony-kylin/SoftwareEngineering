import type { ScopedDirectory, Registration, Resident, ResidentInput } from '../shared/community.ts'

/** 各模块共用的 JSON 请求入口。T 描述预期响应类型，运行时校验由具体接口负责。 */
export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers)
  headers.set('X-Community-Request', '1')
  const response = await fetch('/api/' + path, { ...options, headers })
  if (response.status === 401 && path !== 'auth/login')
    window.dispatchEvent(new Event('session-expired'))
  if (!response.ok) {
    // 代理错误可能只返回纯文本，解析失败时使用下方的通用提示。
    const error = await response.json().catch(() => null)
    throw new Error(error?.message || '服务暂时不可用，请检查后端后重试')
  }
  return response.json()
}

export const send = (path: string, payload: object = {}, method = 'POST') =>
  request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
export const api = {
  directory: () => request<ScopedDirectory>('directory'),
  supplement: (id: number, data: ResidentInput) =>
    request<Resident>('residents/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  register: (data: Registration) =>
    request<Resident>('residents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  approve: (id: number) => request<Resident>('residents/' + id + '/approve', { method: 'POST' }),
}
