import type { Directory, Registration, Resident, ResidentDetails } from '../shared/community.ts'

/** 各模块共用的 JSON 请求入口。T 描述预期响应类型，运行时校验由具体接口负责。 */
export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api/' + path, options)
  if (!response.ok) {
    // 代理错误可能只返回纯文本，解析失败时使用下方的通用提示。
    const error = await response.json().catch(() => null)
    throw new Error(error?.message || '服务暂时不可用，请检查后端后重试')
  }
  return response.json()
}

export const api = {
  directory: () => request<Directory>('directory'),
  supplement: (id: number, data: ResidentDetails) =>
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
