import { existsSync } from 'node:fs'
import { createApp } from './app.ts'

if (existsSync('.env')) process.loadEnvFile('.env')
const app = createApp(process.env.DB_PATH || './data/community.sqlite')
const url = await app.listen({ host: '127.0.0.1', port: Number(process.env.API_PORT || 3000) })
console.log('智慧社区 API', url)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close()
  })
}
