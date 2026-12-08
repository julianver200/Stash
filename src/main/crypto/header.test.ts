import { createHmac, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CryptoError } from './errors'
import { encodeH, headerMac, verifyHeaderMac, type Header } from './header'
import { le64, pae } from './pae'

function sampleHeader(withRecovery = true): Header {
  return {
    formatVersion: 1,
    vaultKind: 1,
    vaultId: randomBytes(16),
    kdfAlg: 1,
    kdfMKib: 65536,
    kdfT: 3,
    kdfP: 4,
    kdfSalt: randomBytes(32),
    dekWrap: randomBytes(60),
    recoveryPk: withRecovery ? randomBytes(32) : null,
    recoveryEnc: withRecovery ? randomBytes(32) : null,
    recoveryCt: withRecovery ? randomBytes(48) : null,
    sealCount: 7,
  }
}

describe('encodeH', () => {
  it('is PAE("stash-vault", LE64 fields..., vault_id, salt) in ADR 0003 order', () => {
    const h = sampleHeader()
    const expected = pae(
      'stash-vault',
      le64(1),
      le64(1),
      h.vaultId,
      le64(1),
      le64(65536),
      le64(3),
      le64(4),
      h.kdfSalt,
    )
    expect(encodeH(h).equals(expected)).toBe(true)
  })
  it('does not cover dek_wrap, recovery fields, or seal_count', () => {
    const h = sampleHeader()
    const h2 = { ...h, dekWrap: randomBytes(60), recoveryPk: randomBytes(32), sealCount: 99 }
    expect(encodeH(h).equals(encodeH(h2))).toBe(true)
  })
})

describe('headerMac', () => {
  it('is HMAC-SHA256(K_header, PAE("stash/v1/header", H, dek_wrap, rpk, renc, rct, LE64(seal_count)))', () => {
    const h = sampleHeader()
    const k = randomBytes(32)
    const input = pae(
      'stash/v1/header',
      encodeH(h),
      h.dekWrap,
      h.recoveryPk!,
      h.recoveryEnc!,
      h.recoveryCt!,
      le64(h.sealCount),
    )
    const expected = createHmac('sha256', k).update(input).digest()
    expect(headerMac(k, h).equals(expected)).toBe(true)
    expect(headerMac(k, h).length).toBe(32)
  })

  it('encodes NULL recovery fields as empty strings', () => {
    const h = sampleHeader(false)
    const k = randomBytes(32)
    const input = pae('stash/v1/header', encodeH(h), h.dekWrap, '', '', '', le64(h.sealCount))
    expect(headerMac(k, h).equals(createHmac('sha256', k).update(input).digest())).toBe(true)
  })

  it('verifies the right MAC and passes silently', () => {
    const h = sampleHeader()
    const k = randomBytes(32)
    expect(() => verifyHeaderMac(k, h, headerMac(k, h))).not.toThrow()
  })

  it.each([
    'dekWrap',
    'recoveryPk',
    'recoveryEnc',
    'recoveryCt',
    'sealCount',
    'kdfSalt',
    'vaultId',
  ] as const)('changing %s makes verifyHeaderMac return CORRUPT_VAULT', (field) => {
    const h = sampleHeader()
    const k = randomBytes(32)
    const mac = headerMac(k, h)
    const current = h[field]
    const changed: Header = {
      ...h,
      [field]: typeof current === 'number' ? current + 1 : randomBytes((current as Buffer).length),
    }
    try {
      verifyHeaderMac(k, changed, mac)
      throw new Error('expected CORRUPT_VAULT')
    } catch (e) {
      expect(e).toBeInstanceOf(CryptoError)
      expect((e as CryptoError).code).toBe('CORRUPT_VAULT')
    }
  })

  it('a MAC of the wrong length is CORRUPT_VAULT, not a throw from timingSafeEqual', () => {
    const h = sampleHeader()
    const k = randomBytes(32)
    expect(() => verifyHeaderMac(k, h, randomBytes(31))).toThrow(CryptoError)
  })
})
