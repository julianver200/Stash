// Test fixtures: real format-v1 vaults built through the repo, then mutated on disk.
import Database from 'better-sqlite3'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Header } from '../../crypto/header'
import { closeVault, createVault } from '../repo'

export function tmpVaultPath(name = 'vault.db'): string {
  return join(mkdtempSync(join(tmpdir(), 'stash-db-')), name)
}

export function sampleHeader(kind: 1 | 2 = 1): Header {
  const recovery = kind === 1
  return {
    formatVersion: 1,
    vaultKind: kind,
    vaultId: randomBytes(16),
    kdfAlg: 1,
    kdfMKib: 65536,
    kdfT: 3,
    kdfP: 4,
    kdfSalt: randomBytes(32),
    dekWrap: randomBytes(60),
    recoveryPk: recovery ? randomBytes(32) : null,
    recoveryEnc: recovery ? randomBytes(32) : null,
    recoveryCt: recovery ? randomBytes(48) : null,
    sealCount: 0,
  }
}

/** Creates a valid vault file and returns its path, DEK, and header. */
export function makeVault(kind: 1 | 2 = 1) {
  const path = tmpVaultPath()
  const header = sampleHeader(kind)
  const dek = randomBytes(32)
  closeVault(createVault(path, header, dek))
  return { path, header, dek }
}

/** Opens a fixture raw, with CHECK constraints off, to plant corruption a real write never could. */
export function tamper(path: string, fn: (db: Database.Database) => void): void {
  const db = new Database(path)
  db.pragma('trusted_schema = OFF')
  db.pragma('ignore_check_constraints = ON')
  fn(db)
  db.close()
}
