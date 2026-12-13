import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { BIP39_ENGLISH } from './bip39-english'

const CANONICAL_SHA256 = '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda'

describe('BIP39_ENGLISH (AC-54)', () => {
  it('contains 2,048 unique lowercase ASCII words matching canonical BIP-39 english.txt', () => {
    expect(BIP39_ENGLISH).toHaveLength(2048)
    expect(new Set(BIP39_ENGLISH).size).toBe(2048)
    for (const w of BIP39_ENGLISH) expect(w).toMatch(/^[a-z]{3,8}$/)
    const digest = createHash('sha256')
      .update(`${BIP39_ENGLISH.join('\n')}\n`, 'utf8')
      .digest('hex')
    expect(digest).toBe(CANONICAL_SHA256)
  })
})
