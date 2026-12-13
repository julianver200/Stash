import { randomBytes } from 'node:crypto'
import { truncateSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { KDF_FLOOR } from '../crypto/kdf'
import { openExport, readExport, writeExport } from './export'
import { buildLegacyVault, makeVault, tmpVaultPath } from './fixtures/build'
import { closeVault } from './repo'
import { FORMAT_VERSION } from './schema'

describe('export and import (ADR 0003 section 9, format v3)', () => {
  it('writes exports at FORMAT_VERSION (3) with user_version = 3 and no recovery fields', async () => {
    const dest = tmpVaultPath('out.stash')
    const id = randomBytes(16)
    const meta = Buffer.from('{"kind":"note","title":"Test"}', 'utf8')
    const secret = Buffer.from('{"body":"hello"}', 'utf8')

    await writeExport([{ id, meta, secret }], 'export-pw', dest, {
      ...KDF_FLOOR,
      salt: randomBytes(32),
    })

    const h = openExport(dest)
    expect(h.header.formatVersion).toBe(FORMAT_VERSION)
    expect(h.header.formatVersion).toBe(3)
    expect(h.db.pragma('user_version', { simple: true })).toBe(3)
    expect(h.header.vaultKind).toBe(2)
    expect(h.header.recoveryPk).toBeNull()
    expect(h.header.recoveryEnc).toBeNull()
    expect(h.header.recoveryCt).toBeNull()

    const { items, damaged } = await readExport(h, 'export-pw')
    expect(damaged).toBe(0)
    expect(items).toHaveLength(1)
    expect(items[0]!.id.equals(id)).toBe(true)
    expect(items[0]!.meta.equals(meta)).toBe(true)
    expect(items[0]!.secret.equals(secret)).toBe(true)
    closeVault(h)
  })

  it('rejects wrong export password with WRONG_PASSWORD', async () => {
    const dest = tmpVaultPath('out.stash')
    await writeExport([], 'right-pw', dest, { ...KDF_FLOOR, salt: randomBytes(32) })
    const h = openExport(dest)
    await expect(readExport(h, 'wrong-pw')).rejects.toMatchObject({ code: 'WRONG_PASSWORD' })
    closeVault(h)
  })

  it('rejects > 100 MiB import with FILE_TOO_LARGE and vault_kind = 1 with NOT_A_VAULT', () => {
    const big = tmpVaultPath('big.stash')
    writeFileSync(big, 'not sqlite')
    truncateSync(big, 100 * 1024 * 1024 + 1)
    expect(() => openExport(big)).toThrow(expect.objectContaining({ code: 'FILE_TOO_LARGE' }))

    const live = makeVault(1)
    expect(() => openExport(live.path)).toThrow(expect.objectContaining({ code: 'NOT_A_VAULT' }))
  })

  it('still opens and reads legacy v1 and v2 export files', async () => {
    for (const version of [1, 2] as const) {
      const legacy = await buildLegacyVault({
        version,
        vaultKind: 2,
        password: 'legacy-export-pw',
        withRecovery: false,
      })
      const h = openExport(legacy.vaultPath)
      expect(h.header.formatVersion).toBe(version)
      const { items, damaged } = await readExport(h, 'legacy-export-pw')
      expect(damaged).toBe(0)
      expect(items.length).toBeGreaterThan(0)
      closeVault(h)
    }
  })
})
