import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CryptoError } from './errors'
import { newDek, unwrapDek, wrapDek } from './dek'
import { encodeH, type Header } from './header'

function header(): Header {
  return {
    formatVersion: 1,
    vaultKind: 1,
    vaultId: randomBytes(16),
    kdfAlg: 1,
    kdfMKib: 65536,
    kdfT: 3,
    kdfP: 4,
    kdfSalt: randomBytes(32),
    dekWrap: Buffer.alloc(60),
    recoveryPk: null,
    recoveryEnc: null,
    recoveryCt: null,
    sealCount: 0,
  }
}

describe('DEK wrap (ADR 0003 section 4)', () => {
  it('wraps a 32-byte DEK into 60 bytes and unwraps it', () => {
    const kek = randomBytes(32)
    const dek = newDek()
    const H = encodeH(header())
    const wrap = wrapDek(kek, H, dek)
    expect(wrap.length).toBe(60)
    expect(unwrapDek(kek, H, wrap).equals(dek)).toBe(true)
  })

  it('newDek is 32 random bytes', () => {
    expect(newDek().length).toBe(32)
    expect(newDek().equals(newDek())).toBe(false)
  })

  it('a wrong KEK is WRONG_PASSWORD, never corruption', () => {
    const H = encodeH(header())
    const wrap = wrapDek(randomBytes(32), H, newDek())
    expect(() => unwrapDek(randomBytes(32), H, wrap)).toThrow(
      expect.objectContaining({ code: 'WRONG_PASSWORD' }),
    )
  })

  it.each(['formatVersion', 'vaultKind', 'vaultId', 'kdfMKib', 'kdfT', 'kdfP', 'kdfSalt'] as const)(
    'changing %s in H makes unwrap fail',
    (field) => {
      const kek = randomBytes(32)
      const h = header()
      const wrap = wrapDek(kek, encodeH(h), newDek())
      const v = h[field]
      const changed = {
        ...h,
        [field]: typeof v === 'number' ? v + 1 : randomBytes((v as Buffer).length),
      } as Header
      expect(() => unwrapDek(kek, encodeH(changed), wrap)).toThrow(CryptoError)
    },
  )

  it('a wrap of the wrong length is rejected', () => {
    expect(() => unwrapDek(randomBytes(32), encodeH(header()), randomBytes(59))).toThrow(
      CryptoError,
    )
  })
})
