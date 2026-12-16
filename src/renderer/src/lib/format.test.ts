import { describe, expect, it } from 'vitest'
import type { Meta } from '../../../shared/ipc/meta'
import {
  applySearchSuggestion,
  buildSearchQuery,
  chipsToStoreChips,
  envExpiryLabel,
  expiryLabel,
  extractCompletedChips,
  fdate,
  parseQualifierToken,
  plural,
  popLastSearchChip,
  qualifierSuggestions,
  recentDescription,
  rel,
  syncChipsToSearchChips,
  unit,
} from './format'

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
  it('formats YYYY-MM-DD local dates without timezone off-by-one', () => {
    expect(fdate('2026-12-01', 'en-GB')).toBe('1 Dec 2026')
    expect(fdate('2026-12-01', 'en-US')).toBe('Dec 1, 2026')
  })
})

describe('expiryLabel and envExpiryLabel (AC-65)', () => {
  const localNow = new Date(2026, 10, 25, 12, 0, 0, 0).getTime()

  it('formats expired, expiring within 14d, and future Login/KEY dates', () => {
    expect(expiryLabel(undefined, localNow, 'en-US')).toBeNull()
    expect(expiryLabel('invalid', localNow, 'en-US')).toBeNull()
    expect(expiryLabel('2026-11-25', localNow, 'en-US')).toEqual({
      status: 'expired',
      tone: 'danger',
      text: 'Expired Nov 25, 2026',
    })
    expect(expiryLabel('2026-12-05', localNow, 'en-US')).toEqual({
      status: 'expiring',
      tone: 'warn',
      text: 'Expires Dec 5, 2026',
    })
    expect(expiryLabel('2027-03-01', localNow, 'en-US')).toEqual({
      status: 'scheduled',
      tone: 'muted',
      text: 'Expires Mar 1, 2027',
    })
  })

  it('formats environment soonest expiry state (expired count beats expiring/future)', () => {
    const baseEnv: Meta = {
      id: 'e1',
      kind: 'environment',
      name: 'prod',
      keys: ['A', 'B', 'C'],
      expires: { A: '2026-11-20', B: '2026-12-01', C: '2027-02-01' },
    }
    expect(envExpiryLabel(baseEnv, localNow, 'en-US')).toEqual({
      status: 'expired',
      tone: 'danger',
      text: '1 KEY expired',
    })
    expect(
      envExpiryLabel(
        { ...baseEnv, expires: { A: '2026-11-20', B: '2026-11-24' } },
        localNow,
        'en-US',
      ),
    ).toEqual({
      status: 'expired',
      tone: 'danger',
      text: '2 KEYs expired',
    })
    expect(
      envExpiryLabel(
        { ...baseEnv, expires: { B: '2026-12-01', C: '2027-02-01' } },
        localNow,
        'en-US',
      ),
    ).toEqual({
      status: 'expiring',
      tone: 'warn',
      text: 'KEY expires Dec 1, 2026',
    })
    expect(envExpiryLabel({ ...baseEnv, expires: { C: '2027-02-01' } }, localNow, 'en-US')).toEqual(
      {
        status: 'scheduled',
        tone: 'muted',
        text: 'KEY expires Feb 1, 2027',
      },
    )
    expect(envExpiryLabel({ ...baseEnv, damaged: true }, localNow, 'en-US')).toBeNull()
    expect(
      envExpiryLabel({ ...baseEnv, voidUntil: '2026-11-25T13:00:00Z' }, localNow, 'en-US'),
    ).toBeNull()
  })
})

describe('search chips, Backspace pop, sync, and autocomplete (AC-69 to AC-72)', () => {
  it('parses valid qualifiers and marks unknown is: as error chip', () => {
    expect(parseQualifierToken('env:Prod')).toEqual({
      raw: 'env:Prod',
      prefix: 'env',
      value: 'prod',
    })
    expect(parseQualifierToken('TYPE:Login')).toEqual({
      raw: 'TYPE:Login',
      prefix: 'kind',
      value: 'login',
    })
    expect(parseQualifierToken('is:weak')).toEqual({
      raw: 'is:weak',
      prefix: 'is',
      value: 'weak',
    })
    expect(parseQualifierToken('is:bogus')).toEqual({
      raw: 'is:bogus',
      prefix: 'is',
      value: 'bogus',
      error: true,
    })
    expect(parseQualifierToken('foo:bar')).toBeNull()
    expect(parseQualifierToken('kind:')).toBeNull()
  })

  it('extracts whitespace-terminated qualifiers only when cursor is past the token', () => {
    expect(extractCompletedChips('env:prod', 8, [])).toEqual({
      chips: [],
      text: 'env:prod',
      cursor: 8,
    })
    expect(extractCompletedChips('env:prod ', 9, [])).toEqual({
      chips: [{ raw: 'env:prod', prefix: 'env', value: 'prod' }],
      text: '',
      cursor: 0,
    })
    expect(extractCompletedChips('env:prod stripe', 15, [])).toEqual({
      chips: [{ raw: 'env:prod', prefix: 'env', value: 'prod' }],
      text: 'stripe',
      cursor: 6,
    })
    expect(extractCompletedChips('stripe env:prod ', 16, [])).toEqual({
      chips: [{ raw: 'env:prod', prefix: 'env', value: 'prod' }],
      text: 'stripe ',
      cursor: 7,
    })
    // Editing an unchipped token before existing text keeps it editable while cursor is on it.
    expect(extractCompletedChips('env:pro stripe', 7, [])).toEqual({
      chips: [],
      text: 'env:pro stripe',
      cursor: 7,
    })
  })

  it('pops the last chip back into editable text at index 0', () => {
    const chips = [
      { raw: 'is:weak', prefix: 'is' as const, value: 'weak' },
      { raw: 'env:prod', prefix: 'env' as const, value: 'prod' },
    ]
    expect(popLastSearchChip(chips, 'stripe')).toEqual({
      chips: [{ raw: 'is:weak', prefix: 'is', value: 'weak' }],
      text: 'env:prod stripe',
      cursor: 8,
    })
    expect(popLastSearchChip([], 'stripe')).toBeNull()
  })

  it('synchronizes search chips 1:1 with ListPane Chips and builds combined query', () => {
    const searchChips = [
      { raw: 'type:login', prefix: 'kind' as const, value: 'login' },
      { raw: 'env:prod', prefix: 'env' as const, value: 'prod' },
      { raw: 'is:weak', prefix: 'is' as const, value: 'weak' },
    ]
    expect(chipsToStoreChips(searchChips)).toEqual({ kind: ['login'], env: ['prod'] })
    expect(buildSearchQuery(searchChips, 'github')).toBe('type:login env:prod is:weak github')

    const synced = syncChipsToSearchChips({ kind: ['key'], env: ['prod', 'dev'] }, searchChips)
    expect(synced).toEqual([
      { raw: 'env:prod', prefix: 'env', value: 'prod' },
      { raw: 'is:weak', prefix: 'is', value: 'weak' },
      { raw: 'kind:key', prefix: 'kind', value: 'key' },
      { raw: 'env:dev', prefix: 'env', value: 'dev' },
    ])
  })

  it('suggests up to 8 matching qualifiers after 2 letters or a colon', () => {
    const items: Meta[] = [
      { id: 'p1', kind: 'project', name: 'acme-api' },
      { id: 'p2', kind: 'project', name: 'billing' },
      {
        id: 'e1',
        kind: 'environment',
        projectId: 'p1',
        name: 'prod',
        keys: ['STRIPE_SECRET_KEY', 'DATABASE_URL'],
      },
      { id: 'e2', kind: 'environment', projectId: 'p1', name: 'staging', keys: ['API_KEY'] },
    ]
    expect(qualifierSuggestions('g', 1, items)).toEqual([])
    expect(qualifierSuggestions('gi', 2, items)).toEqual([])
    expect(qualifierSuggestions('is:exp', 6, items).map((s) => s.token)).toEqual([
      'is:expired',
      'is:expiring',
    ])
    expect(qualifierSuggestions('is:', 3, items).map((s) => s.token)).toEqual([
      'is:expired',
      'is:expiring',
      'is:weak',
      'is:reused',
      'is:totp',
    ])
    expect(qualifierSuggestions('env:', 4, items).map((s) => s.token)).toEqual([
      'env:prod',
      'env:staging',
    ])
    expect(qualifierSuggestions('key:str', 7, items).map((s) => s.token)).toEqual([
      'key:STRIPE_SECRET_KEY',
    ])
    expect(qualifierSuggestions('key:*_SECRET*', 13, items)).toEqual([])
    expect(qualifierSuggestions('is', 2, items).length).toBeLessThanOrEqual(8)
  })

  it('applies complete suggestions as chips and partial prefixes as editable text', () => {
    expect(
      applySearchSuggestion([], 'stripe is:exp', 13, {
        token: 'is:expiring',
        label: 'is:expiring',
        description: '',
        complete: true,
      }),
    ).toEqual({
      chips: [{ raw: 'is:expiring', prefix: 'is', value: 'expiring' }],
      text: 'stripe ',
      cursor: 7,
    })

    expect(
      applySearchSuggestion([], 'en', 2, {
        token: 'env:',
        label: 'env:<name>',
        description: '',
        complete: false,
      }),
    ).toEqual({
      chips: [],
      text: 'env:',
      cursor: 4,
    })
  })
})

describe('recentDescription', () => {
  it('describes logins, environments, and notes with their latest activity', () => {
    expect(
      recentDescription(
        {
          id: 'l1',
          kind: 'login',
          title: 'GitHub',
          username: 'jq@example.dev',
          createdAt: ago(120),
          updatedAt: ago(60),
          lastCopiedAt: ago(5),
        },
        '',
        NOW,
        'en',
      ),
    ).toBe('jq@example.dev · Copied 5 minutes ago')

    expect(
      recentDescription(
        {
          id: 'l2',
          kind: 'login',
          title: 'Local',
          username: '',
          createdAt: ago(10),
          updatedAt: ago(10),
        },
        '',
        NOW,
        'en',
      ),
    ).toBe('Login · Added 10 minutes ago')

    expect(
      recentDescription(
        {
          id: 'e1',
          kind: 'environment',
          name: 'prod',
          keys: ['A', 'B', 'C'],
          createdAt: ago(180),
          updatedAt: ago(12),
        },
        'acme-api',
        NOW,
        'en',
      ),
    ).toBe('3 keys · Edited 12 minutes ago')

    expect(
      recentDescription(
        {
          id: 'n1',
          kind: 'note',
          title: 'Runbook',
          projectId: 'p1',
          createdAt: ago(180),
          updatedAt: ago(12),
        },
        'acme-api',
        NOW,
        'en',
      ),
    ).toBe('acme-api · Edited 12 minutes ago')

    expect(
      recentDescription(
        {
          id: 'n2',
          kind: 'note',
          title: 'Legacy',
          createdAt: ago(180),
          updatedAt: ago(180),
        },
        '',
        NOW,
        'en',
      ),
    ).toBe('Note · Added 3 hours ago')
  })
})
