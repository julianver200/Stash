// Header encoding H and header MAC (ADR 0003 sections 3 and 4).
import { createHmac, timingSafeEqual } from 'node:crypto'
import { assertLength, CryptoError } from './errors'
import { le64, pae } from './pae'

/** The vault_meta row, in memory. Column names map 1:1 (snake_case on disk). */
export interface Header {
  formatVersion: number
  vaultKind: 1 | 2
  vaultId: Buffer
  kdfAlg: number
  kdfMKib: number
  kdfT: number
  kdfP: number
  kdfSalt: Buffer
  dekWrap: Buffer
  recoveryPk: Buffer | null
  recoveryEnc: Buffer | null
  recoveryCt: Buffer | null
  sealCount: number
}

/** The KDF-relevant fields only. Used as AAD for the DEK wrap and the recovery seal. */
export function encodeH(h: Header): Buffer {
  return pae(
    'stash-vault',
    le64(h.formatVersion),
    le64(h.vaultKind),
    h.vaultId,
    le64(h.kdfAlg),
    le64(h.kdfMKib),
    le64(h.kdfT),
    le64(h.kdfP),
    h.kdfSalt,
  )
}

const EMPTY = Buffer.alloc(0)

export function headerMac(kHeader: Buffer, h: Header): Buffer {
  assertLength(kHeader, 32, 'K_header')
  const input = pae(
    'stash/v1/header',
    encodeH(h),
    h.dekWrap,
    h.recoveryPk ?? EMPTY,
    h.recoveryEnc ?? EMPTY,
    h.recoveryCt ?? EMPTY,
    le64(h.sealCount),
  )
  return createHmac('sha256', kHeader).update(input).digest()
}

/** Constant-time check. Throws CORRUPT_VAULT on any mismatch. */
export function verifyHeaderMac(kHeader: Buffer, h: Header, mac: Buffer): void {
  const expected = headerMac(kHeader, h)
  if (mac.length !== expected.length || !timingSafeEqual(expected, mac)) {
    throw new CryptoError('CORRUPT_VAULT')
  }
}
