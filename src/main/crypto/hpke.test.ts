import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { encodeH, type Header } from './header'
import {
  hpkeDeriveKeyPair,
  hpkeInternals,
  hpkeOpenBase,
  hpkeSealBase,
  openDekWithRecovery,
  sealDekToRecovery,
} from './hpke'
import { A11 } from './hpke.vectors'
import { encodeRecoveryCode, newRecoveryCode } from './recovery-code'

const h = (s: string) => Buffer.from(s, 'hex')
const hex = (b: Buffer) => b.toString('hex')

describe('HPKE against RFC 9180 A.1.1 (AES-128-GCM suite, same KEM and KDF)', () => {
  const suite = hpkeInternals('aes-128-gcm')

  it('DeriveKeyPair(ikmE) and DeriveKeyPair(ikmR) give the vector keys', () => {
    const e = suite.deriveKeyPair(h(A11.ikmE))
    const r = suite.deriveKeyPair(h(A11.ikmR))
    expect(hex(e.sk)).toBe(A11.skEm)
    expect(hex(e.pk)).toBe(A11.pkEm)
    expect(hex(r.sk)).toBe(A11.skRm)
    expect(hex(r.pk)).toBe(A11.pkRm)
  })

  it('Encap gives enc and shared_secret', () => {
    const r = suite.deriveKeyPair(h(A11.ikmR))
    const { enc, sharedSecret } = suite.encap(r.pk, h(A11.ikmE))
    expect(hex(enc)).toBe(A11.enc)
    expect(hex(sharedSecret)).toBe(A11.sharedSecret)
    expect(hex(suite.decap(enc, r.sk))).toBe(A11.sharedSecret)
  })

  it('KeySchedule gives key_schedule_context, secret, key, and base_nonce', () => {
    const ks = suite.keySchedule(h(A11.sharedSecret), h(A11.info))
    expect(hex(ks.context)).toBe(A11.keyScheduleContext)
    expect(hex(ks.secret)).toBe(A11.secret)
    expect(hex(ks.key)).toBe(A11.key)
    expect(hex(ks.baseNonce)).toBe(A11.baseNonce)
  })

  it('SealBase sequence 0 gives the vector ciphertext, and OpenBase reverses it', () => {
    const r = suite.deriveKeyPair(h(A11.ikmR))
    const { enc, ct } = suite.sealBase(
      r.pk,
      h(A11.info),
      h(A11.seq0.aad),
      h(A11.seq0.pt),
      h(A11.ikmE),
    )
    expect(hex(enc)).toBe(A11.enc)
    expect(hex(ct)).toBe(A11.seq0.ct)
    const pt = suite.openBase(r.sk, enc, h(A11.info), h(A11.seq0.aad), ct)
    expect(hex(pt)).toBe(A11.seq0.pt)
  })
})

describe('Stash suite (AES-256-GCM)', () => {
  it('round-trips a 32-byte DEK into enc 32 + ct 48', () => {
    const { sk, pk } = hpkeDeriveKeyPair(randomBytes(32))
    const dek = randomBytes(32)
    const info = Buffer.from('stash/v1/recovery')
    const aad = randomBytes(40)
    const { enc, ct } = hpkeSealBase(pk, info, aad, dek)
    expect(enc.length).toBe(32)
    expect(ct.length).toBe(48)
    expect(hpkeOpenBase(sk, enc, info, aad, ct).equals(dek)).toBe(true)
  })

  it('a fresh ephemeral key is used on every seal', () => {
    const { pk } = hpkeDeriveKeyPair(randomBytes(32))
    const a = hpkeSealBase(pk, Buffer.alloc(0), Buffer.alloc(0), randomBytes(32))
    const b = hpkeSealBase(pk, Buffer.alloc(0), Buffer.alloc(0), randomBytes(32))
    expect(a.enc.equals(b.enc)).toBe(false)
  })
})

describe('recovery seal of the DEK (ADR 0002)', () => {
  const header = (): Header => ({
    formatVersion: 1,
    vaultKind: 1,
    vaultId: randomBytes(16),
    kdfAlg: 1,
    kdfMKib: 65536,
    kdfT: 3,
    kdfP: 4,
    kdfSalt: randomBytes(32),
    dekWrap: randomBytes(60),
    recoveryPk: null,
    recoveryEnc: null,
    recoveryCt: null,
    sealCount: 0,
  })

  it('the right code opens the DEK; a wrong code is WRONG_RECOVERY_CODE', () => {
    const code = newRecoveryCode()
    const H = encodeH(header())
    const { pk } = hpkeDeriveKeyPair(code)
    const dek = randomBytes(32)
    const sealed = sealDekToRecovery(pk, H, dek)
    expect(
      openDekWithRecovery(encodeRecoveryCode(code), H, sealed.enc, sealed.ct).equals(dek),
    ).toBe(true)
    expect(() =>
      openDekWithRecovery(encodeRecoveryCode(newRecoveryCode()), H, sealed.enc, sealed.ct),
    ).toThrow(expect.objectContaining({ code: 'WRONG_RECOVERY_CODE' }))
  })

  it('a different H fails (the seal is bound to the header)', () => {
    const code = newRecoveryCode()
    const { pk } = hpkeDeriveKeyPair(code)
    const sealed = sealDekToRecovery(pk, encodeH(header()), randomBytes(32))
    expect(() =>
      openDekWithRecovery(encodeRecoveryCode(code), encodeH(header()), sealed.enc, sealed.ct),
    ).toThrow(expect.objectContaining({ code: 'WRONG_RECOVERY_CODE' }))
  })

  it('a typo is RECOVERY_TYPO before any HPKE runs', () => {
    const code = encodeRecoveryCode(newRecoveryCode())
    const bad = (code[0] === 'A' ? 'B' : 'A') + code.slice(1)
    expect(() =>
      openDekWithRecovery(bad, Buffer.alloc(0), Buffer.alloc(32), Buffer.alloc(48)),
    ).toThrow(expect.objectContaining({ code: 'RECOVERY_TYPO' }))
  })
})
