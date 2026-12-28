import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

// 数组下标加一就是脚本对应的版本号。新脚本追加到末尾，保留已发布版本的顺序。
export const migrations = [
  '001-initial.sql',
  '002-medical.sql',
  '003-community.sql',
  '004-identity.sql',
  '005-access.sql',
  '006-care.sql',
  '007-care-roles.sql',
  '008-canteen.sql',
  '009-canteen-wallet.sql',
]

/** 打开本地数据库并补齐缺失的迁移。传入 :memory: 可创建独立的内存测试库。 */
export function openDatabase(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  try {
    // 先获取写锁再读取版本，避免两个服务同时启动时重复执行建表脚本。
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; BEGIN IMMEDIATE')
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
    if (!Number.isInteger(version) || version < 0 || version > migrations.length) {
      throw new Error('数据库版本不兼容，请检查代码分支与 DB_PATH')
    }
    // user_version 等于已执行的脚本数。结构和版本号在同一事务提交，失败时一起回滚。
    for (let i = version; i < migrations.length; i++) {
      db.exec(readFileSync(new URL('./migrations/' + migrations[i], import.meta.url), 'utf8'))
      db.exec('PRAGMA user_version = ' + (i + 1))
    }
    db.exec('COMMIT')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
