import Database from 'better-sqlite3'
import { statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { makeVault } from './fixtures/build'
import { APPLICATION_ID, EXPECTED_SCHEMA_V1, FORMAT_VERSION } from './schema'

describe('format v1 schema (ADR 0003 sections 1-2)', () => {
  it('a new vault matches the pinned fingerprint, application_id, and user_version', () => {
    const { path } = makeVault()
    const db = new Database(path, { readonly: true })
    const rows = db
      .prepare('SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY name')
      .all()
    expect(rows).toEqual(EXPECTED_SCHEMA_V1)
    expect(db.pragma('application_id', { simple: true })).toBe(APPLICATION_ID)
    expect(APPLICATION_ID).toBe(0x53544153)
    expect(db.pragma('user_version', { simple: true })).toBe(FORMAT_VERSION)
    expect(db.pragma('journal_mode', { simple: true })).toBe('delete')
    db.close()
  })

  it('pins exactly two tables: items (STRICT, WITHOUT ROWID) and vault_meta (STRICT)', () => {
    expect(EXPECTED_SCHEMA_V1.map((r) => r.name)).toEqual(['items', 'vault_meta'])
    expect(EXPECTED_SCHEMA_V1[0]!.sql).toMatch(/\) STRICT, WITHOUT ROWID$/)
    expect(EXPECTED_SCHEMA_V1[1]!.sql).toMatch(/\) STRICT$/)
  })

  it('the CHECK constraints reject an out-of-bounds header on a normal connection', () => {
    const { path } = makeVault()
    const db = new Database(path)
    expect(() => db.prepare('UPDATE vault_meta SET kdf_m_kib = 4194304').run()).toThrow(/CHECK/)
    expect(() => db.prepare('UPDATE vault_meta SET kdf_p = 1').run()).toThrow(/CHECK/)
    db.close()
  })

  it('defensive mode is on: sqlite_schema cannot be written', () => {
    const { path } = makeVault()
    const db = new Database(path)
    db.pragma('writable_schema = ON')
    expect(() =>
      db.prepare("UPDATE sqlite_schema SET sql = 'x' WHERE name = 'items'").run(),
    ).toThrow()
    db.close()
  })

  it.skipIf(process.platform === 'win32')('the vault file is created with mode 0600', () => {
    const { path } = makeVault()
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })
})
