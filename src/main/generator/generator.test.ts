import { describe, expect, it } from 'vitest'
import { generate, CHARSETS } from './generator'

describe('password generator (PRD AC-19)', () => {
  it('honours lengths 8 and 128', () => {
    for (const length of [8, 128]) {
      expect(
        generate({
          length,
          sets: { upper: true, lower: true, digits: true, symbols: true },
          format: 'chars',
        }),
      ).toHaveLength(length)
    }
  })

  it.each(['upper', 'lower', 'digits', 'symbols'] as const)(
    'uses only the %s set when it is alone',
    (set) => {
      const sets = { upper: false, lower: false, digits: false, symbols: false, [set]: true }
      const v = generate({ length: 128, sets, format: 'chars' })
      for (const c of v) expect(CHARSETS[set]).toContain(c)
    },
  )

  it('hex and base64 formats use their alphabets', () => {
    expect(
      generate({
        length: 64,
        sets: { upper: false, lower: false, digits: false, symbols: false },
        format: 'hex',
      }),
    ).toMatch(/^[0-9a-f]{64}$/)
    expect(
      generate({
        length: 64,
        sets: { upper: false, lower: false, digits: false, symbols: false },
        format: 'base64',
      }),
    ).toMatch(/^[A-Za-z0-9+/]{64}$/)
  })

  it('every set off with format chars is INVALID_INPUT', () => {
    expect(() =>
      generate({
        length: 16,
        sets: { upper: false, lower: false, digits: false, symbols: false },
        format: 'chars',
      }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }))
  })

  it('has no modulo bias: chi-square over 10^6 characters of a 62-character alphabet', () => {
    const sets = { upper: true, lower: true, digits: true, symbols: false }
    const alphabet = CHARSETS.upper + CHARSETS.lower + CHARSETS.digits
    const counts = new Map<string, number>()
    let total = 0
    while (total < 1_000_000) {
      for (const c of generate({ length: 128, sets, format: 'chars' })) {
        counts.set(c, (counts.get(c) ?? 0) + 1)
        total++
      }
    }
    const expected = total / alphabet.length
    let chi = 0
    for (const c of alphabet) chi += ((counts.get(c) ?? 0) - expected) ** 2 / expected
    // 61 degrees of freedom: the 99.9th percentile is about 100. A % 62 on a byte would push
    // the first 8 characters about 25% high and the statistic into the thousands.
    expect(chi).toBeLessThan(100)
  })

  it('the source never maps a random byte with %', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('src/main/generator/generator.ts', 'utf8')).not.toMatch(
      /%\s*(alphabet|charset|n|len)/,
    )
  })
})
