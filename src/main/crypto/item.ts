// Item blobs (ADR 0003 sections 3 and 5): nonce 12 || AES-256-GCM(K_part, AAD, padded) || tag 16.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { assertLength, CryptoError } from './errors'
import { pad, unpad } from './padme'
import { le64, pae } from './pae'

export type ItemPart = 'meta' | 'secret'

export const ITEM_FORMAT = 1
const NONCE = 12
const TAG = 16

export function itemAad(vaultId: Buffer, itemId: Buffer, part: ItemPart): Buffer {
  return pae('stash/v1/item', vaultId, itemId, part, le64(ITEM_FORMAT))
}

export function sealItem(
  kPart: Buffer,
  vaultId: Buffer,
  itemId: Buffer,
  part: ItemPart,
  payload: Buffer,
): Buffer {
  assertLength(kPart, 32, 'item key')
  assertLength(vaultId, 16, 'vault_id')
  assertLength(itemId, 16, 'item id')
  const nonce = randomBytes(NONCE)
  const cipher = createCipheriv('aes-256-gcm', kPart, nonce, { authTagLength: TAG })
  cipher.setAAD(itemAad(vaultId, itemId, part))
  const padded = pad(payload)
  try {
    const ct = Buffer.concat([cipher.update(padded), cipher.final()])
    return Buffer.concat([nonce, ct, cipher.getAuthTag()])
  } finally {
    padded.fill(0)
  }
}

/** Returns the unpadded payload, or throws CORRUPT_ENTRY. Never returns partial plaintext. */
export function openItem(
  kPart: Buffer,
  vaultId: Buffer,
  itemId: Buffer,
  part: ItemPart,
  blob: Buffer,
): Buffer {
  assertLength(kPart, 32, 'item key')
  assertLength(vaultId, 16, 'vault_id')
  assertLength(itemId, 16, 'item id')
  if (blob.length < NONCE + 64 + TAG) throw new CryptoError('CORRUPT_ENTRY')
  const padded = Buffer.alloc(blob.length - NONCE - TAG)
  let u: Buffer | null = null
  try {
    const decipher = createDecipheriv('aes-256-gcm', kPart, blob.subarray(0, NONCE), {
      authTagLength: TAG,
    })
    decipher.setAAD(itemAad(vaultId, itemId, part))
    decipher.setAuthTag(blob.subarray(blob.length - TAG))
    u = decipher.update(blob.subarray(NONCE, blob.length - TAG))
    u.copy(padded)
    decipher.final()
  } catch {
    padded.fill(0)
    throw new CryptoError('CORRUPT_ENTRY')
  } finally {
    u?.fill(0)
  }
  try {
    const payload = unpad(padded)
    const out = Buffer.alloc(payload.length) // the caller owns a copy; the padded buffer is wiped
    payload.copy(out)
    return out
  } finally {
    padded.fill(0)
  }
}
