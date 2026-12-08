import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CryptoError } from './errors'
import { itemAad, openItem, sealItem } from './item'
import { pae, le64 } from './pae'

const key = () => randomBytes(32)
const id16 = () => randomBytes(16)
const payload = Buffer.from(JSON.stringify({ kind: 'login', title: 'GitHub' }))

function expectCorrupt(fn: () => unknown) {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(CryptoError)
    expect((e as CryptoError).code).toBe('CORRUPT_ENTRY')
    return
  }
  throw new Error('expected CORRUPT_ENTRY')
}

describe('item AAD', () => {
  it('is PAE("stash/v1/item", vault_id, item_id, part, LE64(1))', () => {
    const v = id16()
    const i = id16()
    expect(itemAad(v, i, 'meta').equals(pae('stash/v1/item', v, i, 'meta', le64(1)))).toBe(true)
  })
})

describe('sealItem and openItem', () => {
  it('round-trips and the blob is nonce 12 || ct || tag 16 with padded ct', () => {
    const k = key()
    const v = id16()
    const i = id16()
    const blob = sealItem(k, v, i, 'meta', payload)
    expect(blob.length).toBe(12 + 64 + 16)
    expect(openItem(k, v, i, 'meta', blob).equals(payload)).toBe(true)
  })

  it('a short secret and an empty secret produce the same 92-byte blob size', () => {
    const k = key()
    const v = id16()
    const i = id16()
    expect(sealItem(k, v, i, 'secret', Buffer.alloc(0)).length).toBe(92)
    expect(sealItem(k, v, i, 'secret', Buffer.alloc(63, 1)).length).toBe(92)
  })

  it('uses a fresh nonce for every seal', () => {
    const k = key()
    const v = id16()
    const i = id16()
    const nonces = new Set<string>()
    for (let n = 0; n < 200; n++) {
      nonces.add(sealItem(k, v, i, 'meta', payload).subarray(0, 12).toString('hex'))
    }
    expect(nonces.size).toBe(200)
  })

  it('swapping meta and secret fails', () => {
    const k = key()
    const v = id16()
    const i = id16()
    const meta = sealItem(k, v, i, 'meta', payload)
    expectCorrupt(() => openItem(k, v, i, 'secret', meta))
  })

  it('moving a blob to another item ID fails', () => {
    const k = key()
    const v = id16()
    const blob = sealItem(k, v, id16(), 'meta', payload)
    expectCorrupt(() => openItem(k, v, id16(), 'meta', blob))
  })

  it('moving a blob to another vault_id fails', () => {
    const k = key()
    const i = id16()
    const blob = sealItem(k, id16(), i, 'meta', payload)
    expectCorrupt(() => openItem(k, id16(), i, 'meta', blob))
  })

  it('the wrong key, a flipped bit, and a truncated blob fail without partial plaintext', () => {
    const k = key()
    const v = id16()
    const i = id16()
    const blob = sealItem(k, v, i, 'meta', payload)
    expectCorrupt(() => openItem(key(), v, i, 'meta', blob))
    const flipped = Buffer.from(blob)
    flipped[20]! ^= 1
    expectCorrupt(() => openItem(k, v, i, 'meta', flipped))
    expectCorrupt(() => openItem(k, v, i, 'meta', blob.subarray(0, 91)))
  })

  it('rejects keys and IDs of the wrong length', () => {
    expect(() => sealItem(randomBytes(16), id16(), id16(), 'meta', payload)).toThrow()
    expect(() => sealItem(key(), randomBytes(15), id16(), 'meta', payload)).toThrow()
  })
})
