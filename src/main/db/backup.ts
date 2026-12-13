// Backups (PRD AC-25, AC-42, AC-80; ADR 0003 sections 6 and 8; ADR 0004 sections 3 and 4):
// verified copies of vault.db, the 7 most recent kept, re-encrypted at every credential event.
import { chmodSync, copyFileSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Header } from '../crypto/header'
import { DbError } from './errors'
import { openVault, type VaultHandle } from './open'
import { checkHeaderMac, closeVault } from './repo'
import { rewriteAll } from './rotate'

export const KEEP = 7
const PRE_UPGRADE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const NAME = /^vault\.db\.bak\.(\d+)$/
const SAFETY = /^vault\.db\.before-restore\.(\d+)$/
const PRE_UPGRADE = /^vault\.db\.pre-upgrade\.(\d+)$/

export interface BackupInfo {
  index: number
  createdAt: string
  path: string
  preUpgrade?: boolean
}

export interface ItemRow {
  id: Buffer
  meta: Buffer
  secret: Buffer
}

export type BackupTarget = number | { index?: number; preUpgrade?: boolean }

function matchingFiles(dir: string, pattern: RegExp): { path: string; t: number }[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map((f) => ({ f, m: pattern.exec(f) }))
    .filter((x): x is { f: string; m: RegExpExecArray } => x.m !== null)
    .map((x) => ({ path: join(dir, x.f), t: Number(x.m[1]) }))
    .sort((a, b) => b.t - a.t)
}

export function listBackups(dir: string): BackupInfo[] {
  const regular = matchingFiles(dir, NAME).map((x, i) => ({
    index: i + 1,
    createdAt: new Date(x.t).toISOString(),
    path: x.path,
  }))
  const preUpgrade = matchingFiles(dir, PRE_UPGRADE).map((x, i) => ({
    index: regular.length + i + 1,
    createdAt: new Date(x.t).toISOString(),
    path: x.path,
    preUpgrade: true as const,
  }))
  return [...regular, ...preUpgrade]
}

function readItemRows(h: VaultHandle): ItemRow[] {
  return h.db.prepare('SELECT id, meta, secret FROM items ORDER BY id').all() as ItemRow[]
}

/**
 * ADR 0004 section 3 step 1: opens as untrusted, passes header_mac under DEK, and compares every
 * items row byte-for-byte against expectedItems (no item decryption, so damaged rows never fail).
 */
export function verify(path: string, dek: Buffer, expectedItems?: ItemRow[]): void {
  const h = openVault(path, 'ro')
  try {
    checkHeaderMac(h, dek)
    const actual = readItemRows(h)
    if (expectedItems !== undefined) {
      const expected = [...expectedItems].sort((a, b) => Buffer.compare(a.id, b.id))
      if (actual.length !== expected.length) throw new DbError('CORRUPT_VAULT')
      for (let i = 0; i < actual.length; i++) {
        const a = actual[i]!
        const e = expected[i]!
        if (!a.id.equals(e.id) || !a.meta.equals(e.meta) || !a.secret.equals(e.secret)) {
          throw new DbError('CORRUPT_VAULT')
        }
      }
    }
  } finally {
    closeVault(h)
  }
}

function uniquePath(dir: string, prefix: string, now: number): string {
  let t = now
  while (existsSync(join(dir, `${prefix}.${t}`))) t++
  return join(dir, `${prefix}.${t}`)
}

function vacuumAndVerify(h: VaultHandle, dek: Buffer, dest: string): void {
  const expected = readItemRows(h)
  try {
    h.db.prepare('VACUUM INTO ?').run(dest)
    if (process.platform !== 'win32') chmodSync(dest, 0o600)
    verify(dest, dek, expected)
  } catch {
    rmSync(dest, { force: true })
    throw new DbError('IO')
  }
}

/** Writes a verified copy, then keeps only the 7 most recent regular backups. */
export function takeBackup(h: VaultHandle, dek: Buffer, dir: string, now = Date.now()): string {
  const dest = uniquePath(dir, 'vault.db.bak', now)
  vacuumAndVerify(h, dek, dest)
  for (const old of listBackups(dir)
    .filter((b) => !b.preUpgrade)
    .slice(KEEP)) {
    rmSync(old.path, { force: true })
  }
  return dest
}

/**
 * ADR 0004 section 3 step 1 & section 4: creates a verified vault.db.pre-upgrade.<ms> copy
 * before header migration. Excluded from KEEP = 7 and from rotateBackups.
 */
export function takePreUpgradeBackup(
  h: VaultHandle,
  dek: Buffer,
  dir: string,
  now = Date.now(),
): string {
  const dest = uniquePath(dir, 'vault.db.pre-upgrade', now)
  vacuumAndVerify(h, dek, dest)
  return dest
}

/**
 * ADR 0004 section 4: sweeps pre-upgrade backups whose age >= 30 days or whose header_mac fails
 * under the live DEK (retired DEK after password change, recovery, or seal-count rotation).
 */
export function sweepPreUpgradeBackups(dir: string, dek: Buffer, now = Date.now()): void {
  for (const { path, t } of matchingFiles(dir, PRE_UPGRADE)) {
    if (now - t >= PRE_UPGRADE_MAX_AGE_MS) {
      try {
        rmSync(path, { force: true })
      } catch {
        // Best-effort sweep.
      }
      continue
    }
    let h: VaultHandle | null = null
    try {
      h = openVault(path, 'ro')
    } catch {
      continue // Transient error (locked/permissions): keep and retry on a later unlock.
    }
    try {
      checkHeaderMac(h, dek)
    } catch {
      closeVault(h)
      h = null
      try {
        rmSync(path, { force: true })
      } catch {
        // Best-effort sweep.
      }
    } finally {
      if (h) closeVault(h)
    }
  }
}

/** ADR 0004 section 4: deletes pre-upgrade backups immediately after a credential event commits. */
export function deletePreUpgradeBackups(dir: string): void {
  for (const { path } of matchingFiles(dir, PRE_UPGRADE)) {
    try {
      rmSync(path, { force: true })
    } catch {
      // Deletion never blocks a credential event; the unlock sweep catches leftovers.
    }
  }
}

/** True when no regular backup exists yet for today's local calendar day (AC-25). */
export function needsDailyBackup(dir: string, now = new Date()): boolean {
  const newest = listBackups(dir).find((b) => !b.preUpgrade)
  if (!newest) return true
  return new Date(newest.createdAt).toDateString() !== now.toDateString()
}

/** Kept backups plus restore safety copies: every copy of this vault that must follow its keys. */
export function copiesOf(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => NAME.test(f) || SAFETY.test(f))
    .map((f) => join(dir, f))
}

/**
 * At a credential event every copy is re-sealed under the new DEK and header, so none stays
 * readable with an old password or code (ADR 0003 section 6). Runs after the vault itself has
 * committed and after a fresh verified backup exists. A copy is removed only when it definitely
 * belongs to neither key (its header MAC fails under both); a transient error keeps it.
 * Never throws: the caller has already committed.
 */
export function rotateBackups(
  dir: string,
  oldDek: Buffer,
  newDek: Buffer,
  newHeader: Header,
  keep?: string,
): void {
  let paths: string[]
  try {
    paths = copiesOf(dir)
  } catch {
    return
  }
  for (const path of paths) {
    if (path === keep) continue
    let h: VaultHandle | null = null
    try {
      h = openVault(path, 'rw')
    } catch {
      continue // unreadable right now (locked by another program, permissions): keep it
    }
    try {
      // Another vault's copy (one set aside earlier) is never this vault's to rotate or delete.
      if (!h.header.vaultId.equals(newHeader.vaultId)) continue
      try {
        checkHeaderMac(h, oldDek)
      } catch {
        try {
          checkHeaderMac(h, newDek)
          continue // already under the new key
        } catch {
          // Under neither key: a stale copy that no current credential can open.
          closeVault(h)
          h = null
          try {
            rmSync(path, { force: true })
          } catch {
            // keep it
          }
          continue
        }
      }
      rewriteAll(h, oldDek, newDek, { ...newHeader, vaultId: h.header.vaultId })
    } catch {
      // Transient failure: the copy keeps its old key and is retried at the next credential event.
    } finally {
      if (h) closeVault(h)
    }
  }
}

/** Header MAC under the current DEK, for the Backups list's "Verified" (Stage 7 review). */
export function backupVerified(path: string, dek: Buffer): boolean {
  try {
    const h = openVault(path, 'ro')
    try {
      checkHeaderMac(h, dek)
      return true
    } finally {
      closeVault(h)
    }
  } catch {
    return false
  }
}

function resolveBackup(dir: string, target: BackupTarget): BackupInfo {
  const all = listBackups(dir)
  if (typeof target === 'number') {
    const b = all.find((x) => !x.preUpgrade && x.index === target)
    if (!b) throw new DbError('NOT_FOUND')
    return b
  }
  if (target.preUpgrade && target.index !== undefined) throw new DbError('IO')
  if (target.preUpgrade) {
    const b = all.find((x) => x.preUpgrade)
    if (!b) throw new DbError('NOT_FOUND')
    return b
  }
  if (target.index !== undefined) {
    const b = all.find((x) => !x.preUpgrade && x.index === target.index)
    if (!b) throw new DbError('NOT_FOUND')
    return b
  }
  throw new DbError('NOT_FOUND')
}

/** AC-42, AC-80: keep a safety copy of the current file, then put the backup in its place. */
export function restoreBackup(
  dir: string,
  vaultPath: string,
  target: BackupTarget,
  now = Date.now(),
): void {
  const b = resolveBackup(dir, target)
  if (existsSync(vaultPath)) {
    const safety = join(dir, `vault.db.before-restore.${now}`)
    copyFileSync(vaultPath, safety)
    if (process.platform !== 'win32') chmodSync(safety, 0o600)
  }
  const tmp = `${vaultPath}.restore.tmp`
  copyFileSync(b.path, tmp)
  if (process.platform !== 'win32') chmodSync(tmp, 0o600)
  rmSync(`${vaultPath}-journal`, { force: true })
  renameSync(tmp, vaultPath)
}
