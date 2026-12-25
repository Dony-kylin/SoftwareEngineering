import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

const migrations = ['001-initial.sql', '002-medical.sql']

export function openDatabase(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; BEGIN IMMEDIATE')
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
    if (!Number.isInteger(version) || version < 0 || version > migrations.length) {
      throw new Error('数据库版本不兼容，请检查代码分支与 DB_PATH')
    }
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
