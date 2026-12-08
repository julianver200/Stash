import { hkdfSync, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { subkeys, zeroSubkeys } from './subkeys'

describe('subkeys', () => {
  it('derives K_meta, K_secret, K_header with HKDF-SHA256(salt = vault_id, stash/v1 labels)', () => {
    const dek = randomBytes(32)
    const vaultId = randomBytes(16)
    const k = subkeys(dek, vaultId)
    const expected = (info: string) => Buffer.from(hkdfSync('sha256', dek, vaultId, info, 32))
    expect(k.meta.equals(expected('stash/v1/item-meta'))).toBe(true)
    expect(k.secret.equals(expected('stash/v1/item-secret'))).toBe(true)
    expect(k.header.equals(expected('stash/v1/header-mac'))).toBe(true)
  })

  it('gives three distinct keys, none equal to the DEK, and depends on vault_id', () => {
    const dek = randomBytes(32)
    const a = subkeys(dek, randomBytes(16))
    const b = subkeys(dek, randomBytes(16))
    const all = [a.meta, a.secret, a.header, dek].map((x) => x.toString('hex'))
    expect(new Set(all).size).toBe(4)
    expect(a.meta.equals(b.meta)).toBe(false)
  })

  it('zeroSubkeys fills every key with zeros', () => {
    const k = subkeys(randomBytes(32), randomBytes(16))
    zeroSubkeys(k)
    for (const b of [k.meta, k.secret, k.header]) expect(b.every((x) => x === 0)).toBe(true)
  })

  it('rejects a DEK or vault_id of the wrong length', () => {
    expect(() => subkeys(randomBytes(31), randomBytes(16))).toThrow()
    expect(() => subkeys(randomBytes(32), randomBytes(8))).toThrow()
  })
})
