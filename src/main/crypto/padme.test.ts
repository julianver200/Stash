import { describe, expect, it } from 'vitest'
import { CryptoError } from './errors'
import { pad, padme, unpad } from './padme'

describe('padme', () => {
  it.each([
    [63, 64],
    [64, 64],
    [65, 72],
    [129, 144],
    [151, 160],
    [4096, 4096],
    [4097, 4352],
    [1_048_576, 1_048_576],
    [1_048_577, 1_081_344],
  ])('padme(%i) = %i', (len, out) => {
    expect(padme(len)).toBe(out)
  })

  it('never exceeds 11.63% overhead from 64 B to 1 MB', () => {
    for (let len = 64; len <= 1_048_576; len += 97) {
      expect(padme(len)).toBeGreaterThanOrEqual(len)
      expect((padme(len) - len) / len).toBeLessThanOrEqual(0.1163)
    }
  })
})

describe('pad and unpad', () => {
  it('every payload of 63 bytes or less pads to exactly 64 bytes', () => {
    for (const len of [0, 1, 32, 63]) expect(pad(Buffer.alloc(len, 0x41)).length).toBe(64)
  })
  it('a 64-byte payload pads to padme(65)', () => {
    expect(pad(Buffer.alloc(64, 0x41)).length).toBe(72)
  })
  it('round-trips at the boundaries, including payloads ending in 0x00 or 0x80', () => {
    for (const len of [0, 1, 63, 64, 65, 129, 4096, 1_048_576]) {
      const p = Buffer.alloc(len, 0x5a)
      expect(unpad(pad(p)).equals(p)).toBe(true)
    }
    for (const tail of [0x00, 0x80]) {
      const p = Buffer.from([1, 2, tail])
      expect(unpad(pad(p)).equals(p)).toBe(true)
    }
  })
  it('the padding is payload || 0x80 || 0x00...', () => {
    const out = pad(Buffer.from('hi'))
    expect(out.subarray(0, 3).toString('hex')).toBe(Buffer.from('hi').toString('hex') + '80')
    expect(out.subarray(3).every((b) => b === 0)).toBe(true)
  })
  it.each([
    ['all zeros', Buffer.alloc(64)],
    ['empty', Buffer.alloc(0)],
    ['no 0x80 marker', Buffer.concat([Buffer.from('abc'), Buffer.alloc(61)])],
    ['0x81 instead of 0x80', Buffer.concat([Buffer.from([0x61, 0x81]), Buffer.alloc(62)])],
  ])('malformed pad (%s) is CORRUPT_ENTRY', (_name, buf) => {
    expect(() => unpad(buf)).toThrow(CryptoError)
    try {
      unpad(buf)
    } catch (e) {
      expect((e as CryptoError).code).toBe('CORRUPT_ENTRY')
    }
  })
})
