import Fastify from 'fastify'
import { openDatabase } from './database.ts'
import { identityStore } from './identity.ts'
import { registerBase } from './modules/base.ts'
import { registerMedical } from './modules/medical.ts'
import { registerCare } from './modules/care.ts'
import { registerCanteen } from './modules/canteen.ts'
import { registerAccess, access } from './access.ts'

/** 创建共享同一数据库连接的服务。监听端口由入口文件负责，测试可直接注入请求。 */
export function createApp(path: string, keyPath?: string) {
  const db = openDatabase(path)
  let protect
  try {
    protect = identityStore(db, path, keyPath)
  } catch (error) {
    db.close()
    throw error
  }
  const app = Fastify({ bodyLimit: 16 * 1024 })
  app.addHook('onClose', async () => db.close())
  registerAccess(app, db)
  app.get('/api/health', access('public'), () => ({
    ok: db.prepare('SELECT 1 AS alive').get()?.alive === 1,
  }))
  registerBase(app, db, protect)
  registerMedical(app, db)
  registerCare(app, db)
  registerCanteen(app, db)
  return app
}
