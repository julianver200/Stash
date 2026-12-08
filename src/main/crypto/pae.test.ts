import { describe, expect, it } from 'vitest'
import { le64, pae } from './pae'

const hex = (b: Buffer) => b.toString('hex')

describe('le64', () => {
  it('encodes unsigned 64-bit little-endian', () => {
    expect(hex(le64(0))).toBe('0000000000000000')
    expect(hex(le64(1))).toBe('0100000000000000')
    expect(hex(le64(0x0102))).toBe('0201000000000000')
    expect(hex(le64(2n ** 63n))).toBe('0000000000000080')
  })
  it('rejects negative, fractional, and oversized values', () => {
    expect(() => le64(-1)).toThrow()
    expect(() => le64(1.5)).toThrow()
    expect(() => le64(2n ** 64n)).toThrow()
  })
})

describe('pae (PASETO pre-authentication encoding vectors)', () => {
  it('empty list', () => {
    expect(hex(pae())).toBe('0000000000000000')
  })
  it('one empty piece', () => {
    expect(hex(pae(''))).toBe('0100000000000000' + '0000000000000000')
  })
  it('two empty pieces', () => {
    expect(hex(pae('', ''))).toBe('0200000000000000' + '0000000000000000'.repeat(2))
  })
  it('one piece "Paragon"', () => {
    expect(hex(pae('Paragon'))).toBe(
      '0100000000000000' + '0700000000000000' + Buffer.from('Paragon').toString('hex'),
    )
  })
  it('multiple pieces, strings and buffers encode identically', () => {
    const a = pae('Paragon', 'Initiative')
    const b = pae(Buffer.from('Paragon'), Buffer.from('Initiative'))
    expect(a.equals(b)).toBe(true)
    expect(hex(a)).toBe(
      '0200000000000000' +
        '0700000000000000' +
        Buffer.from('Paragon').toString('hex') +
        '0a00000000000000' +
        Buffer.from('Initiative').toString('hex'),
    )
  })
  it('is unambiguous where naive concatenation is not', () => {
    expect(pae('ab', 'c').equals(pae('a', 'bc'))).toBe(false)
    expect(pae('a').equals(pae('a', ''))).toBe(false)
  })
})
