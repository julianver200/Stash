import { createHash, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  decodeRecoveryCode,
  encodeRecoveryCode,
  newRecoveryCode,
  recoveryGroups,
} from './recovery-code'

const CROCKFORD = /^[0-9A-HJKMNP-TV-Z]+$/

function typo(input: string): string | undefined {
  try {
    decodeRecoveryCode(input)
  } catch (e) {
    return (e as { code?: string }).code
  }
  return undefined
}

describe('recovery code (ADR 0002)', () => {
  it('is 32 random bytes', () => {
    const a = newRecoveryCode()
    expect(a.length).toBe(32)
    expect(a.equals(newRecoveryCode())).toBe(false)
  })

  it('encodes as 52 Crockford base32 chars + a 4-char checksum, in 14 groups of 4', () => {
    const bytes = randomBytes(32)
    const code = encodeRecoveryCode(bytes)
    expect(code).toHaveLength(56)
    expect(code).toMatch(CROCKFORD)
    const groups = recoveryGroups(code)
    expect(groups).toHaveLength(14)
    expect(groups.every((g) => g.length === 4)).toBe(true)
  })

  it('the checksum is the first 20 bits of SHA-256 of the bytes', () => {
    const bytes = Buffer.alloc(32, 0)
    const code = encodeRecoveryCode(bytes)
    expect(code.slice(0, 52)).toBe('0'.repeat(52))
    const d = createHash('sha256').update(bytes).digest()
    const first20 = (d[0]! << 12) | (d[1]! << 4) | (d[2]! >> 4)
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
    let expected = ''
    for (let shift = 15; shift >= 0; shift -= 5) expected += alphabet[(first20 >> shift) & 31]
    expect(code.slice(52)).toBe(expected)
  })

  it('round-trips, ignoring spaces, dashes, and case, and reading O as 0 and I/L as 1', () => {
    for (let i = 0; i < 50; i++) {
      const bytes = randomBytes(32)
      const code = encodeRecoveryCode(bytes)
      expect(decodeRecoveryCode(code).equals(bytes)).toBe(true)
      const pretty = recoveryGroups(code).join('-').toLowerCase()
      expect(decodeRecoveryCode(` ${pretty.replace(/-/g, ' - ')} `).equals(bytes)).toBe(true)
    }
    const zero = encodeRecoveryCode(Buffer.alloc(32))
    expect(decodeRecoveryCode(zero.replace(/0/g, 'O')).equals(Buffer.alloc(32))).toBe(true)
  })

  it('one mistyped character is RECOVERY_TYPO', () => {
    const code = encodeRecoveryCode(randomBytes(32))
    for (const pos of [0, 10, 30, 51, 52, 55]) {
      const c = code[pos] === 'A' ? 'B' : 'A'
      expect(typo(code.slice(0, pos) + c + code.slice(pos + 1))).toBe('RECOVERY_TYPO')
    }
  })

  it.each([
    ['too short', 'ABCD'],
    ['empty', ''],
    ['bad character U', 'U'.repeat(56)],
    ['one char too many', '0'.repeat(57)],
  ])('%s is RECOVERY_TYPO', (_name, input) => {
    expect(typo(input)).toBe('RECOVERY_TYPO')
  })

  it('non-zero padding bits in the 52nd character are RECOVERY_TYPO', () => {
    const code = encodeRecoveryCode(Buffer.alloc(32))
    // The last data char carries 1 data bit and 4 zero padding bits.
    const bad = code.slice(0, 51) + '1' + code.slice(52)
    expect(typo(bad)).toBe('RECOVERY_TYPO')
  })
})
