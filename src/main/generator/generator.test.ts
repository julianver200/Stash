import { describe, expect, it } from 'vitest'
import { BIP39_ENGLISH } from './bip39-english'
import { generate, generatePassphrase, CHARSETS, type PassphraseSeparator } from './generator'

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
    const source = readFileSync('src/main/generator/generator.ts', 'utf8')
    expect(source).not.toMatch(/%\s*(alphabet|charset|n|len|size|BIP39_ENGLISH\.length)/)
  })
})

describe('passphrase generator (PRD AC-54)', () => {
  const wordSet = new Set<string>(BIP39_ENGLISH)

  it('honours word count bounds 4 and 12', () => {
    for (const words of [4, 12]) {
      const phrase = generatePassphrase(words, '-', false)
      const parts = phrase.split('-')
      expect(parts).toHaveLength(words)
      for (const word of parts) expect(wordSet.has(word)).toBe(true)

      const viaGenerate = generate({
        format: 'passphrase',
        words,
        separator: '-',
        capitalize: false,
      })
      const genParts = viaGenerate.split('-')
      expect(genParts).toHaveLength(words)
      for (const word of genParts) expect(wordSet.has(word)).toBe(true)
    }
  })

  it.each([3, 13, 0, -1, 4.5, Number.NaN])(
    'rejects out-of-range or non-integer word count %s with INVALID_INPUT',
    (words) => {
      expect(() => generatePassphrase(words, '-', false)).toThrow(
        expect.objectContaining({ code: 'INVALID_INPUT' }),
      )
      expect(() =>
        generate({ format: 'passphrase', words, separator: '-', capitalize: false }),
      ).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }))
    },
  )

  it.each(['/', '', '--', '\n'])('rejects invalid separator %j with INVALID_INPUT', (sep) => {
    expect(() => generatePassphrase(7, sep as PassphraseSeparator, false)).toThrow(
      expect.objectContaining({ code: 'INVALID_INPUT' }),
    )
    expect(() =>
      generate({
        format: 'passphrase',
        words: 7,
        separator: sep as PassphraseSeparator,
        capitalize: false,
      }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }))
  })

  it.each(['-', ' ', '.', '_'] as const)('joins words with separator %j', (separator) => {
    const phrase = generatePassphrase(7, separator, false)
    const parts = phrase.split(separator)
    expect(parts).toHaveLength(7)
    for (const word of parts) {
      expect(word).toMatch(/^[a-z]{3,8}$/)
      expect(wordSet.has(word)).toBe(true)
    }
  })

  it('capitalizes each word only when capitalize is true', () => {
    const lower = generatePassphrase(7, '-', false).split('-')
    for (const word of lower) {
      expect(word).toMatch(/^[a-z]{3,8}$/)
      expect(wordSet.has(word)).toBe(true)
    }

    const capitalized = generatePassphrase(7, '-', true).split('-')
    expect(capitalized).toHaveLength(7)
    for (const word of capitalized) {
      expect(word).toMatch(/^[A-Z][a-z]{2,7}$/)
      expect(wordSet.has(word.toLowerCase())).toBe(true)
    }
  })

  it('draws uniformly across all 2,048 BIP-39 words', () => {
    const counts = new Map<string, number>()
    const draws = 2048 * 20 // expected 20 per word across 2048 words
    let total = 0
    while (total < draws) {
      for (const word of generatePassphrase(12, '-', false).split('-')) {
        counts.set(word, (counts.get(word) ?? 0) + 1)
        total++
      }
    }
    const expected = total / BIP39_ENGLISH.length
    let chi = 0
    for (const word of BIP39_ENGLISH) {
      chi += ((counts.get(word) ?? 0) - expected) ** 2 / expected
    }
    // 2047 degrees of freedom: mean = 2047, std dev ≈ 64; 2450 is > 6 sigma above mean.
    expect(chi).toBeLessThan(2450)
  })
})
