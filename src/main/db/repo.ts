// The SQLite repo (docs/technical/database.md, Interfaces). It sees only ciphertext; the header MAC
// is verified before any header write, and rewritten in the same transaction as each write.
import Database from 'better-sqlite3'
import { closeSync, existsSync, openSync, unlinkSync } from 'node:fs'
import { encodeH, headerMac, verifyHeaderMac, type Header } from '../crypto/header'
import { subkeys, zeroSubkeys } from '../crypto/subkeys'
import { DbError, toDbError } from './errors'
import type { VaultHandle } from './open'
import { APPLICATION_ID, applyPragmas, FORMAT_VERSION, ITEMS_DDL, VAULT_META_DDL } from './schema'

const MIN_BLOB = 92

function assertId(id: Buffer): void {
  if (!Buffer.isBuffer(id) || id.length !== 16) throw new DbError('NOT_FOUND')
}
function assertBlob(b: Buffer): void {
  if (!Buffer.isBuffer(b) || b.length < MIN_BLOB) throw new DbError('IO')
}

/**
 * Creates a new format-v3 file (mode 0600 on POSIX) with the header row and its MAC under the DEK.
 * Rejects headers whose formatVersion differs from FORMAT_VERSION instead of overriding silently.
 * Fails with EXISTS rather than overwrite. A failed create removes the partial file.
 */
export function createVault(path: string, header: Header, dek: Buffer): VaultHandle {
  if (header.formatVersion !== FORMAT_VERSION) throw new DbError('IO')
  if (existsSync(path)) throw new DbError('EXISTS')
  try {
    closeSync(openSync(path, 'wx', 0o600))
  } catch (e) {
    throw (e as { code?: string }).code === 'EEXIST' ? new DbError('EXISTS') : toDbError(e)
  }
  let db: Database.Database | null = null
  const k = subkeys(dek, header.vaultId)
  try {
    db = new Database(path, { fileMustExist: true })
    applyPragmas(db)
    const h: Header = { ...header, sealCount: 0 }
    const mac = headerMac(k.header, h)
    const conn = db
    conn.transaction(() => {
      conn.pragma(`application_id = ${APPLICATION_ID}`)
      conn.pragma(`user_version = ${h.formatVersion}`)
      conn.exec(`${VAULT_META_DDL};\n${ITEMS_DDL};`)
      conn
        .prepare(
          `INSERT INTO vault_meta (singleton, magic, format_version, vault_kind, vault_id, kdf_alg,
             kdf_m_kib, kdf_t, kdf_p, kdf_salt, dek_wrap, recovery_pk, recovery_enc, recovery_ct,
             seal_count, header_mac)
           VALUES (1, 'stash-vault', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        )
        .run(
          h.formatVersion,
          h.vaultKind,
          h.vaultId,
          h.kdfAlg,
          h.kdfMKib,
          h.kdfT,
          h.kdfP,
          h.kdfSalt,
          h.dekWrap,
          h.recoveryPk,
          h.recoveryEnc,
          h.recoveryCt,
          mac,
        )
    })()
    const kHeader = Buffer.alloc(32)
    k.header.copy(kHeader)
    return { db, mode: 'rw', header: h, mac, kHeader }
  } catch (e) {
    db?.close()
    try {
      unlinkSync(path)
    } catch {
      // Nothing to remove.
    }
    throw toDbError(e)
  } finally {
    zeroSubkeys(k)
  }
}

export function readHeader(h: VaultHandle): { header: Header; H: Buffer; mac: Buffer } {
  return { header: h.header, H: encodeH(h.header), mac: h.mac }
}

/**
 * ADR 0003 section 7 step 9: verify header_mac under K_header (derived from the DEK) before any
 * header field is used or rewritten. On success the handle keeps K_header for later header writes.
 */
export function checkHeaderMac(h: VaultHandle, dek: Buffer): void {
  const k = subkeys(dek, h.header.vaultId)
  try {
    verifyHeaderMac(k.header, h.header, h.mac)
    const kHeader = Buffer.alloc(32)
    k.header.copy(kHeader)
    h.kHeader?.fill(0)
    h.kHeader = kHeader
  } catch {
    throw new DbError('CORRUPT_VAULT')
  } finally {
    zeroSubkeys(k)
  }
}

export function readAllMeta(h: VaultHandle): { id: Buffer; meta: Buffer }[] {
  try {
    return h.db.prepare('SELECT id, meta FROM items').all() as { id: Buffer; meta: Buffer }[]
  } catch (e) {
    throw toDbError(e)
  }
}

export function readSecret(h: VaultHandle, id: Buffer): Buffer {
  assertId(id)
  let row: { secret: Buffer } | undefined
  try {
    row = h.db.prepare('SELECT secret FROM items WHERE id = ?').get(id) as
      { secret: Buffer } | undefined
  } catch (e) {
    throw toDbError(e)
  }
  if (!row) throw new DbError('NOT_FOUND')
  return row.secret
}

/** Runs fn in one transaction (nested calls become savepoints). The cached header rolls back too. */
export function transaction<T>(h: VaultHandle, fn: () => T): T {
  const header = h.header
  const mac = h.mac
  try {
    return h.db.transaction(fn)()
  } catch (e) {
    h.header = header
    h.mac = mac
    throw e instanceof Error && !(e as { code?: unknown }).code ? e : toDbError(e)
  }
}

/** Upserts one item and adds `seals` to seal_count, rewriting header_mac in the same transaction. */
export function putItem(
  h: VaultHandle,
  id: Buffer,
  meta: Buffer,
  secret: Buffer,
  seals: number,
): void {
  if (!h.kHeader) throw new DbError('WRONG_STATE')
  assertId(id)
  assertBlob(meta)
  assertBlob(secret)
  if (!Number.isSafeInteger(seals) || seals < 0) throw new DbError('IO')
  const kHeader = h.kHeader
  transaction(h, () => {
    h.db
      .prepare(
        'INSERT INTO items (id, meta, secret) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET meta = excluded.meta, secret = excluded.secret',
      )
      .run(id, meta, secret)
    const next: Header = { ...h.header, sealCount: h.header.sealCount + seals }
    const mac = headerMac(kHeader, next)
    h.db
      .prepare('UPDATE vault_meta SET seal_count = ?, header_mac = ? WHERE singleton = 1')
      .run(next.sealCount, mac)
    h.header = next
    h.mac = mac
  })
}

/** Deleting by ID needs no key, so the lock sequence can commit pending deletes (AC-22). */
export function deleteItems(h: VaultHandle, ids: Buffer[]): void {
  ids.forEach(assertId)
  transaction(h, () => {
    const stmt = h.db.prepare('DELETE FROM items WHERE id = ?')
    for (const id of ids) stmt.run(id)
  })
}

export function closeVault(h: VaultHandle): void {
  h.kHeader?.fill(0)
  h.kHeader = null
  if (h.db.open) h.db.close()
}
