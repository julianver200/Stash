import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { wrapDek } from '../crypto/dek'
import { encodeH } from '../crypto/header'
import { deriveKek, KDF_FLOOR } from '../crypto/kdf'
import {
  backupVerified,
  deletePreUpgradeBackups,
  KEEP,
  listBackups,
  needsDailyBackup,
  restoreBackup,
  rotateBackups,
  sweepPreUpgradeBackups,
  takeBackup,
  takePreUpgradeBackup,
  verify,
} from './backup'
import { buildLegacyVault, makeVault, tamper } from './fixtures/build'
import { openVault } from './open'
import { checkHeaderMac, closeVault, putItem } from './repo'
import { FORMAT_VERSION } from './schema'

const DAY_MS = 24 * 60 * 60 * 1000
const posix = process.platform !== 'win32' && process.getuid?.() !== 0

describe('backup verification (ADR 0004 section 3 step 1, AC-80)', () => {
  it('verify passes without decrypting items even when the lowest-id item is damaged', async () => {
    const legacy = await buildLegacyVault({
      version: 1,
      password: 'pw',
      damageLowestId: true,
    })
    const h = openVault(legacy.vaultPath, 'rw')
    checkHeaderMac(h, legacy.dek)

    const bakPath = takeBackup(h, legacy.dek, legacy.dir, 1_700_000_000_000)
    expect(existsSync(bakPath)).toBe(true)
    expect(backupVerified(bakPath, legacy.dek)).toBe(true)

    const prePath = takePreUpgradeBackup(h, legacy.dek, legacy.dir, 1_700_000_001_000)
    expect(existsSync(prePath)).toBe(true)
    if (posix) expect(statSync(prePath).mode & 0o777).toBe(0o600)
    closeVault(h)

    expect(() => verify(prePath, legacy.dek)).not.toThrow()
  })

  it('verify fails when backup items differ byte-for-byte from expected items', () => {
    const v = makeVault()
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)
    const id = randomBytes(16)
    const meta = randomBytes(92)
    const secret = randomBytes(92)
    putItem(h, id, meta, secret, 2)
    const bak = takeBackup(h, v.dek, dirname(v.path), 1_700_000_000_000)
    closeVault(h)

    const wrongSecret = Buffer.from(secret)
    wrongSecret[0]! ^= 0xff
    expect(() => verify(bak, v.dek, [{ id, meta, secret: wrongSecret }])).toThrow(
      expect.objectContaining({ code: 'CORRUPT_VAULT' }),
    )
    expect(() => verify(bak, v.dek, [])).toThrow(expect.objectContaining({ code: 'CORRUPT_VAULT' }))
    expect(() => verify(bak, v.dek, [{ id, meta, secret }])).not.toThrow()
  })
})

describe('pre-upgrade backups, KEEP = 7 exclusion, rotation, and restore (ADR 0004 section 4)', () => {
  it('excludes pre-upgrade backups from KEEP = 7, needsDailyBackup, and rotateBackups', () => {
    const v = makeVault()
    const dir = dirname(v.path)
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)

    const base = 1_700_000_000_000
    const prePath = takePreUpgradeBackup(h, v.dek, dir, base)
    expect(needsDailyBackup(dir, new Date(base))).toBe(true)

    for (let i = 1; i <= KEEP + 2; i++) {
      takeBackup(h, v.dek, dir, base + i * 1000)
    }
    expect(needsDailyBackup(dir, new Date(base + 1000))).toBe(false)

    const listed = listBackups(dir)
    const regular = listed.filter((b) => !b.preUpgrade)
    const pre = listed.filter((b) => b.preUpgrade)
    expect(regular).toHaveLength(KEEP)
    expect(pre).toHaveLength(1)
    expect(pre[0]!.path).toBe(prePath)
    expect(existsSync(prePath)).toBe(true)

    const newDek = randomBytes(32)
    const nextHeader = {
      ...h.header,
      kdfSalt: randomBytes(32),
      dekWrap: randomBytes(60),
      sealCount: 0,
    }
    rotateBackups(dir, v.dek, newDek, nextHeader)
    closeVault(h)

    // Regular backups rotated to newDek; pre-upgrade backup stayed untouched under old DEK.
    expect(backupVerified(regular[0]!.path, newDek)).toBe(true)
    expect(backupVerified(prePath, v.dek)).toBe(true)
    expect(backupVerified(prePath, newDek)).toBe(false)
  })

  it('takePreUpgradeBackup cleans up unverified destination and throws IO on verification error', () => {
    const v = makeVault()
    const dir = dirname(v.path)
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)

    expect(() => takePreUpgradeBackup(h, randomBytes(32), dir, 1_700_000_000_000)).toThrow(
      expect.objectContaining({ code: 'IO' }),
    )
    expect(existsSync(join(dir, 'vault.db.pre-upgrade.1700000000000'))).toBe(false)
    closeVault(h)
  })

  it('restoreBackup supports numeric index, { index }, and { preUpgrade: true }', () => {
    const v = makeVault()
    const dir = dirname(v.path)
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)
    const id1 = randomBytes(16)
    putItem(h, id1, randomBytes(92), randomBytes(92), 2)
    takePreUpgradeBackup(h, v.dek, dir, 1_700_000_000_000)

    const id2 = randomBytes(16)
    putItem(h, id2, randomBytes(92), randomBytes(92), 2)
    takeBackup(h, v.dek, dir, 1_700_000_005_000)

    const id3 = randomBytes(16)
    putItem(h, id3, randomBytes(92), randomBytes(92), 2)
    closeVault(h)

    // Restore regular backup by number (backward compatible)
    restoreBackup(dir, v.path, 1, 1_700_000_010_000)
    let reopened = openVault(v.path, 'rw')
    expect(reopened.header.sealCount).toBe(4)
    closeVault(reopened)

    // Restore regular backup by object { index: 1 }
    restoreBackup(dir, v.path, { index: 1 }, 1_700_000_011_000)
    reopened = openVault(v.path, 'rw')
    expect(reopened.header.sealCount).toBe(4)
    closeVault(reopened)

    // Restore pre-upgrade backup by { preUpgrade: true }
    restoreBackup(dir, v.path, { preUpgrade: true }, 1_700_000_012_000)
    reopened = openVault(v.path, 'rw')
    expect(reopened.header.sealCount).toBe(2)
    closeVault(reopened)
  })

  it('restoreBackup throws NOT_FOUND when { index } requested and only pre-upgrade exists', () => {
    const v = makeVault()
    const dir = dirname(v.path)
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)
    takePreUpgradeBackup(h, v.dek, dir, 1_700_000_000_000)
    closeVault(h)

    expect(() => restoreBackup(dir, v.path, 1)).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    )
    expect(() => restoreBackup(dir, v.path, { index: 1 })).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    )
  })

  it('sweepPreUpgradeBackups deletes files >= 30 days old or with failing header_mac, keeps valid ones < 30 days', () => {
    const v = makeVault()
    const dir = dirname(v.path)
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)
    const t0 = 1_700_000_000_000
    const prePath = takePreUpgradeBackup(h, v.dek, dir, t0)
    closeVault(h)

    // 29d 23h 59m 59.999s -> kept
    sweepPreUpgradeBackups(dir, v.dek, t0 + 30 * DAY_MS - 1)
    expect(existsSync(prePath)).toBe(true)

    // Wrong DEK (retired DEK) -> swept immediately
    const otherCopy = takePreUpgradeBackup(
      (() => {
        const hh = openVault(v.path, 'rw')
        checkHeaderMac(hh, v.dek)
        return hh
      })(),
      v.dek,
      dir,
      t0 + 1000,
    )
    expect(existsSync(otherCopy)).toBe(true)
    sweepPreUpgradeBackups(dir, randomBytes(32), t0 + 2000)
    expect(existsSync(prePath)).toBe(false)
    expect(existsSync(otherCopy)).toBe(false)

    // Recreate and verify exact 30-day boundary deletes
    const hh2 = openVault(v.path, 'rw')
    checkHeaderMac(hh2, v.dek)
    const p30 = takePreUpgradeBackup(hh2, v.dek, dir, t0 + 5000)
    closeVault(hh2)
    sweepPreUpgradeBackups(dir, v.dek, t0 + 5000 + 30 * DAY_MS)
    expect(existsSync(p30)).toBe(false)
  })

  it.skipIf(!posix)(
    'sweepPreUpgradeBackups keeps unreadable pre-upgrade file on transient IO error',
    () => {
      const v = makeVault()
      const dir = dirname(v.path)
      const h = openVault(v.path, 'rw')
      checkHeaderMac(h, v.dek)
      const t0 = 1_700_000_000_000
      const prePath = takePreUpgradeBackup(h, v.dek, dir, t0)
      closeVault(h)

      chmodSync(prePath, 0o000)
      try {
        sweepPreUpgradeBackups(dir, v.dek, t0 + 1000)
        expect(existsSync(prePath)).toBe(true)
      } finally {
        chmodSync(prePath, 0o600)
      }
    },
  )

  it('deletePreUpgradeBackups removes all pre-upgrade files and preserves regular & safety copies', () => {
    const v = makeVault()
    const dir = dirname(v.path)
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)
    const pre = takePreUpgradeBackup(h, v.dek, dir, 1_700_000_000_000)
    const bak = takeBackup(h, v.dek, dir, 1_700_000_001_000)
    closeVault(h)
    restoreBackup(dir, v.path, 1, 1_700_000_002_000)
    const safety = join(dir, 'vault.db.before-restore.1700000002000')

    deletePreUpgradeBackups(dir)
    expect(existsSync(pre)).toBe(false)
    expect(existsSync(bak)).toBe(true)
    expect(existsSync(safety)).toBe(true)
  })

  it('rotateBackups upgrades v1 kept backups to FORMAT_VERSION via rewriteAll', async () => {
    const legacy = await buildLegacyVault({
      version: 1,
      password: 'old',
      keptBackups: 2,
    })
    const newDek = randomBytes(32)
    const kek = await deriveKek('new', { ...KDF_FLOOR, salt: randomBytes(32) })
    const newHeader = {
      ...legacy.header,
      formatVersion: FORMAT_VERSION,
      kdfSalt: randomBytes(32),
      sealCount: 0,
    }
    newHeader.dekWrap = wrapDek(kek, encodeH(newHeader), newDek)
    kek.fill(0)

    rotateBackups(legacy.dir, legacy.dek, newDek, newHeader)

    for (const b of listBackups(legacy.dir)) {
      const bh = openVault(b.path, 'ro')
      expect(bh.header.formatVersion).toBe(FORMAT_VERSION)
      expect(bh.db.pragma('user_version', { simple: true })).toBe(FORMAT_VERSION)
      checkHeaderMac(bh, newDek)
      closeVault(bh)
    }
    // Check legacy vault itself was untouched
    const lh = openVault(legacy.vaultPath, 'ro')
    expect(lh.header.formatVersion).toBe(1)
    expect(readFileSync(legacy.vaultPath).length).toBeGreaterThan(0)
    closeVault(lh)
  })

  it('tampering header_mac in pre-upgrade backup fails backupVerified', () => {
    const v = makeVault()
    const dir = dirname(v.path)
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)
    const pre = takePreUpgradeBackup(h, v.dek, dir, 1_700_000_000_000)
    closeVault(h)

    tamper(pre, (db) => db.exec('UPDATE vault_meta SET header_mac = randomblob(32)'))
    expect(backupVerified(pre, v.dek)).toBe(false)
  })
})
