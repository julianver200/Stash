// Padmé padding (ADR 0003 section 5; Nikitin et al., PoPETs 2019).
import { CryptoError } from './errors'

const MIN_PADDED = 64

/** Padmé length for L >= 2. */
export function padme(len: number): number {
  if (!Number.isSafeInteger(len) || len < 2) throw new RangeError('padme: length must be >= 2')
  const e = Math.floor(Math.log2(len))
  const s = Math.floor(Math.log2(e)) + 1
  const lastBits = e - s
  const mask = 2 ** lastBits - 1
  // (len + mask) & ~mask, without 32-bit bitwise overflow.
  return Math.floor((len + mask) / (mask + 1)) * (mask + 1)
}

/** payload || 0x80 || 0x00... up to padme(max(len + 1, 64)). */
export function pad(payload: Buffer): Buffer {
  const out = Buffer.alloc(padme(Math.max(payload.length + 1, MIN_PADDED)))
  payload.copy(out)
  out[payload.length] = 0x80
  return out
}

/** Strips trailing zeros, then exactly one 0x80. Anything else is CORRUPT_ENTRY. */
export function unpad(padded: Buffer): Buffer {
  let i = padded.length - 1
  while (i >= 0 && padded[i] === 0) i--
  if (i < 0 || padded[i] !== 0x80) throw new CryptoError('CORRUPT_ENTRY')
  return padded.subarray(0, i)
}
