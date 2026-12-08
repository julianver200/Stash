// DEK generation and AES-256-GCM wrap under the KEK (ADR 0003 section 4).
import { createCipheriv, createDecipheriv, randomBytes, randomFillSync } from 'node:crypto'
import { assertLength, CryptoError } from './errors'
import { pae } from './pae'

const NONCE = 12
const TAG = 16
export const DEK_WRAP_LEN = NONCE + 32 + TAG // 60

const wrapAad = (H: Buffer) => pae('stash/v1/dek-wrap', H)

export function newDek(): Buffer {
  const dek = Buffer.alloc(32)
  randomFillSync(dek)
  return dek
}

/** nonce 12 || ct 32 || tag 16, with AAD = PAE("stash/v1/dek-wrap", H). */
export function wrapDek(kek: Buffer, H: Buffer, dek: Buffer): Buffer {
  assertLength(kek, 32, 'KEK')
  assertLength(dek, 32, 'DEK')
  const nonce = randomBytes(NONCE)
  const cipher = createCipheriv('aes-256-gcm', kek, nonce, { authTagLength: TAG })
  cipher.setAAD(wrapAad(H))
  const ct = Buffer.concat([cipher.update(dek), cipher.final()])
  return Buffer.concat([nonce, ct, cipher.getAuthTag()])
}

/** Returns the DEK in Buffer.alloc memory. A GCM failure means a wrong password (no verifier is stored). */
export function unwrapDek(kek: Buffer, H: Buffer, wrap: Buffer): Buffer {
  assertLength(kek, 32, 'KEK')
  if (wrap.length !== DEK_WRAP_LEN) throw new CryptoError('CORRUPT_VAULT')
  const dek = Buffer.alloc(32)
  try {
    const decipher = createDecipheriv('aes-256-gcm', kek, wrap.subarray(0, NONCE), {
      authTagLength: TAG,
    })
    decipher.setAAD(wrapAad(H))
    decipher.setAuthTag(wrap.subarray(NONCE + 32))
    const u = decipher.update(wrap.subarray(NONCE, NONCE + 32))
    u.copy(dek)
    u.fill(0)
    decipher.final()
  } catch {
    dek.fill(0)
    throw new CryptoError('WRONG_PASSWORD')
  }
  return dek
}
