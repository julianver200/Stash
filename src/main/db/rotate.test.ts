import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { headerMac } from '../crypto/header'
import { openItem, sealItem } from '../crypto/item'
import { subkeys } from '../crypto/subkeys'
import { buildLegacyVault, makeVault } from './fixtures/build'
import { openVault } from './open'
import { checkHeaderMac, closeVault, putItem, readAllMeta, readSecret } from './repo'
import { rewriteAll } from './rotate'
import { FORMAT_VERSION } from './schema'

function seeded() {
  const v = makeVault()
  const h = openVault(v.path, 'rw')
  checkHeaderMac(h, v.dek)
  const k = subkeys(v.dek, v.header.vaultId)
  const id = randomBytes(16)
  putItem(
    h,
    id,
    sealItem(k.meta, v.header.vaultId, id, 'meta', Buffer.from('{"m":1}')),
    sealItem(k.secret, v.header.vaultId, id, 'secret', Buffer.from('{"s":1}')),
    2,
  )
  return { ...v, h, id }
}

describe('rewriteAll (ADR 0003 section 6)', () => {
  it('re-seals every item under the new DEK, resets seal_count, and writes a new header MAC', () => {
    const v = seeded()
    const newDek = randomBytes(32)
    const newHeader = {
      ...v.h.header,
      dekWrap: randomBytes(60),
      kdfSalt: randomBytes(32),
      sealCount: 0,
    }
    rewriteAll(v.h, v.dek, newDek, newHeader)
    closeVault(v.h)

    const h2 = openVault(v.path, 'rw')
    expect(h2.header.sealCount).toBe(2)
    expect(() => checkHeaderMac(h2, v.dek)).toThrow(
      expect.objectContaining({ code: 'CORRUPT_VAULT' }),
    )
    checkHeaderMac(h2, newDek)
    const k = subkeys(newDek, v.header.vaultId)
    const [row] = readAllMeta(h2)
    expect(openItem(k.meta, v.header.vaultId, row!.id, 'meta', row!.meta).toString()).toBe(
      '{"m":1}',
    )
    expect(
      openItem(k.secret, v.header.vaultId, v.id, 'secret', readSecret(h2, v.id)).toString(),
    ).toBe('{"s":1}')
    // The old DEK opens nothing any more.
    const old = subkeys(v.dek, v.header.vaultId)
    expect(() => openItem(old.meta, v.header.vaultId, row!.id, 'meta', row!.meta)).toThrow()
    expect(headerMac(k.header, h2.header).equals(h2.mac)).toBe(true)
    closeVault(h2)
  })

  it('is all-or-nothing: a failure mid-rewrite leaves the old vault exactly as it was', () => {
    const v = seeded()
    const before = readAllMeta(v.h).map((r) => r.meta.toString('hex'))
    const newHeader = { ...v.h.header, dekWrap: randomBytes(60), sealCount: 0 }
    expect(() =>
      rewriteAll(v.h, v.dek, randomBytes(32), newHeader, () => {
        throw new Error('crash between rows')
      }),
    ).toThrow()
    expect(readAllMeta(v.h).map((r) => r.meta.toString('hex'))).toEqual(before)
    closeVault(v.h)
    const h2 = openVault(v.path, 'rw')
    checkHeaderMac(h2, v.dek)
    closeVault(h2)
  })

  it('updates format_version and PRAGMA user_version from next.formatVersion (upgrading a v1 handle)', async () => {
    const legacy = await buildLegacyVault({ version: 1, password: 'old' })
    const h = openVault(legacy.vaultPath, 'rw')
    checkHeaderMac(h, legacy.dek)
    const newDek = randomBytes(32)
    const nextHeader = {
      ...h.header,
      formatVersion: FORMAT_VERSION,
      dekWrap: randomBytes(60),
      kdfSalt: randomBytes(32),
      sealCount: 0,
    }
    rewriteAll(h, legacy.dek, newDek, nextHeader)
    expect(h.header.formatVersion).toBe(FORMAT_VERSION)
    expect(h.db.pragma('user_version', { simple: true })).toBe(FORMAT_VERSION)
    closeVault(h)

    const h2 = openVault(legacy.vaultPath, 'rw')
    expect(h2.header.formatVersion).toBe(FORMAT_VERSION)
    expect(h2.db.pragma('user_version', { simple: true })).toBe(FORMAT_VERSION)
    checkHeaderMac(h2, newDek)
    closeVault(h2)
  })

  it('rolls back format_version and user_version if rewriteAll fails', async () => {
    const legacy = await buildLegacyVault({ version: 1, password: 'old' })
    const h = openVault(legacy.vaultPath, 'rw')
    checkHeaderMac(h, legacy.dek)
    const nextHeader = {
      ...h.header,
      formatVersion: FORMAT_VERSION,
      dekWrap: randomBytes(60),
      kdfSalt: randomBytes(32),
      sealCount: 0,
    }
    expect(() =>
      rewriteAll(h, legacy.dek, randomBytes(32), nextHeader, () => {
        throw new Error('fail mid-rewrite')
      }),
    ).toThrow()
    expect(h.header.formatVersion).toBe(1)
    expect(h.db.pragma('user_version', { simple: true })).toBe(1)
    closeVault(h)

    const h2 = openVault(legacy.vaultPath, 'rw')
    expect(h2.header.formatVersion).toBe(1)
    expect(h2.db.pragma('user_version', { simple: true })).toBe(1)
    checkHeaderMac(h2, legacy.dek)
    closeVault(h2)
  })
})
