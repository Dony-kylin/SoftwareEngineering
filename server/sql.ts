import type { DatabaseSync } from 'node:sqlite'

/**
 * 所有业务写操作共用的 IMMEDIATE 事务。
 * 回调必须同步执行；任何异常都会整体回滚。
 */
export function transaction<T>(db: DatabaseSync, operation: () => T) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = operation()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
