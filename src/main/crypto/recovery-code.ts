// Recovery code (ADR 0002): 32 random bytes as 52 Crockford base32 chars + a 4-char checksum
// (the first 20 bits of SHA-256 of the bytes), shown in 14 groups of 4.
import { createHash, randomFillSync } from 'node:crypto'
import { CryptoError } from './errors'

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const DATA_CHARS = 52
const CODE_CHARS = 56

const DECODE: Record<string, number> = {}
for (let i = 0; i < ALPHABET.length; i++) DECODE[ALPHABET[i]!] = i
DECODE['O'] = 0
DECODE['I'] = 1
DECODE['L'] = 1

export function newRecoveryCode(): Buffer {
  const b = Buffer.alloc(32)
  randomFillSync(b)
  return b
}

function checksum20(bytes: Buffer): number {
  const d = createHash('sha256').update(bytes).digest()
  return (d[0]! << 12) | (d[1]! << 4) | (d[2]! >> 4)
}

function checksumChars(bytes: Buffer): string {
  const c = checksum20(bytes)
  let out = ''
  for (let shift = 15; shift >= 0; shift -= 5) out += ALPHABET[(c >> shift) & 31]
  return out
}

/** The 56-character code, without separators. */
export function encodeRecoveryCode(bytes: Buffer): string {
  if (bytes.length !== 32) throw new RangeError('recovery code must be 32 bytes')
  let out = ''
  let acc = 0
  let bits = 0
  for (const byte of bytes) {
    acc = (acc << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(acc >> (bits - 5)) & 31]
      bits -= 5
    }
    acc &= (1 << bits) - 1
  }
  out += ALPHABET[(acc << (5 - bits)) & 31] // 1 data bit + 4 zero padding bits
  return out + checksumChars(bytes)
}

export function recoveryGroups(code: string): string[] {
  return code.match(/.{4}/g) ?? []
}

/** Strips spaces and dashes, validates characters, padding, and checksum before any crypto. */
export function decodeRecoveryCode(input: string): Buffer {
  const s = input.replace(/[\s-]/g, '').toUpperCase()
  if (s.length !== CODE_CHARS) throw new CryptoError('RECOVERY_TYPO')
  const vals: number[] = []
  for (const ch of s) {
    const v = DECODE[ch]
    if (v === undefined) throw new CryptoError('RECOVERY_TYPO')
    vals.push(v)
  }
  const bytes = Buffer.alloc(32)
  let acc = 0
  let bits = 0
  let n = 0
  for (let i = 0; i < DATA_CHARS; i++) {
    acc = (acc << 5) | vals[i]!
    bits += 5
    if (bits >= 8) {
      bytes[n++] = (acc >> (bits - 8)) & 0xff
      bits -= 8
      acc &= (1 << bits) - 1
    }
  }
  if (n !== 32 || bits !== 4 || acc !== 0) {
    bytes.fill(0)
    throw new CryptoError('RECOVERY_TYPO')
  }
  let c = 0
  for (let i = DATA_CHARS; i < CODE_CHARS; i++) c = (c << 5) | vals[i]!
  if (c !== checksum20(bytes)) {
    bytes.fill(0)
    throw new CryptoError('RECOVERY_TYPO')
  }
  return bytes
}
