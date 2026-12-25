import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

// 密钥与数据库分开存放。内存测试库仅使用进程内随机密钥。
export function identityStore(
  db: DatabaseSync,
  databasePath: string,
  keyPath = process.env.IDENTITY_KEY_PATH || join(homedir(), '.smart-community', 'identity.key'),
) {
  const sample = db
    .prepare(
      'SELECT identity_ciphertext,identity_digest FROM residents WHERE identity_digest IS NOT NULL LIMIT 1',
    )
    .get()
  let keys: Buffer
  if (databasePath === ':memory:') keys = randomBytes(64)
  else {
    if (!existsSync(keyPath)) {
      if (sample) throw new Error('身份证密钥丢失，请先恢复对应的 identity.key')
      mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 })
      writeFileSync(keyPath, randomBytes(64), { flag: 'wx', mode: 0o600 })
    }
    keys = readFileSync(keyPath)
    if (keys.length !== 64) throw new Error('身份证密钥文件格式错误')
  }
  const encryptionKey = keys.subarray(0, 32)
  const lookupKey = keys.subarray(32)
  const digest = (number: string) => createHmac('sha256', lookupKey).update(number).digest()

  // 启动时验证加密和查重密钥均匹配。换错密钥会让同一号码产生不同的查重值。
  if (sample) {
    try {
      const packed = sample.identity_ciphertext as Uint8Array
      const decipher = createDecipheriv('aes-256-gcm', encryptionKey, packed.subarray(0, 12))
      decipher.setAuthTag(packed.subarray(12, 28))
      const decoded = Buffer.concat([
        decipher.update(packed.subarray(28)),
        decipher.final(),
      ]).toString()
      if (!timingSafeEqual(digest(decoded), sample.identity_digest as Uint8Array)) throw new Error()
    } catch {
      throw new Error('身份证密钥与数据库不匹配，或证件数据已损坏')
    }
  }
  return (number: string) => {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv)
    const encrypted = Buffer.concat([cipher.update(number, 'ascii'), cipher.final()])
    return {
      ciphertext: Buffer.concat([iv, cipher.getAuthTag(), encrypted]),
      digest: digest(number),
    }
  }
}
