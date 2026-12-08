import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { checkRecoveryFields } from './recovery-fields'

const ok = (pk: Buffer | null, enc: Buffer | null, ct: Buffer | null) => {
  try {
    checkRecoveryFields(pk, enc, ct)
    return 'ok'
  } catch (e) {
    return (e as { code: string }).code
  }
}

describe('checkRecoveryFields (ADR 0002: exactly 32, 32, 48 bytes)', () => {
  it('accepts all present with the right lengths, or all absent', () => {
    expect(ok(randomBytes(32), randomBytes(32), randomBytes(48))).toBe('ok')
    expect(ok(null, null, null)).toBe('ok')
  })
  it.each([
    ['pk 31', [31, 32, 48]],
    ['pk 33', [33, 32, 48]],
    ['enc 31', [32, 31, 48]],
    ['ct 47', [32, 32, 47]],
    ['ct 49', [32, 32, 49]],
  ])('%s is CORRUPT_VAULT', (_n, [a, b, c]) => {
    expect(ok(randomBytes(a!), randomBytes(b!), randomBytes(c!))).toBe('CORRUPT_VAULT')
  })
  it('a mix of present and absent is CORRUPT_VAULT', () => {
    expect(ok(randomBytes(32), null, null)).toBe('CORRUPT_VAULT')
    expect(ok(null, randomBytes(32), randomBytes(48))).toBe('CORRUPT_VAULT')
  })
})
