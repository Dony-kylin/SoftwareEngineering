import assert from 'node:assert/strict'
import { createApp } from '../server/app.ts'
import type { InjectOptions } from 'fastify'

// 使用真实初始化和登录流程获取 Cookie，原有业务回归测试以管理员身份运行。
export function client(app: ReturnType<typeof createApp>, cookie = '') {
  return {
    close: () => app.close(),
    inject: (input: InjectOptions | string) => {
      const opts = typeof input === 'string' ? { url: input } : input
      return app.inject({
        ...opts,
        headers: { 'x-community-request': '1', cookie, ...opts.headers },
      })
    },
  }
}
export const credentials = {
  username: 'test_admin',
  displayName: '测试管理员',
  password: 'Test-only-12345',
}
export async function asAdmin(app: ReturnType<typeof createApp>) {
  const setup = (await app.inject('/api/auth/session')).json().needsSetup
  const response = await client(app).inject({
    method: 'POST',
    url: setup ? '/api/auth/setup' : '/api/auth/login',
    payload: credentials,
  })
  assert.ok(response.statusCode === 201 || response.statusCode === 200, response.body)
  return client(app, String(response.headers['set-cookie']).split(';')[0])
}
