import { describe, expect, it } from 'vitest'
import { base32Decode, base32Encode, parseTotp, totpAt } from './totp'

const ascii = (s: string) => Buffer.from(s, 'ascii')
const seed20 = base32Encode(ascii('12345678901234567890'))
const seed32 = base32Encode(ascii('12345678901234567890123456789012'))
const seed64 = base32Encode(
  ascii('1234567890123456789012345678901234567890123456789012345678901234'),
)

describe('RFC 6238 Appendix B vectors (8 digits, 30 s)', () => {
  it.each([
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ])('T=%i', (t, sha1, sha256, sha512) => {
    const base = { digits: 8 as const, period: 30 }
    expect(totpAt({ ...base, secret: seed20, algorithm: 'SHA1' }, t * 1000).code).toBe(sha1)
    expect(totpAt({ ...base, secret: seed32, algorithm: 'SHA256' }, t * 1000).code).toBe(sha256)
    expect(totpAt({ ...base, secret: seed64, algorithm: 'SHA512' }, t * 1000).code).toBe(sha512)
  })
})

describe('timing', () => {
  it('reports the seconds left in the period', () => {
    const r = totpAt({ secret: seed20, digits: 6, period: 30, algorithm: 'SHA1' }, 59_000)
    expect(r.secondsLeft).toBe(1)
    expect(r.code).toHaveLength(6)
  })
})

describe('parseTotp (PRD AC-18; edge case "Invalid TOTP secret")', () => {
  it('accepts a bare base32 secret with spaces, lowercase, and padding; defaults SHA-1, 6, 30', () => {
    expect(parseTotp('jbsw y3dp ehpk 3pxp==')).toEqual({
      secret: 'JBSWY3DPEHPK3PXP',
      digits: 6,
      period: 30,
      algorithm: 'SHA1',
    })
  })
  it('accepts an otpauth:// URI with its parameters', () => {
    expect(
      parseTotp(
        'otpauth://totp/ACME:jq@example.dev?secret=JBSWY3DPEHPK3PXP&issuer=ACME&algorithm=SHA256&digits=8&period=60',
      ),
    ).toEqual({ secret: 'JBSWY3DPEHPK3PXP', digits: 8, period: 60, algorithm: 'SHA256' })
  })
  it.each([
    ['empty', ''],
    ['not base32', 'not-a-secret!'],
    ['too short', 'ABCD'],
    ['hotp URI', 'otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1'],
    ['URI without secret', 'otpauth://totp/x?issuer=a'],
    ['bad digits', 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=5'],
    ['bad algorithm', 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5'],
  ])('rejects %s', (_n, input) => {
    expect(parseTotp(input)).toBeNull()
  })
  it('base32 round-trips', () => {
    const b = Buffer.from('any bytes \x00\xff', 'latin1')
    expect(base32Decode(base32Encode(b))!.equals(b)).toBe(true)
  })
})
