import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { parseDotenv } from './dotenv'
import { formatDotenv } from './format'

describe('formatDotenv (PRD AC-11)', () => {
  it('writes KEY=VALUE lines in the saved order', () => {
    expect(
      formatDotenv([
        { key: 'B', value: '2' },
        { key: 'A', value: '1' },
      ]),
    ).toBe('B=2\nA=1\n')
  })

  it('double-quotes and escapes values with spaces, #, quotes, or newlines', () => {
    expect(
      formatDotenv([
        { key: 'S', value: 'has space' },
        { key: 'H', value: 'a#b' },
        { key: 'Q', value: `it's "q"` },
        { key: 'N', value: 'l1\nl2' },
        { key: 'BS', value: 'C:\\path with space' },
      ]),
    ).toBe('S="has space"\nH="a#b"\nQ="it\'s \\"q\\""\nN="l1\\nl2"\nBS="C:\\\\path with space"\n')
  })

  // Property: for any rows, format then parse gives the same rows in the same order.
  it('round-trips through the parser for 2,000 random environments', () => {
    const alphabet = [
      'a',
      'Z',
      '0',
      ' ',
      '#',
      '"',
      "'",
      '\\',
      '\n',
      '\r',
      '\t',
      '=',
      '$',
      'é',
      '_',
      '/',
    ]
    for (let n = 0; n < 2000; n++) {
      const b = randomBytes(64)
      const count = 1 + (b[0]! % 6)
      const input = Array.from({ length: count }, (_, i) => {
        const len = b[i + 1]! % 12
        const value = Array.from(
          { length: len },
          (_, j) => alphabet[b[(i * 7 + j) % 64]! % alphabet.length],
        ).join('')
        return { key: `K_${i}`, value }
      })
      const out = parseDotenv(formatDotenv(input))
      expect(out.warnings, JSON.stringify(input)).toEqual([])
      expect(
        out.rows.map((r) => ({ key: r.key, value: r.value })),
        JSON.stringify(input),
      ).toEqual(input)
    }
  })
})
