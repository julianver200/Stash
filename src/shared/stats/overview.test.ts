import { describe, expect, it } from 'vitest'
import type { Meta } from '../ipc/meta'
import {
  EXPIRING_DAYS,
  envExpirySummary,
  expiryStatus,
  localDateString,
  overviewStats,
  staleKeyCount,
} from './overview'

const DAY = 86_400_000
// Wednesday 2026-11-25 12:00 UTC; its week starts Monday 2026-11-23.
const NOW = Date.parse('2026-11-25T12:00:00.000Z')
const ago = (days: number) => new Date(NOW - days * DAY).toISOString()

let n = 0
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
const project = (name: string, extra: Partial<Meta> = {}): Meta => ({
  id: id(),
  kind: 'project',
  name,
  ...extra,
})
const env = (p: Meta, name: string, keys: string[] = [], extra: Partial<Meta> = {}): Meta => ({
  id: id(),
  kind: 'environment',
  projectId: p.id,
  name,
  keys,
  rotated: {},
  ...extra,
})
const login = (extra: Partial<Meta> = {}): Meta => ({ id: id(), kind: 'login', ...extra })
const note = (extra: Partial<Meta> = {}): Meta => ({ id: id(), kind: 'note', ...extra })

describe('overviewStats', () => {
  it('returns zeros and 12 empty weeks for an empty vault', () => {
    const s = overviewStats([], NOW)
    expect(Object.values(s.totals).every((v) => v === 0)).toBe(true)
    expect(s.health).toEqual({
      loginsWith2fa: 0,
      logins: 0,
      staleKeys: 0,
      staleEnvs: 0,
      damaged: 0,
      weakPasswords: 0,
      reusedPasswords: 0,
      expired: 0,
      expiring: 0,
    })
    expect(s.perProject).toEqual([])
    expect(s.activity).toHaveLength(12)
    expect(s.activity.every((w) => w.added === 0)).toBe(true)
    expect(s.activity[11]?.weekStart).toBe('2026-11-23')
    expect(s.activity[0]?.weekStart).toBe('2026-09-07')
  })

  it('counts totals, keys, prod keys, 2FA logins, and copies in the last 7 days', () => {
    const p = project('acme')
    const items = [
      p,
      env(p, 'prod', ['A', 'B']),
      env(p, 'Production-eu', ['C']),
      env(p, 'dev', ['A']),
      login({ hasTotp: true, lastCopiedAt: ago(1) }),
      login({ lastCopiedAt: ago(8) }),
      note({ projectId: p.id, lastCopiedAt: ago(7) }),
    ]
    const s = overviewStats(items, NOW)
    expect(s.totals).toEqual({
      entries: 6,
      logins: 2,
      environments: 3,
      notes: 1,
      projects: 1,
      keys: 4,
      prodKeys: 3,
      copied7d: 2,
    })
    expect(s.health).toMatchObject({ loginsWith2fa: 1, logins: 2 })
  })

  it('excludes items inside the undo window, even damaged ones', () => {
    const p = project('acme')
    const items = [
      p,
      env(p, 'prod', ['A'], { voidUntil: ago(-0.001) }),
      login({ voidUntil: ago(-0.001), damaged: true }),
      project('gone', { voidUntil: ago(-0.001) }),
    ]
    const s = overviewStats(items, NOW)
    expect(s.totals.entries).toBe(0)
    expect(s.totals.projects).toBe(1)
    expect(s.health.damaged).toBe(0)
  })

  it('counts damaged entries only in health.damaged, and never a damaged project', () => {
    const p = project('acme')
    const items = [
      p,
      project('broken', { damaged: true }),
      env(p, 'prod', ['A'], { damaged: true, createdAt: ago(1) }),
      login({ damaged: true }),
      login(),
    ]
    const s = overviewStats(items, NOW)
    expect(s.health.damaged).toBe(2)
    expect(s.totals).toMatchObject({ entries: 1, projects: 1, keys: 0, environments: 0 })
    expect(s.activity.reduce((a, w) => a + w.added, 0)).toBe(0)
  })

  it('marks keys stale by rotated date, falling back to env createdAt', () => {
    const p = project('acme')
    const items = [
      p,
      // Rotated dates win over createdAt: OLD is stale, NEW is fresh.
      env(p, 'prod', ['OLD', 'NEW'], {
        rotated: { OLD: ago(91), NEW: ago(10) },
        createdAt: ago(400),
      }),
      // No rotated date: stale through an old createdAt.
      env(p, 'staging', ['A', 'B'], { createdAt: ago(120) }),
      // No rotated date, fresh createdAt.
      env(p, 'dev', ['C'], { createdAt: ago(30) }),
      // No rotated date and no createdAt: not stale.
      env(p, 'qa', ['D']),
    ]
    expect(overviewStats(items, NOW).health).toMatchObject({ staleKeys: 3, staleEnvs: 2 })
  })

  it('counts a key exactly 90 days old as stale (AC-52: 90 days or more)', () => {
    const p = project('acme')
    const e = env(p, 'prod', ['EDGE', 'YOUNG'], { rotated: { EDGE: ago(90), YOUNG: ago(89.99) } })
    expect(staleKeyCount(e, NOW)).toBe(1)
    expect(staleKeyCount(login(), NOW)).toBe(0)
  })

  it('buckets entries added by Monday-start UTC weeks', () => {
    const monday = Date.parse('2026-11-23T00:00:00.000Z')
    const items = [
      login({ createdAt: new Date(monday).toISOString() }),
      login({ createdAt: new Date(monday - 1).toISOString() }),
      login({ createdAt: '2026-09-07T00:00:00.000Z' }),
      login({ createdAt: '2026-09-06T23:59:59.999Z' }),
      login({ createdAt: 'not a date' }),
    ]
    const a = overviewStats(items, NOW).activity
    expect(a[11]?.added).toBe(1)
    expect(a[10]?.added).toBe(1)
    expect(a[0]?.added).toBe(1)
    expect(a.reduce((s, w) => s + w.added, 0)).toBe(3)
  })

  it('ranks projects by keys, splits prod from other keys, breaks ties A-Z, and keeps the top 8', () => {
    const big = project('big')
    const items: Meta[] = [
      big,
      env(big, 'prod', ['A', 'B', 'C']),
      env(big, 'dev', ['A']),
      project('empty'),
    ]
    for (const name of ['Beta', 'alpha', 'c', 'd', 'e', 'f', 'g', 'h']) {
      const p = project(name)
      items.push(p, env(p, 'dev', ['X']), env(p, 'prod'))
    }
    const s = overviewStats(items, NOW)
    expect(s.perProject).toHaveLength(8)
    expect(s.perProject[0]).toMatchObject({ name: 'big', prodKeys: 3, otherKeys: 1 })
    expect(s.perProject.slice(1, 3).map((p) => p.name)).toEqual(['alpha', 'Beta'])
    expect(s.perProject.some((p) => p.name === 'empty')).toBe(false)
  })
})

describe('expiry helpers and v1.1 health stats', () => {
  it('formats localDateString using local calendar components', () => {
    const dt = new Date(2026, 10, 25, 23, 55, 0, 0).getTime()
    expect(localDateString(dt)).toBe('2026-11-25')
  })

  it('classifies expiryStatus on local calendar day boundaries (EXPIRING_DAYS = 14)', () => {
    expect(EXPIRING_DAYS).toBe(14)
    const now = new Date(2026, 10, 25, 0, 5, 0, 0).getTime() // 2026-11-25 00:05 local
    expect(expiryStatus(undefined, now)).toBeNull()
    expect(expiryStatus('not-a-date', now)).toBeNull()
    expect(expiryStatus('2026-11-24', now)).toBe('expired')
    expect(expiryStatus('2026-11-25', now)).toBe('expired') // start of that day in local time
    expect(expiryStatus('2026-11-26', now)).toBe('expiring')
    expect(expiryStatus('2026-12-09', now)).toBe('expiring') // exactly +14 days
    expect(expiryStatus('2026-12-10', now)).toBeNull() // +15 days
  })

  it('summarizes environment KEY expiries and picks soonest dates', () => {
    const p = project('acme')
    const now = new Date(2026, 10, 25, 12, 0, 0, 0).getTime()
    const e = env(p, 'prod', ['A', 'B', 'C', 'D', 'E'], {
      expires: {
        A: '2026-11-20',
        B: '2026-11-10',
        C: '2026-12-08',
        D: '2026-11-29',
        E: '2027-01-01',
        ORPHAN: '2020-01-01',
      },
    })
    expect(envExpirySummary(e, now)).toEqual({
      expired: 2,
      expiring: 2,
      soonestExpired: '2026-11-10',
      soonestExpiring: '2026-11-29',
    })
    expect(envExpirySummary(login({ expiresAt: '2026-11-20' }), now)).toEqual({
      expired: 0,
      expiring: 0,
    })
  })

  it('counts weak, reused, expired, and expiring Logins + KEYs while skipping damaged and voidUntil', () => {
    const p = project('acme')
    const now = new Date(2026, 10, 25, 12, 0, 0, 0).getTime()
    const items = [
      p,
      login({ weak: true, reused: true, expiresAt: '2026-11-25' }),
      login({ weak: true, expiresAt: '2026-12-09' }),
      login({ reused: true, expiresAt: '2026-12-10' }),
      login({ weak: true, reused: true, expiresAt: '2026-11-01', damaged: true }),
      login({
        weak: true,
        reused: true,
        expiresAt: '2026-11-01',
        voidUntil: '2026-11-25T12:01:00Z',
      }),
      env(p, 'prod', ['K1', 'K2', 'K3'], {
        expires: { K1: '2026-11-01', K2: '2026-11-28', K3: '2026-12-05' },
      }),
      env(p, 'voided', ['K4'], {
        expires: { K4: '2026-11-01' },
        voidUntil: '2026-11-25T12:01:00Z',
      }),
    ]
    const s = overviewStats(items, now)
    expect(s.health).toMatchObject({
      weakPasswords: 2,
      reusedPasswords: 2,
      expired: 2, // 1 login + 1 KEY
      expiring: 3, // 1 login + 2 KEYs
    })
  })
})
