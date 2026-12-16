import { describe, expect, it } from 'vitest'
import type { Meta } from '../ipc/meta'
import {
  QUALIFIER_DOCS,
  applyFilters,
  keyish,
  listView,
  parseQuery,
  search,
  sortRows,
  type Row,
} from './search'

const t = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString()
let n = 0
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`

const acme: Meta = { id: id(), kind: 'project', name: 'acme-api', pinned: false }
const billing: Meta = { id: id(), kind: 'project', name: 'billing', pinned: false }
const env = (p: Meta, name: string, keys: string[], extra: Partial<Meta> = {}): Meta => ({
  id: id(),
  kind: 'environment',
  projectId: p.id,
  name,
  keys,
  rotated: {},
  createdAt: t(9000),
  updatedAt: t(100),
  ...extra,
})
const prod = env(acme, 'prod', ['STRIPE_SECRET_KEY', 'DATABASE_URL'], { lastCopiedAt: t(5) })
const staging = env(acme, 'staging', ['STRIPE_SECRET_KEY', 'DATABASE_URL'])
const bdev = env(billing, 'dev', ['STRIPE_WEBHOOK_SECRET'])
const gh: Meta = {
  id: id(),
  kind: 'login',
  title: 'GitHub',
  username: 'jq@example.dev',
  url: 'https://github.com/stripe',
  hasTotp: true,
  createdAt: t(8000),
  updatedAt: t(50),
  lastCopiedAt: t(1),
}
const mail: Meta = {
  id: id(),
  kind: 'login',
  title: 'Mailgun',
  username: 'api',
  url: '',
  hasTotp: false,
  createdAt: t(7000),
  updatedAt: t(20),
}
const runbook: Meta = {
  id: id(),
  kind: 'note',
  title: 'Prod DB runbook',
  projectId: acme.id,
  createdAt: t(6000),
  updatedAt: t(10),
}
const damaged: Meta = { id: id(), kind: 'login', title: 'Damaged entry', damaged: true }
const ALL = [acme, billing, prod, staging, bdev, gh, mail, runbook, damaged]

const titles = (rows: Row[]) =>
  rows.map((r) => (r.key ? `KEY ${r.key} @${r.meta.name}` : (r.meta.title ?? r.meta.name)))

describe('parseQuery (AC-49)', () => {
  it('splits words and the kind:, env:, and project: qualifiers, case-insensitively', () => {
    expect(parseQuery('Stripe ENV:Prod project:acme-api kind:key')).toEqual({
      words: ['stripe'],
      kind: ['key'],
      env: ['prod'],
      project: ['acme-api'],
      is: [],
      key: [],
      unknownIs: [],
    })
  })
  it('an unknown qualifier is searched as plain text', () => {
    expect(parseQuery('foo:bar baz').words).toEqual(['foo:bar', 'baz'])
  })
  it('normalizes type: into kind, parses is: and key:, and records unknown is: as plain text and unknownIs', () => {
    expect(parseQuery('TYPE:Login is:Weak IS:reused key:*_SECRET* is:Bogus')).toEqual({
      words: ['is:bogus'],
      kind: ['login'],
      env: [],
      project: [],
      is: ['weak', 'reused'],
      key: ['*_secret*'],
      unknownIs: ['is:bogus'],
    })
  })
})

describe('search (AC-4, AC-5)', () => {
  it('"stripe prod" finds STRIPE_SECRET_KEY in acme-api · prod as a KEY row', () => {
    const r = search(ALL, 'stripe prod')
    expect(r[0]).toMatchObject({ key: 'STRIPE_SECRET_KEY' })
    expect(r[0]!.meta.id).toBe(prod.id)
  })

  it('every word must match some field of the result', () => {
    expect(search(ALL, 'github mailgun')).toEqual([])
  })

  it('never matches URLs, values, passwords, or note bodies', () => {
    // "stripe" appears only in GitHub's URL, so GitHub must not match on it.
    expect(search(ALL, 'stripe').some((r) => r.meta.id === gh.id)).toBe(false)
    expect(search(ALL, 'github.com')).toEqual([])
  })

  it('a KEY row appears only when a word matches its KEY name', () => {
    const r = search(ALL, 'acme')
    expect(r.some((x) => x.key)).toBe(false)
    expect(r.map((x) => x.meta.id)).toEqual(
      expect.arrayContaining([prod.id, staging.id, runbook.id]),
    )
  })

  it('KEY rows rank first for a query with "_" or 3+ uppercase characters', () => {
    expect(keyish('STR')).toBe(true)
    expect(keyish('db_url')).toBe(true)
    expect(keyish('st')).toBe(false)
    expect(keyish('Stripe')).toBe(false)
    const r = search(ALL, 'STRIPE')
    expect(r.slice(0, 3).every((x) => x.key)).toBe(true)
  })

  it('matches usernames, project names, and environment names', () => {
    expect(search(ALL, 'jq@').map((r) => r.meta.id)).toEqual([gh.id])
    expect(search(ALL, 'billing').map((r) => r.meta.id)).toContain(bdev.id)
    expect(search(ALL, 'staging').map((r) => r.meta.id)).toContain(staging.id)
  })

  it('shows at most 20 results', () => {
    const many: Meta[] = Array.from({ length: 50 }, (_, i) => ({
      id: id(),
      kind: 'login',
      title: `Login ${i}`,
      username: 'u',
      url: '',
      hasTotp: false,
      createdAt: t(1),
      updatedAt: t(1),
    }))
    expect(search(many, 'login')).toHaveLength(20)
  })

  it('never lists projects or damaged rows as search results', () => {
    expect(search(ALL, 'damaged')).toEqual([])
    expect(search(ALL, 'acme').some((r) => r.meta.kind === 'project')).toBe(false)
  })
})

describe('chips and qualifiers (AC-49)', () => {
  it('env:prod stripe finds every prod Stripe KEY and nothing else', () => {
    expect(titles(search(ALL, 'env:prod stripe'))).toEqual(['KEY STRIPE_SECRET_KEY @prod'])
  })
  it('chips in one group OR; groups AND; chips AND the query', () => {
    const r = search(ALL, 'stripe', { kind: ['key'], env: ['prod', 'dev'] })
    expect(titles(r).sort()).toEqual([
      'KEY STRIPE_SECRET_KEY @prod',
      'KEY STRIPE_WEBHOOK_SECRET @dev',
    ])
  })
  it('kind:login keeps only logins; a qualifier never matches values', () => {
    expect(search(ALL, 'kind:login git').map((r) => r.meta.id)).toEqual([gh.id])
  })
  it('a query of only qualifiers lists everything they allow', () => {
    expect(
      search(ALL, 'project:acme-api kind:env')
        .map((r) => r.meta.id)
        .sort(),
    ).toEqual([prod.id, staging.id].sort())
  })
})

describe('list views, filters, sort (AC-47, AC-50, AC-51)', () => {
  it('Recent lists entries by latest activity (added, edited, or copied), newest first', () => {
    // gh copied 1 min ago, prod copied 5, runbook edited 10, mail edited 20, the rest edited 100.
    // Projects and damaged entries are left out.
    expect(listView(ALL, { view: 'recent' }).map((r) => r.meta.id)).toEqual([
      gh.id,
      prod.id,
      runbook.id,
      mail.id,
      staging.id,
      bdev.id,
    ])
  })
  it('Recent keeps at most 8 entries and skips entries in their undo window', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      env(acme, `e${i}`, [], { updatedAt: t(i + 1) }),
    )
    const gone = env(acme, 'gone', [], { updatedAt: t(0), voidUntil: t(-1) })
    const rows = listView([...many, gone], { view: 'recent' })
    expect(rows.map((r) => r.meta.name)).toEqual(['e0', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7'])
  })
  it('a project view lists its environments and notes', () => {
    expect(listView(ALL, { view: 'project', projectId: billing.id }).map((r) => r.meta.id)).toEqual(
      [bdev.id],
    )
    expect(
      listView(ALL, { view: 'project', projectId: acme.id })
        .map((r) => r.meta.id)
        .sort(),
    ).toEqual([prod.id, staging.id, runbook.id].sort())
  })
  it('All lists every entry but projects, damaged rows included', () => {
    expect(listView(ALL, { view: 'all' }).map((r) => r.meta.id)).toContain(damaged.id)
    expect(listView(ALL, { view: 'all' }).some((r) => r.meta.kind === 'project')).toBe(false)
  })
  it('Has 2FA keeps logins with 2FA and excludes kinds it does not apply to', () => {
    const rows = applyFilters(listView(ALL, { view: 'all' }), ALL, { hasTotp: true })
    expect(rows.map((r) => r.meta.id)).toEqual([gh.id])
  })
  it('the environment filter keeps matching environments only', () => {
    const rows = applyFilters(listView(ALL, { view: 'all' }), ALL, { env: ['staging'] })
    expect(rows.map((r) => r.meta.id)).toEqual([staging.id])
  })
  it('the Overview health filters: without 2FA, not rotated in 90 days, damaged', () => {
    const all = listView(ALL, { view: 'all' })
    expect(applyFilters(all, ALL, { noTotp: true }).map((r) => r.meta.id)).toEqual([mail.id])
    const old = { ...staging, createdAt: new Date(Date.now() - 100 * 86_400_000).toISOString() }
    const withOld = all.map((r) => (r.meta.id === staging.id ? { ...r, meta: old } : r))
    expect(applyFilters(withOld, ALL, { stale90d: true }).map((r) => r.meta.id)).toEqual([
      staging.id,
    ])
    expect(applyFilters(all, ALL, { damaged: true }).map((r) => r.meta.id)).toEqual([damaged.id])
    // An entry in its undo window is not counted by the Overview, so it never matches a health filter.
    const voided = all.map((r) =>
      r.meta.id === mail.id ? { ...r, meta: { ...mail, voidUntil: 'x' } } : r,
    )
    expect(applyFilters(voided, ALL, { noTotp: true })).toEqual([])
  })
  it('Copied in the last 7 days', () => {
    const rows = applyFilters(listView(ALL, { view: 'all' }), ALL, { copied7d: true })
    expect(rows.map((r) => r.meta.id).sort()).toEqual([gh.id, prod.id].sort())
  })
  it('sorts by name A–Z by default, and by last copied, edited, or created', () => {
    const rows = listView(ALL, { view: 'login' })
    expect(sortRows(rows, ALL, 'name').map((r) => r.meta.title)).toEqual([
      'Damaged entry',
      'GitHub',
      'Mailgun',
    ])
    expect(sortRows(rows, ALL, 'lastCopied')[0]!.meta.id).toBe(gh.id)
    expect(sortRows(rows, ALL, 'edited')[0]!.meta.id).toBe(mail.id)
    expect(sortRows(rows, ALL, 'created')[0]!.meta.id).toBe(mail.id)
  })
  it('Last copied puts the one copied entry first even when the rest were never copied', () => {
    const never = [mail, prod, staging, bdev, runbook].map((m) => ({
      ...m,
      lastCopiedAt: undefined,
    }))
    const rows = [...never, { ...gh }].map((meta) => ({ rid: meta.id, meta }))
    expect(sortRows(rows, ALL, 'lastCopied')[0]!.meta.id).toBe(gh.id)
  })
})

describe('v1.1 and v1.2 search qualifiers and filters (AC-69 to AC-72)', () => {
  const now = new Date(2026, 10, 25, 12, 0, 0, 0).getTime()
  const p = { id: id(), kind: 'project' as const, name: 'ops', pinned: false }
  const lWeakExpired: Meta = {
    id: id(),
    kind: 'login',
    title: 'Legacy Panel',
    username: 'admin',
    url: '',
    hasTotp: false,
    weak: true,
    reused: false,
    expiresAt: '2026-11-25',
    createdAt: t(500),
    updatedAt: t(10),
  }
  const lWeakReusedTotp: Meta = {
    id: id(),
    kind: 'login',
    title: 'Shared Portal',
    username: 'user',
    url: '',
    hasTotp: true,
    weak: true,
    reused: true,
    expiresAt: '2026-12-09',
    createdAt: t(500),
    updatedAt: t(5),
  }
  const lReusedOnly: Meta = {
    id: id(),
    kind: 'login',
    title: 'Backup Portal',
    username: 'user2',
    url: '',
    hasTotp: false,
    weak: false,
    reused: true,
    expiresAt: '2026-12-10',
    createdAt: t(500),
    updatedAt: t(15),
  }
  const lVoided: Meta = {
    id: id(),
    kind: 'login',
    title: 'Voided Login',
    weak: true,
    reused: true,
    expiresAt: '2026-11-01',
    voidUntil: '2026-11-25T12:01:00Z',
    updatedAt: t(1),
  }
  const eOpsProd: Meta = {
    id: id(),
    kind: 'environment',
    projectId: p.id,
    name: 'prod',
    keys: ['EXPIRED_TOKEN', 'EXPIRING_TOKEN', 'FRESH_TOKEN'],
    rotated: {},
    expires: {
      EXPIRED_TOKEN: '2026-11-24',
      EXPIRING_TOKEN: '2026-12-01',
      FRESH_TOKEN: '2027-06-01',
    },
    updatedAt: t(3),
  }
  const eOpsDev: Meta = {
    id: id(),
    kind: 'environment',
    projectId: p.id,
    name: 'dev',
    keys: ['DB_PASSWORD', 'db.url'],
    rotated: {},
    updatedAt: t(8),
  }
  const items = [p, lWeakExpired, lWeakReusedTotp, lReusedOnly, lVoided, eOpsProd, eOpsDev, runbook]

  it('filters Logins by is:weak, is:reused, is:totp, combining repeated is: with AND', () => {
    expect(
      search(items, 'is:weak', {}, now)
        .map((r) => r.rid)
        .sort(),
    ).toEqual([lWeakExpired.id, lWeakReusedTotp.id].sort())
    expect(
      search(items, 'is:reused', {}, now)
        .map((r) => r.rid)
        .sort(),
    ).toEqual([lWeakReusedTotp.id, lReusedOnly.id].sort())
    expect(search(items, 'is:totp', {}, now).map((r) => r.rid)).toEqual([lWeakReusedTotp.id])
    expect(search(items, 'is:weak is:reused', {}, now).map((r) => r.rid)).toEqual([
      lWeakReusedTotp.id,
    ])
    expect(search(items, 'is:weak is:totp', {}, now).map((r) => r.rid)).toEqual([
      lWeakReusedTotp.id,
    ])
    expect(search(items, 'is:weak is:reused is:expired', {}, now)).toEqual([])
  })

  it('surfaces matching Logins, envs, and per-KEY rows for is:expired and is:expiring with no words', () => {
    expect(
      search(items, 'is:expired', {}, now)
        .map((r) => r.rid)
        .sort(),
    ).toEqual([lWeakExpired.id, eOpsProd.id, `${eOpsProd.id}:EXPIRED_TOKEN`].sort())
    expect(
      search(items, 'is:expiring', {}, now)
        .map((r) => r.rid)
        .sort(),
    ).toEqual([lWeakReusedTotp.id, eOpsProd.id, `${eOpsProd.id}:EXPIRING_TOKEN`].sort())
    expect(search(items, 'is:expired is:expiring', {}, now).map((r) => r.rid)).toEqual([
      eOpsProd.id,
    ])
  })

  it('matches key:<pattern> case-insensitively with * wildcard or exact match without *', () => {
    expect(
      search(items, 'key:*_TOKEN', {}, now)
        .map((r) => r.key)
        .sort(),
    ).toEqual(['EXPIRING_TOKEN', 'EXPIRED_TOKEN', 'FRESH_TOKEN'].sort())
    expect(search(items, 'key:expired_token', {}, now).map((r) => r.key)).toEqual(['EXPIRED_TOKEN'])
    expect(search(items, 'key:TOKEN', {}, now)).toEqual([]) // no * -> exact match only
    expect(search(items, 'key:db.url', {}, now).map((r) => r.key)).toEqual(['db.url'])
    expect(search(items, 'key:*_TOKEN is:expired', {}, now).map((r) => r.rid)).toEqual([
      `${eOpsProd.id}:EXPIRED_TOKEN`,
    ])
    expect(
      search(items, 'key:db* key:expired*', {}, now)
        .map((r) => r.key)
        .sort(),
    ).toEqual(['DB_PASSWORD', 'db.url', 'EXPIRED_TOKEN'].sort())
    expect(
      search(items, 'key:*_TOKEN prod', {}, now)
        .map((r) => r.rid)
        .sort(),
    ).toEqual(
      [
        `${eOpsProd.id}:EXPIRED_TOKEN`,
        `${eOpsProd.id}:EXPIRING_TOKEN`,
        `${eOpsProd.id}:FRESH_TOKEN`,
      ].sort(),
    )
  })

  it('supports type: as alias for kind: and searches unknown is: as plain text', () => {
    expect(search(items, 'type:note', {}, now).map((r) => r.rid)).toEqual([runbook.id])
    expect(search(items, 'type:login is:totp', {}, now).map((r) => r.rid)).toEqual([
      lWeakReusedTotp.id,
    ])
    const oddLogin: Meta = { id: id(), kind: 'login', title: 'is:bogus check', updatedAt: t(1) }
    expect(search([...items, oddLogin], 'is:bogus', {}, now).map((r) => r.rid)).toEqual([
      oddLogin.id,
    ])
  })

  it('applies weak, reused, expired, and expiring list filters', () => {
    const rows = listView(items, { view: 'all' })
    expect(
      applyFilters(rows, items, { weak: true }, now)
        .map((r) => r.meta.id)
        .sort(),
    ).toEqual([lWeakExpired.id, lWeakReusedTotp.id].sort())
    expect(
      applyFilters(rows, items, { reused: true }, now)
        .map((r) => r.meta.id)
        .sort(),
    ).toEqual([lWeakReusedTotp.id, lReusedOnly.id].sort())
    expect(
      applyFilters(rows, items, { expired: true }, now)
        .map((r) => r.meta.id)
        .sort(),
    ).toEqual([lWeakExpired.id, eOpsProd.id].sort())
    expect(
      applyFilters(rows, items, { expiring: true }, now)
        .map((r) => r.meta.id)
        .sort(),
    ).toEqual([lWeakReusedTotp.id, eOpsProd.id].sort())
  })

  it('exports QUALIFIER_DOCS with all supported qualifiers', () => {
    expect(QUALIFIER_DOCS.map((d) => d.token)).toEqual(
      expect.arrayContaining([
        'is:expired',
        'is:expiring',
        'is:weak',
        'is:reused',
        'is:totp',
        'key:',
        'kind:',
        'type:',
        'env:',
        'project:',
      ]),
    )
    for (const d of QUALIFIER_DOCS) {
      expect(d.token.length).toBeGreaterThan(0)
      expect(d.syntax.length).toBeGreaterThan(0)
      expect(d.description.length).toBeGreaterThan(0)
    }
  })
})
