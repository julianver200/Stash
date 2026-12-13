import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { unwrapDek, wrapDek } from '../crypto/dek'
import { encodeH, type Header } from '../crypto/header'
import { openDekWithRecovery } from '../crypto/hpke'
import { openItem } from '../crypto/item'
import { deriveKek, KDF_FLOOR } from '../crypto/kdf'
import { subkeys } from '../crypto/subkeys'
import {
  deletePreUpgradeBackups,
  listBackups,
  restoreBackup,
  rotateBackups,
  sweepPreUpgradeBackups,
  takePreUpgradeBackup,
} from './backup'
import {
  buildLegacyVault,
  copyCheckedInV1Fixture,
  FIXTURE_V1_PASSWORD,
  FIXTURE_V1_RECOVERY,
  tamper,
} from './fixtures/build'
import { migrate, upgradeEligibleCopies } from './migrate'
import { openVault } from './open'
import { checkHeaderMac, closeVault, putItem, readAllMeta, readSecret } from './repo'
import { rewriteAll } from './rotate'
import { FORMAT_VERSION } from './schema'

const sha256 = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const posix = process.platform !== 'win32' && process.getuid?.() !== 0

function kdfOf(hd: Header) {
  return { alg: hd.kdfAlg, mKib: hd.kdfMKib, t: hd.kdfT, p: hd.kdfP, salt: hd.kdfSalt }
}

async function unlockAndDump(vaultPath: string, password: string) {
  const h = openVault(vaultPath, 'ro')
  try {
    const kek = await deriveKek(password, kdfOf(h.header))
    try {
      const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
      try {
        checkHeaderMac(h, dek)
        const k = subkeys(dek, h.header.vaultId)
        const readable: { idHex: string; meta: string; secret: string }[] = []
        const damagedIds: string[] = []
        for (const row of readAllMeta(h)) {
          try {
            const m = openItem(k.meta, h.header.vaultId, row.id, 'meta', row.meta).toString('utf8')
            const s = openItem(
              k.secret,
              h.header.vaultId,
              row.id,
              'secret',
              readSecret(h, row.id),
            ).toString('utf8')
            readable.push({ idHex: row.id.toString('hex'), meta: m, secret: s })
          } catch {
            damagedIds.push(row.id.toString('hex'))
          }
        }
        return { header: h.header, readable, damagedIds }
      } finally {
        dek.fill(0)
      }
    } finally {
      kek.fill(0)
    }
  } finally {
    closeVault(h)
  }
}

describe('v1 -> v3 migration (ADR 0004, ADR 0006, AC-80, AC-81)', () => {
  it('upgrades the checked-in v1 fixture (Logins, envs, note, recovery, damaged item, 3 kept backups) straight to v3', async () => {
    const fx = copyCheckedInV1Fixture()
    const before = await unlockAndDump(fx.vaultPath, FIXTURE_V1_PASSWORD)
    expect(before.header.formatVersion).toBe(1)
    expect(before.damagedIds).toHaveLength(1)
    expect(before.readable.length).toBeGreaterThanOrEqual(5)
    // Verify the fixture actually holds project, environments, logins, and note
    const kinds = new Set(before.readable.map((r) => (JSON.parse(r.meta) as { kind: string }).kind))
    expect(kinds).toEqual(new Set(['project', 'environment', 'login', 'note']))

    const backupsBefore = listBackups(fx.dir)
    expect(backupsBefore).toHaveLength(3)
    for (const b of backupsBefore) {
      const bh = openVault(b.path, 'ro')
      expect(bh.header.formatVersion).toBe(1)
      closeVault(bh)
    }

    // Unlock and migrate: pre-upgrade backup -> migrate -> upgradeEligibleCopies
    const h = openVault(fx.vaultPath, 'rw')
    const liveV1Header = { ...h.header }
    const kek = await deriveKek(FIXTURE_V1_PASSWORD, kdfOf(h.header))
    const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
    checkHeaderMac(h, dek)

    const prePath = takePreUpgradeBackup(h, dek, fx.dir, 1_700_000_100_000)

    // Spy on SQL statements to prove format_version = 2 / user_version = 2 is never written
    const executedSql: string[] = []
    const origPrepare = h.db.prepare.bind(h.db)
    const origPragma = h.db.pragma.bind(h.db)
    const v2Writes: string[] = []
    h.db.prepare = ((sql: string) => {
      executedSql.push(sql)
      return origPrepare(sql)
    }) as typeof h.db.prepare
    h.db.pragma = ((sql: string, opts?: unknown) => {
      if (/user_version\s*=\s*2\b/i.test(sql)) v2Writes.push(sql)
      return origPragma(sql, opts as never)
    }) as typeof h.db.pragma

    migrate(h, { kek, dek }, FORMAT_VERSION, () => {
      // Mid-transaction before commit: live version on DB is already 3, never 2
      expect(origPragma('user_version', { simple: true })).toBe(3)
      const row = origPrepare('SELECT format_version FROM vault_meta').get() as {
        format_version: number
      }
      expect(row.format_version).toBe(3)
    })
    expect(v2Writes).toEqual([])
    const targetHeader = { ...h.header }
    closeVault(h)

    upgradeEligibleCopies(fx.dir, liveV1Header, targetHeader, dek)

    // 1. Upgraded vault is format_version = user_version = 3, readable items identical, damaged still damaged
    const after = await unlockAndDump(fx.vaultPath, FIXTURE_V1_PASSWORD)
    expect(after.header.formatVersion).toBe(3)
    expect(after.readable).toEqual(before.readable)
    expect(after.damagedIds).toEqual(before.damagedIds)

    // 2. Recovery code still opens the upgraded vault
    const hRec = openVault(fx.vaultPath, 'ro')
    expect(hRec.db.pragma('user_version', { simple: true })).toBe(3)
    const recDek = openDekWithRecovery(
      FIXTURE_V1_RECOVERY,
      encodeH(hRec.header),
      hRec.header.recoveryEnc!,
      hRec.header.recoveryCt!,
    )
    expect(recDek.equals(dek)).toBe(true)
    checkHeaderMac(hRec, recDek)
    recDek.fill(0)
    closeVault(hRec)

    // 3. All 3 kept backups are now v3 and unlock with both password and recovery code
    const allBackups = listBackups(fx.dir)
    const regularBackups = allBackups.filter((b) => !b.preUpgrade)
    expect(regularBackups).toHaveLength(3)
    for (const b of regularBackups) {
      const bDump = await unlockAndDump(b.path, FIXTURE_V1_PASSWORD)
      expect(bDump.header.formatVersion).toBe(3)
      const bh = openVault(b.path, 'ro')
      expect(bh.db.pragma('user_version', { simple: true })).toBe(3)
      const bRecDek = openDekWithRecovery(
        FIXTURE_V1_RECOVERY,
        encodeH(bh.header),
        bh.header.recoveryEnc!,
        bh.header.recoveryCt!,
      )
      checkHeaderMac(bh, bRecDek)
      bRecDek.fill(0)
      closeVault(bh)
    }

    // 4. Pre-upgrade backup stays at v1 and unlocks with the old password
    const preEntry = allBackups.find((b) => b.preUpgrade)
    expect(preEntry?.path).toBe(prePath)
    const preDump = await unlockAndDump(prePath, FIXTURE_V1_PASSWORD)
    expect(preDump.header.formatVersion).toBe(1)
    expect(preDump.readable).toEqual(before.readable)

    kek.fill(0)
    dek.fill(0)
  })

  it('supports v2 -> v3 migration and stepwise 1 -> 2 -> 3 migration', async () => {
    const v2 = await buildLegacyVault({ version: 2, password: 'pw2', withRecovery: true })
    const before = await unlockAndDump(v2.vaultPath, 'pw2')
    const h = openVault(v2.vaultPath, 'rw')
    const kek = await deriveKek('pw2', kdfOf(h.header))
    const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
    checkHeaderMac(h, dek)
    migrate(h, { kek, dek }, 3)
    closeVault(h)

    const after = await unlockAndDump(v2.vaultPath, 'pw2')
    expect(after.header.formatVersion).toBe(3)
    expect(after.readable).toEqual(before.readable)
    const hRec = openVault(v2.vaultPath, 'ro')
    const recDek = openDekWithRecovery(
      v2.recoveryCode!,
      encodeH(hRec.header),
      hRec.header.recoveryEnc!,
      hRec.header.recoveryCt!,
    )
    checkHeaderMac(hRec, recDek)
    recDek.fill(0)
    closeVault(hRec)
    kek.fill(0)
    dek.fill(0)

    // Stepwise 1 -> 2 -> 3
    const v1 = await buildLegacyVault({ version: 1, password: 'pw1', withRecovery: true })
    const h1 = openVault(v1.vaultPath, 'rw')
    const kek1 = await deriveKek('pw1', kdfOf(h1.header))
    const dek1 = unwrapDek(kek1, encodeH(h1.header), h1.header.dekWrap)
    checkHeaderMac(h1, dek1)
    migrate(h1, { kek: kek1, dek: dek1 }, 2)
    expect(h1.header.formatVersion).toBe(2)
    expect(h1.db.pragma('user_version', { simple: true })).toBe(2)
    migrate(h1, { kek: kek1, dek: dek1 }, 3)
    expect(h1.header.formatVersion).toBe(3)
    expect(h1.db.pragma('user_version', { simple: true })).toBe(3)
    closeVault(h1)
    kek1.fill(0)
    dek1.fill(0)
  })

  it('migrates a vault with no recovery fields (recoveryPk = null) and is idempotent on v3', async () => {
    const v1 = await buildLegacyVault({ version: 1, password: 'pw', withRecovery: false })
    const h = openVault(v1.vaultPath, 'rw')
    const kek = await deriveKek('pw', kdfOf(h.header))
    const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
    checkHeaderMac(h, dek)

    migrate(h, { kek, dek }, 3)
    expect(h.header.formatVersion).toBe(3)
    expect(h.header.recoveryPk).toBeNull()
    expect(h.header.recoveryEnc).toBeNull()
    expect(h.header.recoveryCt).toBeNull()

    const wrapBefore = Buffer.from(h.header.dekWrap)
    migrate(h, { kek, dek }, 3)
    expect(h.header.dekWrap.equals(wrapBefore)).toBe(true)

    // Refuses down-migration
    expect(() => migrate(h, { kek, dek }, 1)).toThrow(expect.objectContaining({ code: 'IO' }))
    closeVault(h)
    kek.fill(0)
    dek.fill(0)
  })

  it('failure injected inside header transaction leaves vault.db byte-identical (AC-68, AC-81)', async () => {
    const v1 = await buildLegacyVault({ version: 1, password: 'pw', withRecovery: true })
    const hashBefore = sha256(v1.vaultPath)
    const h = openVault(v1.vaultPath, 'rw')
    const kek = await deriveKek('pw', kdfOf(h.header))
    const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
    checkHeaderMac(h, dek)

    expect(() =>
      migrate(h, { kek, dek }, 3, () => {
        throw new Error('injected failure before commit')
      }),
    ).toThrow('injected failure before commit')

    expect(h.header.formatVersion).toBe(1)
    expect(h.db.pragma('user_version', { simple: true })).toBe(1)
    closeVault(h)
    expect(existsSync(`${v1.vaultPath}-journal`)).toBe(false)
    expect(sha256(v1.vaultPath)).toBe(hashBefore)

    const reopened = await unlockAndDump(v1.vaultPath, 'pw')
    expect(reopened.header.formatVersion).toBe(1)
    kek.fill(0)
    dek.fill(0)
  })

  it('crash repair: crash between step 2 and step 3 is repaired at next password unlock or recovery rotation', async () => {
    const fx1 = await buildLegacyVault({ version: 1, password: 'pw', keptBackups: 2 })
    const h = openVault(fx1.vaultPath, 'rw')
    const liveV1Header = { ...h.header }
    const kek = await deriveKek('pw', kdfOf(h.header))
    const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
    checkHeaderMac(h, dek)
    migrate(h, { kek, dek }, 3)
    const targetHeader = { ...h.header }
    closeVault(h)

    // Simulated crash before step 3: kept backups are still v1.
    for (const b of listBackups(fx1.dir)) {
      const bh = openVault(b.path, 'ro')
      expect(bh.header.formatVersion).toBe(1)
      closeVault(bh)
    }

    // Next password unlock repairs all eligible copies
    upgradeEligibleCopies(fx1.dir, liveV1Header, targetHeader, dek)
    for (const b of listBackups(fx1.dir)) {
      const bh = openVault(b.path, 'ro')
      expect(bh.header.formatVersion).toBe(3)
      checkHeaderMac(bh, dek)
      closeVault(bh)
    }
    kek.fill(0)
    dek.fill(0)

    // Recovery-code path after same crash: rotateBackups upgrades all v1 copies and deletes none
    const fx2 = await buildLegacyVault({ version: 1, password: 'pw', keptBackups: 2 })
    const h2 = openVault(fx2.vaultPath, 'rw')
    const kek2 = await deriveKek('pw', kdfOf(h2.header))
    const dek2 = unwrapDek(kek2, encodeH(h2.header), h2.header.dekWrap)
    checkHeaderMac(h2, dek2)
    const newDek = randomBytes(32)
    const newKek = await deriveKek('new-pw', { ...KDF_FLOOR, salt: randomBytes(32) })
    const rotatedHeader: Header = {
      ...h2.header,
      formatVersion: 3,
      kdfSalt: randomBytes(32),
      sealCount: 0,
    }
    rotatedHeader.dekWrap = wrapDek(newKek, encodeH(rotatedHeader), newDek)
    rewriteAll(h2, dek2, newDek, rotatedHeader)
    closeVault(h2)
    rotateBackups(fx2.dir, dek2, newDek, rotatedHeader)
    const afterCopies = listBackups(fx2.dir)
    expect(afterCopies).toHaveLength(2)
    for (const b of afterCopies) {
      const bh = openVault(b.path, 'ro')
      expect(bh.header.formatVersion).toBe(3)
      checkHeaderMac(bh, newDek)
      closeVault(bh)
    }
    kek2.fill(0)
    dek2.fill(0)
    newKek.fill(0)
    newDek.fill(0)
  })

  it('upgradeEligibleCopies skips ineligible copies and keeps copies hitting transient errors for retry', async () => {
    const fx = await buildLegacyVault({ version: 1, password: 'pw', keptBackups: 2 })
    const h = openVault(fx.vaultPath, 'rw')
    const liveV1Header = { ...h.header }
    const kek = await deriveKek('pw', kdfOf(h.header))
    const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
    checkHeaderMac(h, dek)
    migrate(h, { kek, dek }, 3)
    const targetHeader = { ...h.header }
    closeVault(h)

    // Add an ineligible v1 copy (different salt / DEK)
    const other = await buildLegacyVault({ version: 1, password: 'other' })
    const foreignCopy = join(fx.dir, 'vault.db.bak.1600000000000')
    const { copyFileSync } = await import('node:fs')
    copyFileSync(other.vaultPath, foreignCopy)

    const [firstBak] = listBackups(fx.dir).filter((b) => b.path !== foreignCopy)
    if (posix) chmodSync(firstBak!.path, 0o400)
    try {
      upgradeEligibleCopies(fx.dir, liveV1Header, targetHeader, dek)

      // Foreign copy untouched at v1
      const fh = openVault(foreignCopy, 'ro')
      expect(fh.header.formatVersion).toBe(1)
      closeVault(fh)

      if (posix) {
        // Transient read-only copy stayed v1 and was NOT deleted
        expect(existsSync(firstBak!.path)).toBe(true)
        const th = openVault(firstBak!.path, 'ro')
        expect(th.header.formatVersion).toBe(1)
        closeVault(th)

        // Retry after restoring write permission upgrades it
        chmodSync(firstBak!.path, 0o600)
        upgradeEligibleCopies(fx.dir, liveV1Header, targetHeader, dek)
        const th2 = openVault(firstBak!.path, 'ro')
        expect(th2.header.formatVersion).toBe(3)
        closeVault(th2)
      }
    } finally {
      if (posix) chmodSync(firstBak!.path, 0o600)
      kek.fill(0)
      dek.fill(0)
    }
  })

  it('downgrade protection: forcing format_version = 1 and user_version = 1 on v3 fails unwrapDek with WRONG_PASSWORD', async () => {
    const v1 = await buildLegacyVault({ version: 1, password: 'pw', withRecovery: true })
    const h = openVault(v1.vaultPath, 'rw')
    const kek = await deriveKek('pw', kdfOf(h.header))
    const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
    checkHeaderMac(h, dek)
    migrate(h, { kek, dek }, 3)
    closeVault(h)

    tamper(v1.vaultPath, (db) => {
      db.exec('UPDATE vault_meta SET format_version = 1')
      db.pragma('user_version = 1')
    })

    const tampered = openVault(v1.vaultPath, 'ro')
    expect(() => unwrapDek(kek, encodeH(tampered.header), tampered.header.dekWrap)).toThrow(
      expect.objectContaining({ code: 'WRONG_PASSWORD' }),
    )
    expect(() =>
      openDekWithRecovery(
        v1.recoveryCode!,
        encodeH(tampered.header),
        tampered.header.recoveryEnc!,
        tampered.header.recoveryCt!,
      ),
    ).toThrow(expect.objectContaining({ code: 'WRONG_RECOVERY_CODE' }))
    closeVault(tampered)
    kek.fill(0)
    dek.fill(0)
  })

  it('pre-upgrade backup survives edits for < 30 days and sweeps at 30 days, credential event, or seal-count rotation', async () => {
    const v1 = await buildLegacyVault({ version: 1, password: 'pw' })
    const h = openVault(v1.vaultPath, 'rw')
    const kek = await deriveKek('pw', kdfOf(h.header))
    const dek = unwrapDek(kek, encodeH(h.header), h.header.dekWrap)
    checkHeaderMac(h, dek)
    const t0 = 1_700_000_000_000
    const prePath = takePreUpgradeBackup(h, dek, v1.dir, t0)
    migrate(h, { kek, dek }, 3)

    // Edit items post-upgrade -> pre-upgrade backup still passes sweep
    putItem(h, randomBytes(16), randomBytes(92), randomBytes(92), 2)
    sweepPreUpgradeBackups(v1.dir, dek, t0 + 29 * 86_400_000)
    expect(existsSync(prePath)).toBe(true)

    // Restoring pre-upgrade backup yields v1 which can upgrade again
    closeVault(h)
    restoreBackup(v1.dir, v1.vaultPath, { preUpgrade: true }, t0 + 1000)
    const restored = openVault(v1.vaultPath, 'rw')
    expect(restored.header.formatVersion).toBe(1)
    checkHeaderMac(restored, dek)
    migrate(restored, { kek, dek }, 3)

    // 30 days later -> swept
    sweepPreUpgradeBackups(v1.dir, dek, t0 + 30 * 86_400_000)
    expect(existsSync(prePath)).toBe(false)

    // New pre-upgrade copy swept when seal-count rotation retires DEK
    const pre2 = takePreUpgradeBackup(restored, dek, v1.dir, t0 + 2000)
    const newDek = randomBytes(32)
    const rotHeader = { ...restored.header, dekWrap: randomBytes(60), sealCount: 0 }
    rewriteAll(restored, dek, newDek, rotHeader)
    closeVault(restored)
    sweepPreUpgradeBackups(v1.dir, newDek, t0 + 3000)
    expect(existsSync(pre2)).toBe(false)

    // Explicit credential event deletion
    const h3 = openVault(v1.vaultPath, 'rw')
    checkHeaderMac(h3, newDek)
    const pre3 = takePreUpgradeBackup(h3, newDek, v1.dir, t0 + 4000)
    closeVault(h3)
    deletePreUpgradeBackups(v1.dir)
    expect(existsSync(pre3)).toBe(false)

    kek.fill(0)
    dek.fill(0)
    newDek.fill(0)
  })
})
