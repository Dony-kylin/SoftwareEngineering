import Fastify from 'fastify'
import { openDatabase } from './database.ts'
import { registerBase } from './modules/base.ts'
import { registerMedical } from './modules/medical.ts'

export function createApp(path: string) {
  const db = openDatabase(path)
  const app = Fastify({ bodyLimit: 16 * 1024 })
  app.addHook('onClose', async () => db.close())
  app.get('/api/health', () => ({ ok: db.prepare('SELECT 1 AS alive').get()?.alive === 1 }))
  registerBase(app, db)
  registerMedical(app, db)
  return app
}
