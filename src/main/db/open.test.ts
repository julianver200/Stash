import Database from 'better-sqlite3'
import { randomBytes } from 'node:crypto'
import { readFileSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildLegacyVault, makeVault, tamper, tmpVaultPath } from './fixtures/build'
import { openVault, type OpenMode } from './open'
import { closeVault } from './repo'
import { SUPPORTED_VERSION } from './schema'

function codeOf(path: string, mode: OpenMode = 'rw'): string {
  try {
    closeVault(openVault(path, mode))
    return 'ok'
  } catch (e) {
    return (e as { code: string }).code
  }
}

describe('openVault: ADR 0003 section 7 untrusted-open checks', () => {
  it('opens a valid vault and returns its header', () => {
    const { path, header } = makeVault()
    const h = openVault(path, 'rw')
    expect(h.header.vaultId.equals(header.vaultId)).toBe(true)
    expect(h.header.kdfMKib).toBe(65536)
    closeVault(h)
  })

  it('a non-SQLite file is NOT_A_VAULT', () => {
    const p = tmpVaultPath()
    writeFileSync(p, randomBytes(4096))
    expect(codeOf(p)).toBe('NOT_A_VAULT')
  })

  it('a file shorter than the SQLite header is NOT_A_VAULT', () => {
    const p = tmpVaultPath()
    writeFileSync(p, 'SQLite')
    expect(codeOf(p)).toBe('NOT_A_VAULT')
  })

  it('a SQLite file with the wrong application_id is NOT_A_VAULT', () => {
    const p = tmpVaultPath()
    const db = new Database(p)
    db.exec('CREATE TABLE t (x)')
    db.close()
    expect(codeOf(p)).toBe('NOT_A_VAULT')
  })

  it('opens valid v1, v2, and v3 vaults and rejects version 0', async () => {
    for (const version of [1, 2] as const) {
      const legacy = await buildLegacyVault({ version, password: 'pw' })
      const h = openVault(legacy.vaultPath, 'rw')
      expect(h.header.formatVersion).toBe(version)
      expect(h.db.pragma('user_version', { simple: true })).toBe(version)
      closeVault(h)
    }

    const v3 = makeVault()
    const h3 = openVault(v3.path, 'rw')
    expect(h3.header.formatVersion).toBe(3)
    expect(h3.db.pragma('user_version', { simple: true })).toBe(3)
    closeVault(h3)

    tamper(v3.path, (db) => db.pragma('user_version = 0'))
    expect(codeOf(v3.path)).toBe('CORRUPT_VAULT')
  })

  it('a newer user_version is NEWER_VERSION, and the file is not modified', () => {
    const { path } = makeVault()
    tamper(path, (db) => db.pragma(`user_version = ${SUPPORTED_VERSION + 1}`))
    const before = readFileSync(path)
    expect(codeOf(path)).toBe('NEWER_VERSION')
    expect(readFileSync(path).equals(before)).toBe(true)
  })

  it('an extra trigger is CORRUPT_VAULT, and the trigger never fires', () => {
    const { path } = makeVault()
    tamper(path, (db) =>
      db.exec(
        "CREATE TRIGGER evil AFTER INSERT ON items BEGIN UPDATE vault_meta SET magic = 'x'; END",
      ),
    )
    expect(codeOf(path)).toBe('CORRUPT_VAULT')
  })

  it('an extra view is CORRUPT_VAULT', () => {
    const { path } = makeVault()
    tamper(path, (db) => db.exec('CREATE VIEW v AS SELECT * FROM items'))
    expect(codeOf(path)).toBe('CORRUPT_VAULT')
  })

  it('an extra index is CORRUPT_VAULT', () => {
    const { path } = makeVault()
    tamper(path, (db) => db.exec('CREATE INDEX i ON items (meta)'))
    expect(codeOf(path)).toBe('CORRUPT_VAULT')
  })

  it('a file that fails quick_check is CORRUPT_VAULT', () => {
    const { path } = makeVault()
    const pageSize = readFileSync(path).readUInt16BE(16)
    const bytes = readFileSync(path)
    expect(statSync(path).size).toBeGreaterThanOrEqual(pageSize * 2)
    bytes.fill(0xff, pageSize, pageSize + 12) // smash page 2's b-tree header
    writeFileSync(path, bytes)
    expect(codeOf(path)).toBe('CORRUPT_VAULT')
  })

  it.each([
    ['kdf_m_kib of 4 GiB', 'UPDATE vault_meta SET kdf_m_kib = 4194304'],
    ['kdf_m_kib one below floor', 'UPDATE vault_meta SET kdf_m_kib = 65535'],
    ['kdf_t of 11', 'UPDATE vault_meta SET kdf_t = 11'],
    ['kdf_p of 1', 'UPDATE vault_meta SET kdf_p = 1'],
    ['kdf_alg of 2', 'UPDATE vault_meta SET kdf_alg = 2'],
    ['a 16-byte salt', 'UPDATE vault_meta SET kdf_salt = randomblob(16)'],
    ['a short dek_wrap', 'UPDATE vault_meta SET dek_wrap = randomblob(59)'],
    ['a short header_mac', 'UPDATE vault_meta SET header_mac = randomblob(31)'],
    ['a 31-byte recovery_pk', 'UPDATE vault_meta SET recovery_pk = randomblob(31)'],
    ['a half-cleared recovery set', 'UPDATE vault_meta SET recovery_ct = NULL'],
    ['the wrong magic', "UPDATE vault_meta SET magic = 'not-stash'"],
    ['a 15-byte vault_id', 'UPDATE vault_meta SET vault_id = randomblob(15)'],
    [
      'a second header row',
      'INSERT INTO vault_meta SELECT 2, magic, format_version, vault_kind, vault_id, kdf_alg, kdf_m_kib, kdf_t, kdf_p, kdf_salt, dek_wrap, recovery_pk, recovery_enc, recovery_ct, seal_count, header_mac FROM vault_meta',
    ],
    ['no header row', 'DELETE FROM vault_meta'],
    ['a negative seal_count', 'UPDATE vault_meta SET seal_count = -1'],
  ])('%s is CORRUPT_VAULT before any KDF runs', (_n, sql) => {
    const { path } = makeVault()
    tamper(path, (db) => db.exec(sql))
    expect(codeOf(path)).toBe('CORRUPT_VAULT')
  })

  it('format_version disagreeing with user_version is CORRUPT_VAULT', () => {
    const { path } = makeVault()
    tamper(path, (db) => db.exec('UPDATE vault_meta SET format_version = 2'))
    expect(codeOf(path)).toBe('CORRUPT_VAULT')
  })

  it('an export opened as a vault, or a vault opened as an import, is NOT_A_VAULT', () => {
    expect(codeOf(makeVault(2).path, 'rw')).toBe('NOT_A_VAULT')
    expect(codeOf(makeVault(1).path, 'import')).toBe('NOT_A_VAULT')
    expect(codeOf(makeVault(2).path, 'import')).toBe('ok')
  })

  it('an export carrying recovery fields is CORRUPT_VAULT', () => {
    const { path } = makeVault(2)
    tamper(path, (db) =>
      db.exec(
        'UPDATE vault_meta SET recovery_pk = randomblob(32), recovery_enc = randomblob(32), recovery_ct = randomblob(48)',
      ),
    )
    expect(codeOf(path, 'import')).toBe('CORRUPT_VAULT')
  })

  it('an import over 100 MiB is FILE_TOO_LARGE before it is opened', () => {
    const p = tmpVaultPath('big.stash')
    writeFileSync(p, 'not even sqlite')
    truncateSync(p, 100 * 1024 * 1024 + 1)
    expect(codeOf(p, 'import')).toBe('FILE_TOO_LARGE')
  })

  it('a missing file is IO', () => {
    expect(codeOf(tmpVaultPath('missing.db'))).toBe('IO')
  })
})

describe('crash recovery', () => {
  it('a hot journal left by a crash mid-write rolls back on reopen instead of reading as damaged', () => {
    const { path } = makeVault()
    const crashed = tmpVaultPath()
    const db = new Database(path)
    db.pragma('trusted_schema = OFF')
    db.pragma('journal_mode = DELETE')
    db.pragma('cache_size = 1') // force pages to spill, which syncs the journal header (makes it hot)
    db.prepare('BEGIN IMMEDIATE').run()
    const insert = db.prepare('INSERT INTO items (id, meta, secret) VALUES (?, ?, ?)')
    for (let i = 0; i < 50; i++) insert.run(randomBytes(16), randomBytes(4096), randomBytes(4096))
    const journal = readFileSync(`${path}-journal`)
    expect(journal.subarray(0, 8).equals(Buffer.from('d9d505f920a163d7', 'hex'))).toBe(true)
    // Copy the file and its journal while the write is open: that is the state a power loss leaves.
    writeFileSync(crashed, readFileSync(path))
    writeFileSync(`${crashed}-journal`, readFileSync(`${path}-journal`))
    db.prepare('ROLLBACK').run()
    db.close()
    expect(codeOf(crashed, 'rw')).toBe('ok')
  })
})
