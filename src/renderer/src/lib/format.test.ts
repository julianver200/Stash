import { describe, expect, it } from 'vitest'
import { fdate, plural, rel, unit } from './format'

const NOW = Date.parse('2026-12-01T12:00:00.000Z')
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()

describe('plural', () => {
  it.each([
    [0, 'key', undefined, '0 keys'],
    [1, 'key', undefined, '1 key'],
    [2, 'entry', 'entries', '2 entries'],
    [1, 'entry', 'entries', '1 entry'],
  ])('%i %s', (n, one, many, out) => {
    expect(plural(n, one, many)).toBe(out)
  })
})

describe('unit', () => {
  it('returns the noun only', () => {
    expect(unit(1, 'key')).toBe('key')
    expect(unit(0, 'key')).toBe('keys')
    expect(unit(2, 'match', 'matches')).toBe('matches')
  })
})

describe('rel', () => {
  it('uses the locale for relative time', () => {
    expect(rel(ago(0.2), NOW, 'en')).toBe('just now')
    expect(rel(ago(12), NOW, 'en')).toBe('12 minutes ago')
    expect(rel(ago(180), NOW, 'en')).toBe('3 hours ago')
    expect(rel(ago(1440), NOW, 'en')).toBe('yesterday')
    expect(rel(ago(4 * 1440), NOW, 'en')).toBe('4 days ago')
    expect(rel(ago(12), NOW, 'de')).toBe('vor 12 Minuten')
  })
  it('says never for a missing or unparsable date', () => {
    expect(rel(undefined, NOW)).toBe('never')
    expect(rel('nope', NOW)).toBe('never')
  })
})

describe('fdate', () => {
  it('formats in the locale', () => {
    expect(fdate('2026-12-01T12:00:00.000Z', 'en-GB')).toBe('1 Dec 2026')
    expect(fdate('2026-12-01T12:00:00.000Z', 'en-US')).toBe('Dec 1, 2026')
  })
  it('shows a dash for a missing date', () => {
    expect(fdate(undefined)).toBe('—')
    expect(fdate('nope')).toBe('—')
  })
})
