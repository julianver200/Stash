import { expect, test } from '@playwright/test'
import { launch, ROOT, RUNTIME_BUNDLE } from './helpers'

// ADR 0001 / ADR 0003 Confirmation: the KDF and encryption round trip run inside Electron's
// BoringSSL, not only under Node's OpenSSL.
test('derive -> wrap -> unwrap -> subkeys -> seal -> open, inside Electron main', async () => {
  const { app } = await launch()
  const result = await app.evaluate(
    async (_e, { root, bundle }) => {
      const { createRequire } = process.getBuiltinModule('node:module')
      const c = createRequire(`${root}/package.json`)(bundle)
      const { randomBytes } = process.getBuiltinModule('node:crypto')
      const header = {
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
      const params = { alg: 1, mKib: 65536, t: 3, p: 4, salt: header.kdfSalt }
      const kek = await c.deriveKek('correct horse', params)
      const kek2 = await c.deriveKek('correct horse', params)
      const H = c.encodeH(header)
      const dek = c.newDek()
      const wrap = c.wrapDek(kek, H, dek)
      const unwrapped = c.unwrapDek(kek2, H, wrap)
      let wrongPw = ''
      try {
        c.unwrapDek(await c.deriveKek('wrong', params), H, wrap)
      } catch (e) {
        wrongPw = (e as { code: string }).code
      }
      const k = c.subkeys(unwrapped, header.vaultId)
      const id = randomBytes(16)
      const blob = c.sealItem(k.meta, header.vaultId, id, 'meta', Buffer.from('{"kind":"login"}'))
      const opened = c.openItem(k.meta, header.vaultId, id, 'meta', blob).toString()
      header.dekWrap = wrap
      const mac = c.headerMac(k.header, header)
      c.verifyHeaderMac(k.header, header, mac)
      return {
        electron: process.versions.electron,
        deterministic: kek.equals(kek2),
        dekRoundTrip: unwrapped.equals(dek),
        wrongPw,
        opened,
        macLen: mac.length,
      }
    },
    { root: ROOT, bundle: RUNTIME_BUNDLE },
  )
  expect(result).toEqual({
    electron: '45.5.0',
    deterministic: true,
    dekRoundTrip: true,
    wrongPw: 'WRONG_PASSWORD',
    opened: '{"kind":"login"}',
    macLen: 32,
  })
  await app.close()
})
