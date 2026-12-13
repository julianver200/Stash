// Untrusted open (ADR 0003 section 7, steps 1-7). Steps 8 (unlock) and 9 (header MAC) belong to
// the caller: VaultService derives the KEK, unwraps the DEK, then calls checkHeaderMac.
import Database from 'better-sqlite3'
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { CryptoError } from '../crypto/errors'
import type { Header } from '../crypto/header'
import { checkKdfParams } from '../crypto/kdf'
import { checkRecoveryFields } from '../crypto/recovery-fields'
import { DbError, toDbError } from './errors'
import {
  APPLICATION_ID,
  applyPragmas,
  EXPECTED_SCHEMA,
  MAGIC,
  MAX_IMPORT_BYTES,
  SQLITE_SIGNATURE,
  SUPPORTED_VERSION,
  type SchemaRow,
} from './schema'

/** 'rw' is the live vault.db; 'ro' a backup being verified; 'import' an export file. */
export type OpenMode = 'rw' | 'ro' | 'import'

export interface VaultHandle {
  db: Database.Database
  mode: OpenMode
  header: Header
  mac: Buffer
  /** Set only after checkHeaderMac passes; needed for every header write. Zeroed on close. */
  kHeader: Buffer | null
}

function readSignature(path: string, mode: OpenMode): void {
  let size: number
  try {
    size = statSync(path).size
  } catch {
    throw new DbError('IO')
  }
  if (mode === 'import' && size > MAX_IMPORT_BYTES) throw new DbError('FILE_TOO_LARGE')
  const sig = Buffer.alloc(SQLITE_SIGNATURE.length)
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    throw new DbError('IO')
  }
  try {
    if (readSync(fd, sig, 0, sig.length, 0) !== sig.length || !sig.equals(SQLITE_SIGNATURE)) {
      throw new DbError('NOT_A_VAULT')
    }
  } finally {
    closeSync(fd)
  }
}

function sameSchema(rows: SchemaRow[], expected: SchemaRow[]): boolean {
  return (
    rows.length === expected.length &&
    rows.every(
      (r, i) =>
        r.type === expected[i]!.type &&
        r.name === expected[i]!.name &&
        r.tbl_name === expected[i]!.tbl_name &&
        r.sql === expected[i]!.sql,
    )
  )
}

const isBlob = (v: unknown, len: number): v is Buffer => Buffer.isBuffer(v) && v.length === len
const toSafeInt = (v: unknown): number => {
  if (typeof v === 'bigint' && v >= 0n && v <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(v)
  throw new DbError('CORRUPT_VAULT')
}

function readValidatedHeader(db: Database.Database, mode: OpenMode, version: number) {
  const rows = db.prepare('SELECT * FROM vault_meta').safeIntegers(true).all() as Record<
    string,
    unknown
  >[]
  if (rows.length !== 1) throw new DbError('CORRUPT_VAULT')
  const r = rows[0]!
  if (r['singleton'] !== 1n || r['magic'] !== MAGIC) throw new DbError('CORRUPT_VAULT')
  if (toSafeInt(r['format_version']) !== version) throw new DbError('CORRUPT_VAULT')
  const kind = toSafeInt(r['vault_kind'])
  if (kind !== 1 && kind !== 2) throw new DbError('CORRUPT_VAULT')
  if ((mode === 'import') !== (kind === 2)) throw new DbError('NOT_A_VAULT')
  const header: Header = {
    formatVersion: version,
    vaultKind: kind,
    vaultId: r['vault_id'] as Buffer,
    kdfAlg: toSafeInt(r['kdf_alg']),
    kdfMKib: toSafeInt(r['kdf_m_kib']),
    kdfT: toSafeInt(r['kdf_t']),
    kdfP: toSafeInt(r['kdf_p']),
    kdfSalt: r['kdf_salt'] as Buffer,
    dekWrap: r['dek_wrap'] as Buffer,
    recoveryPk: (r['recovery_pk'] as Buffer | null) ?? null,
    recoveryEnc: (r['recovery_enc'] as Buffer | null) ?? null,
    recoveryCt: (r['recovery_ct'] as Buffer | null) ?? null,
    sealCount: toSafeInt(r['seal_count']),
  }
  const mac = r['header_mac']
  if (!isBlob(header.vaultId, 16) || !isBlob(header.dekWrap, 60) || !isBlob(mac, 32)) {
    throw new DbError('CORRUPT_VAULT')
  }
  for (const f of [header.recoveryPk, header.recoveryEnc, header.recoveryCt]) {
    if (f !== null && !Buffer.isBuffer(f)) throw new DbError('CORRUPT_VAULT')
  }
  checkKdfParams({
    alg: header.kdfAlg,
    mKib: header.kdfMKib,
    t: header.kdfT,
    p: header.kdfP,
    salt: header.kdfSalt,
  })
  checkRecoveryFields(header.recoveryPk, header.recoveryEnc, header.recoveryCt)
  if (kind === 2 && header.recoveryPk !== null) throw new DbError('CORRUPT_VAULT')
  return { header, mac }
}

/**
 * Steps 2-7 on the connection that will be returned, so nothing is checked on one connection and
 * used on another. The live vault opens read-write so SQLite can roll back a hot journal left by a
 * crash; backups and imports open read-only. Only trusted_schema is set before the checks; the
 * other pragmas (journal_mode may write) are applied after the file has passed.
 */
function inspect(db: Database.Database, mode: OpenMode) {
  db.pragma('trusted_schema = OFF')
  let quick: unknown
  try {
    // A crafted file's CHECK expressions must not run before its schema is rejected.
    db.pragma('ignore_check_constraints = ON')
    quick = db.pragma('quick_check', { simple: true })
  } catch {
    throw new DbError('CORRUPT_VAULT')
  } finally {
    db.pragma('ignore_check_constraints = OFF')
  }
  if (quick !== 'ok') throw new DbError('CORRUPT_VAULT')
  if (db.pragma('application_id', { simple: true }) !== APPLICATION_ID) {
    throw new DbError('NOT_A_VAULT')
  }
  const version = db.pragma('user_version', { simple: true }) as number
  if (version > SUPPORTED_VERSION) throw new DbError('NEWER_VERSION')
  const expected = version >= 1 ? EXPECTED_SCHEMA[version] : undefined
  if (!expected) throw new DbError('CORRUPT_VAULT')
  const rows = db
    .prepare('SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY name')
    .all() as SchemaRow[]
  if (!sameSchema(rows, expected)) throw new DbError('CORRUPT_VAULT')
  return readValidatedHeader(db, mode, version)
}

export function openVault(path: string, mode: OpenMode): VaultHandle {
  let db: Database.Database | null = null
  try {
    readSignature(path, mode)
    db = new Database(path, { readonly: mode !== 'rw', fileMustExist: true })
    const { header, mac } = inspect(db, mode)
    applyPragmas(db)
    return { db, mode, header, mac, kHeader: null }
  } catch (e) {
    db?.close()
    if (e instanceof CryptoError) throw new DbError('CORRUPT_VAULT')
    throw toDbError(e)
  }
}
