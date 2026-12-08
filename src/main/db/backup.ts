// Backups (PRD AC-25, AC-42; ADR 0003 sections 6 and 8): verified copies of vault.db, the 7 most
// recent kept, re-encrypted at every credential event so each opens with the current password.
import { chmodSync, copyFileSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Header } from '../crypto/header'
import { openItem } from '../crypto/item'
import { subkeys, zeroSubkeys } from '../crypto/subkeys'
import { DbError } from './errors'
import { openVault, type VaultHandle } from './open'
import { checkHeaderMac, closeVault, readAllMeta } from './repo'
import { rewriteAll } from './rotate'

export const KEEP = 7
const NAME = /^vault\.db\.bak\.(\d+)$/

export interface BackupInfo {
  index: number
  createdAt: string
  path: string
}

export function listBackups(dir: string): BackupInfo[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map((f) => ({ f, m: NAME.exec(f) }))
    .filter((x): x is { f: string; m: RegExpExecArray } => x.m !== null)
    .map((x) => ({ path: join(dir, x.f), t: Number(x.m[1]) }))
    .sort((a, b) => b.t - a.t)
    .map((x, i) => ({ index: i + 1, createdAt: new Date(x.t).toISOString(), path: x.path }))
}

/** A backup opens as an untrusted file, passes its header MAC, and decrypts an item. */
function verify(path: string, dek: Buffer): void {
  const h = openVault(path, 'ro')
  try {
    checkHeaderMac(h, dek)
    const k = subkeys(dek, h.header.vaultId)
    try {
      const [row] = readAllMeta(h)
      if (row) openItem(k.meta, h.header.vaultId, row.id, 'meta', row.meta)
    } finally {
      zeroSubkeys(k)
    }
  } finally {
    closeVault(h)
  }
}

/** Writes a verified copy, then keeps only the 7 most recent. */
export function takeBackup(h: VaultHandle, dek: Buffer, dir: string, now = Date.now()): string {
  let t = now
  while (existsSync(join(dir, `vault.db.bak.${t}`))) t++
  const dest = join(dir, `vault.db.bak.${t}`)
  try {
    h.db.prepare('VACUUM INTO ?').run(dest)
    if (process.platform !== 'win32') chmodSync(dest, 0o600)
    verify(dest, dek)
  } catch {
    rmSync(dest, { force: true })
    throw new DbError('IO')
  }
  for (const old of listBackups(dir).slice(KEEP)) rmSync(old.path, { force: true })
  return dest
}

/** True when no backup exists yet for today's local calendar day (AC-25). */
export function needsDailyBackup(dir: string, now = new Date()): boolean {
  const newest = listBackups(dir)[0]
  if (!newest) return true
  return new Date(newest.createdAt).toDateString() !== now.toDateString()
}

const SAFETY = /^vault\.db\.before-restore\.\d+$/

/** Kept backups plus restore safety copies: every copy of this vault that must follow its keys. */
function copiesOf(dir: string): string[] {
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

/** AC-42: keep a safety copy of the current file, then put the backup in its place. */
export function restoreBackup(
  dir: string,
  vaultPath: string,
  index: number,
  now = Date.now(),
): void {
  const b = listBackups(dir).find((x) => x.index === index)
  if (!b) throw new DbError('NOT_FOUND')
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
