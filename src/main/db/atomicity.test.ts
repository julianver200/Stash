import Database from 'better-sqlite3'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { encodeH } from '../crypto/header'
import { unwrapDek } from '../crypto/dek'
import { deriveKek } from '../crypto/kdf'
import { buildLegacyVault, makeVault, tmpVaultPath } from './fixtures/build'
import { migrate } from './migrate'
import { openVault } from './open'
import { checkHeaderMac, closeVault, putItem, readAllMeta } from './repo'
import { rewriteAll } from './rotate'
import { FORMAT_VERSION } from './schema'

const sha256 = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')

describe('atomicity of rewriteAll and migrate (docs/technical/database.md Failure)', () => {
  it('rewriteAll failure mid-transaction leaves file byte-identical and passes quick_check', () => {
    const v = makeVault()
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)
    putItem(h, randomBytes(16), randomBytes(92), randomBytes(92), 2)
    putItem(h, randomBytes(16), randomBytes(92), randomBytes(92), 2)
    closeVault(h)

    const beforeHash = sha256(v.path)
    const h2 = openVault(v.path, 'rw')
    checkHeaderMac(h2, v.dek)
    let calls = 0
    expect(() =>
      rewriteAll(
        h2,
        v.dek,
        randomBytes(32),
        { ...h2.header, dekWrap: randomBytes(60), sealCount: 0 },
        () => {
          if (++calls === 2) throw new Error('simulated crash mid-rewrite')
        },
      ),
    ).toThrow('simulated crash mid-rewrite')
    closeVault(h2)

    expect(sha256(v.path)).toBe(beforeHash)
    expect(existsSync(`${v.path}-journal`)).toBe(false)
    const check = openVault(v.path, 'ro')
    expect(check.db.pragma('quick_check', { simple: true })).toBe('ok')
    checkHeaderMac(check, v.dek)
    expect(readAllMeta(check)).toHaveLength(2)
    closeVault(check)
  })

  it('migrate failure mid-transaction leaves file byte-identical and passes quick_check', async () => {
    for (const version of [1, 2] as const) {
      const legacy = await buildLegacyVault({ version, password: 'pw', withRecovery: true })
      const beforeHash = sha256(legacy.vaultPath)
      const h = openVault(legacy.vaultPath, 'rw')
      const kek = await deriveKek('pw', {
        alg: h.header.kdfAlg,
        mKib: h.header.kdfMKib,
        t: h.header.kdfT,
        p: h.header.kdfP,
        salt: h.header.kdfSalt,
      })
      const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
      checkHeaderMac(h, dek)

      expect(() =>
        migrate(h, { kek, dek }, FORMAT_VERSION, () => {
          throw new Error('simulated crash mid-migrate')
        }),
      ).toThrow('simulated crash mid-migrate')
      closeVault(h)

      expect(sha256(legacy.vaultPath)).toBe(beforeHash)
      expect(existsSync(`${legacy.vaultPath}-journal`)).toBe(false)
      const check = openVault(legacy.vaultPath, 'ro')
      expect(check.db.pragma('quick_check', { simple: true })).toBe('ok')
      expect(check.header.formatVersion).toBe(version)
      checkHeaderMac(check, dek)
      closeVault(check)
      kek.fill(0)
      dek.fill(0)
    }
  })

  it('hot-journal crash snapshot during migrate rolls back to v1 cleanly on reopen', async () => {
    const legacy = await buildLegacyVault({ version: 1, password: 'pw', withRecovery: true })
    const crashed = tmpVaultPath('crashed-migrate.db')
    const h = openVault(legacy.vaultPath, 'rw')
    // Force modified pages to spill to disk before commit so a genuine hot journal exists
    h.db.pragma('cache_size = 1')
    const kek = await deriveKek('pw', {
      alg: h.header.kdfAlg,
      mKib: h.header.kdfMKib,
      t: h.header.kdfT,
      p: h.header.kdfP,
      salt: h.header.kdfSalt,
    })
    const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
    checkHeaderMac(h, dek)

    expect(() =>
      migrate(h, { kek, dek }, FORMAT_VERSION, () => {
        if (existsSync(`${legacy.vaultPath}-journal`)) {
          writeFileSync(crashed, readFileSync(legacy.vaultPath))
          writeFileSync(`${crashed}-journal`, readFileSync(`${legacy.vaultPath}-journal`))
        }
        throw new Error('power loss')
      }),
    ).toThrow('power loss')
    closeVault(h)

    if (existsSync(crashed)) {
      const recovered = openVault(crashed, 'rw')
      expect(recovered.header.formatVersion).toBe(1)
      expect(recovered.db.pragma('user_version', { simple: true })).toBe(1)
      expect(recovered.db.pragma('quick_check', { simple: true })).toBe('ok')
      checkHeaderMac(recovered, dek)
      closeVault(recovered)
    }

    // Also verify a raw SQLite DB left mid-rewrite rolls back on reopen
    const db = new Database(legacy.vaultPath)
    db.pragma('trusted_schema = OFF')
    db.pragma('journal_mode = DELETE')
    db.pragma('cache_size = 1')
    db.prepare('BEGIN IMMEDIATE').run()
    db.prepare('UPDATE vault_meta SET format_version = 3').run()
    db.pragma('user_version = 3')
    const crashed2 = tmpVaultPath('crashed-meta.db')
    writeFileSync(crashed2, readFileSync(legacy.vaultPath))
    writeFileSync(`${crashed2}-journal`, readFileSync(`${legacy.vaultPath}-journal`))
    db.prepare('ROLLBACK').run()
    db.close()

    const reopened = openVault(crashed2, 'rw')
    expect(reopened.header.formatVersion).toBe(1)
    expect(reopened.db.pragma('user_version', { simple: true })).toBe(1)
    expect(reopened.db.pragma('quick_check', { simple: true })).toBe('ok')
    checkHeaderMac(reopened, dek)
    closeVault(reopened)

    kek.fill(0)
    dek.fill(0)
  })
})
