import Database from 'better-sqlite3'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { headerMac } from '../crypto/header'
import { openItem, sealItem } from '../crypto/item'
import { subkeys } from '../crypto/subkeys'
import { makeVault, sampleHeader, tamper, tmpVaultPath } from './fixtures/build'
import { openVault } from './open'
import { FORMAT_VERSION } from './schema'
import {
  checkHeaderMac,
  closeVault,
  createVault,
  deleteItems,
  putItem,
  readAllMeta,
  readHeader,
  readSecret,
  transaction,
} from './repo'

const blob = (fill?: number) => (fill === undefined ? randomBytes(92) : Buffer.alloc(92, fill))

function unlocked() {
  const v = makeVault()
  const h = openVault(v.path, 'rw')
  checkHeaderMac(h, v.dek)
  return { ...v, h }
}

describe('createVault', () => {
  it('refuses to overwrite an existing file', () => {
    const { path } = makeVault()
    expect(() => createVault(path, sampleHeader(), randomBytes(32))).toThrow(
      expect.objectContaining({ code: 'EXISTS' }),
    )
  })

  it('throws IO when header.formatVersion disagrees with FORMAT_VERSION instead of overriding', () => {
    const p = tmpVaultPath()
    const bad = { ...sampleHeader(), formatVersion: 1 }
    expect(FORMAT_VERSION).toBe(3)
    expect(() => createVault(p, bad, randomBytes(32))).toThrow(
      expect.objectContaining({ code: 'IO' }),
    )
    expect(existsSync(p)).toBe(false)
  })

  it('writes a header_mac that verifies under the DEK', () => {
    const v = makeVault()
    const h = openVault(v.path, 'rw')
    expect(() => checkHeaderMac(h, v.dek)).not.toThrow()
    closeVault(h)
  })
})

describe('checkHeaderMac', () => {
  it('a wrong DEK is CORRUPT_VAULT', () => {
    const v = makeVault()
    const h = openVault(v.path, 'rw')
    expect(() => checkHeaderMac(h, randomBytes(32))).toThrow(
      expect.objectContaining({ code: 'CORRUPT_VAULT' }),
    )
    closeVault(h)
  })

  it.each([
    ['dek_wrap', 'UPDATE vault_meta SET dek_wrap = randomblob(60)'],
    ['recovery_pk', 'UPDATE vault_meta SET recovery_pk = randomblob(32)'],
    ['recovery_enc', 'UPDATE vault_meta SET recovery_enc = randomblob(32)'],
    ['recovery_ct', 'UPDATE vault_meta SET recovery_ct = randomblob(48)'],
    ['seal_count', 'UPDATE vault_meta SET seal_count = seal_count + 1'],
  ])('editing %s on disk fails the MAC with CORRUPT_VAULT', (_n, sql) => {
    const v = makeVault()
    tamper(v.path, (db) => db.exec(sql))
    const h = openVault(v.path, 'rw')
    expect(() => checkHeaderMac(h, v.dek)).toThrow(
      expect.objectContaining({ code: 'CORRUPT_VAULT' }),
    )
    closeVault(h)
  })

  it('header writes are refused until the MAC has been verified', () => {
    const v = makeVault()
    const h = openVault(v.path, 'rw')
    expect(() => putItem(h, randomBytes(16), blob(), blob(), 2)).toThrow(
      expect.objectContaining({ code: 'WRONG_STATE' }),
    )
    closeVault(h)
  })
})

describe('items', () => {
  it('putItem upserts, readAllMeta returns metas only, readSecret returns one secret', () => {
    const { h } = unlocked()
    const a = randomBytes(16)
    const b = randomBytes(16)
    putItem(h, a, blob(1), blob(2), 2)
    putItem(h, b, blob(3), blob(4), 2)
    putItem(h, a, blob(5), blob(6), 2)
    const metas = readAllMeta(h)
    expect(metas).toHaveLength(2)
    expect(metas.find((m) => m.id.equals(a))!.meta.equals(blob(5))).toBe(true)
    expect(Object.keys(metas[0]!)).toEqual(['id', 'meta'])
    expect(readSecret(h, a).equals(blob(6))).toBe(true)
    expect(() => readSecret(h, randomBytes(16))).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    )
    closeVault(h)
  })

  it('every putItem adds its seals to seal_count and rewrites header_mac in the same write', () => {
    const v = unlocked()
    putItem(v.h, randomBytes(16), blob(), blob(), 2)
    putItem(v.h, randomBytes(16), blob(), blob(), 1)
    closeVault(v.h)
    const h2 = openVault(v.path, 'rw')
    expect(readHeader(h2).header.sealCount).toBe(3)
    expect(() => checkHeaderMac(h2, v.dek)).not.toThrow()
    const k = subkeys(v.dek, v.header.vaultId)
    expect(readHeader(h2).mac.equals(headerMac(k.header, readHeader(h2).header))).toBe(true)
    closeVault(h2)
  })

  it('stores real sealed blobs that open again after reopen', () => {
    const v = unlocked()
    const k = subkeys(v.dek, v.header.vaultId)
    const id = randomBytes(16)
    putItem(
      v.h,
      id,
      sealItem(k.meta, v.header.vaultId, id, 'meta', Buffer.from('{"t":1}')),
      sealItem(k.secret, v.header.vaultId, id, 'secret', Buffer.from('{}')),
      2,
    )
    closeVault(v.h)
    const h2 = openVault(v.path, 'ro')
    const [row] = readAllMeta(h2)
    expect(openItem(k.meta, v.header.vaultId, row!.id, 'meta', row!.meta).toString()).toBe(
      '{"t":1}',
    )
    closeVault(h2)
  })

  it('rejects malformed IDs and blobs shorter than 92 bytes', () => {
    const { h } = unlocked()
    expect(() => putItem(h, randomBytes(15), blob(), blob(), 2)).toThrow()
    expect(() => putItem(h, randomBytes(16), randomBytes(91), blob(), 2)).toThrow()
    closeVault(h)
  })

  it('deleteItems removes rows by ID and a repeated delete is a no-op', () => {
    const { h } = unlocked()
    const a = randomBytes(16)
    putItem(h, a, blob(), blob(), 2)
    deleteItems(h, [a])
    deleteItems(h, [a])
    expect(readAllMeta(h)).toHaveLength(0)
    closeVault(h)
  })

  it('transaction is all-or-nothing', () => {
    const v = unlocked()
    const a = randomBytes(16)
    expect(() =>
      transaction(v.h, () => {
        putItem(v.h, a, blob(), blob(), 2)
        throw new Error('crash between the two writes')
      }),
    ).toThrow()
    expect(readAllMeta(v.h)).toHaveLength(0)
    expect(readHeader(v.h).header.sealCount).toBe(0)
    closeVault(v.h)
  })

  it('a read-only handle refuses writes', () => {
    const v = makeVault()
    const h = openVault(v.path, 'ro')
    checkHeaderMac(h, v.dek)
    expect(() => putItem(h, randomBytes(16), blob(), blob(), 2)).toThrow()
    closeVault(h)
  })
})

describe('secure delete (ADR 0003 section 1)', () => {
  it('a deleted blob is gone from vault.db after commit, and no -wal file exists', () => {
    const v = unlocked()
    const marker = Buffer.concat([Buffer.from('STASH-SECURE-DELETE-MARKER-'), randomBytes(8)])
    const meta = Buffer.concat([marker, Buffer.alloc(92 - marker.length, 0x7e)])
    const id = randomBytes(16)
    putItem(v.h, id, meta, blob(), 2)
    closeVault(v.h)
    expect(readFileSync(v.path).includes(marker)).toBe(true)
    const h2 = openVault(v.path, 'rw')
    deleteItems(h2, [id])
    closeVault(h2)
    expect(readFileSync(v.path).includes(marker)).toBe(false)
    expect(existsSync(`${v.path}-wal`)).toBe(false)
    expect(existsSync(`${v.path}-journal`)).toBe(false)
  })
})

describe('pragmas on every connection', () => {
  it('sets every ADR 0003 pragma, trusted_schema first', () => {
    const v = makeVault()
    const h = openVault(v.path, 'rw')
    const p = (name: string) => h.db.pragma(name, { simple: true })
    expect({
      trusted_schema: p('trusted_schema'),
      journal_mode: p('journal_mode'),
      synchronous: p('synchronous'),
      secure_delete: p('secure_delete'),
      cell_size_check: p('cell_size_check'),
      temp_store: p('temp_store'),
      foreign_keys: p('foreign_keys'),
    }).toEqual({
      trusted_schema: 0,
      journal_mode: 'delete',
      synchronous: 2,
      secure_delete: 1,
      cell_size_check: 1,
      temp_store: 2,
      foreign_keys: 1,
    })
    closeVault(h)
  })
})

describe('closeVault', () => {
  it('zeroes the cached K_header', () => {
    const v = unlocked()
    const k = v.h.kHeader!
    closeVault(v.h)
    expect(k.every((b) => b === 0)).toBe(true)
  })
})

it('fixtures tamper helper really bypasses CHECK constraints', () => {
  const p = tmpVaultPath()
  const db = new Database(p)
  db.exec('CREATE TABLE t (x INTEGER CHECK (x > 0))')
  db.close()
  tamper(p, (d) => d.exec('INSERT INTO t VALUES (-1)'))
  const d2 = new Database(p, { readonly: true })
  expect(d2.prepare('SELECT x FROM t').get()).toEqual({ x: -1 })
  d2.close()
})
