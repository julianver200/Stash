import { expect, test } from '@playwright/test'
import { launch, ROOT, RUNTIME_BUNDLE } from './helpers'

// ADR 0002 Confirmation: every RFC 9180 A.1.1 value, plus the Stash suite round trip,
// computed inside Electron's BoringSSL.
test('RFC 9180 A.1.1 vectors and the recovery seal pass inside Electron main', async () => {
  const { app } = await launch()
  const r = await app.evaluate(
    async (_e, { root, bundle }) => {
      const { createRequire } = process.getBuiltinModule('node:module')
      const c = createRequire(`${root}/package.json`)(bundle)
      const { randomBytes } = process.getBuiltinModule('node:crypto')
      const h = (s: string) => Buffer.from(s, 'hex')
      const hex = (b: Buffer) => b.toString('hex')
      const v = c.A11
      const s = c.hpkeInternals('aes-128-gcm')
      const e = s.deriveKeyPair(h(v.ikmE))
      const rk = s.deriveKeyPair(h(v.ikmR))
      const { enc, sharedSecret } = s.encap(rk.pk, h(v.ikmE))
      const ks = s.keySchedule(sharedSecret, h(v.info))
      const sealed = s.sealBase(rk.pk, h(v.info), h(v.seq0.aad), h(v.seq0.pt), h(v.ikmE))
      const opened = s.openBase(rk.sk, sealed.enc, h(v.info), h(v.seq0.aad), sealed.ct)

      const code = c.newRecoveryCode()
      const H = randomBytes(64)
      const dek = randomBytes(32)
      const st = c.sealDekToRecovery(c.hpkeDeriveKeyPair(code).pk, H, dek)
      const back = c.openDekWithRecovery(c.encodeRecoveryCode(code), H, st.enc, st.ct)
      return {
        skEm: hex(e.sk) === v.skEm,
        pkEm: hex(e.pk) === v.pkEm,
        skRm: hex(rk.sk) === v.skRm,
        pkRm: hex(rk.pk) === v.pkRm,
        enc: hex(enc) === v.enc,
        sharedSecret: hex(sharedSecret) === v.sharedSecret,
        secret: hex(ks.secret) === v.secret,
        key: hex(ks.key) === v.key,
        baseNonce: hex(ks.baseNonce) === v.baseNonce,
        ct: hex(sealed.ct) === v.seq0.ct,
        pt: hex(opened) === v.seq0.pt,
        stashSuite: back.equals(dek) && st.enc.length === 32 && st.ct.length === 48,
      }
    },
    { root: ROOT, bundle: RUNTIME_BUNDLE },
  )
  for (const [k, ok] of Object.entries(r)) expect(ok, k).toBe(true)
  await app.close()
})
