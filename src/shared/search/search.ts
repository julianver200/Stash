// Vault search, list views, filters, and sort (PRD AC-4, AC-5, AC-47, AC-49 to AC-51, AC-69 to AC-72).
// Pure and metadata-only: it never sees a value, password, URL, TOTP secret, or note body.
import type { Meta } from '../ipc/meta'
import {
  classifyExpiryDate,
  envExpirySummaryAt,
  expiryWindow,
  staleKeyCount,
} from '../stats/overview'

export interface Row {
  /** Unique per row: the item id, or `${id}:${KEY}` for a KEY result. */
  rid: string
  meta: Meta
  key?: string
}

export type KindChip = 'login' | 'env' | 'note' | 'key'
export interface Chips {
  kind?: KindChip[]
  env?: string[]
}
export type IsFilter = 'expired' | 'expiring' | 'weak' | 'reused' | 'totp'
export interface Query {
  words: string[]
  kind: string[]
  env: string[]
  project: string[]
  is: IsFilter[]
  key: string[]
  unknownIs: string[]
}

export interface QualifierDoc {
  token: string
  syntax: string
  description: string
}

export const QUALIFIER_DOCS: readonly QualifierDoc[] = [
  { token: 'is:expired', syntax: 'is:expired', description: 'Expired Logins and KEYs' },
  {
    token: 'is:expiring',
    syntax: 'is:expiring',
    description: 'Logins and KEYs expiring within 14 days',
  },
  { token: 'is:weak', syntax: 'is:weak', description: 'Logins with weak passwords' },
  { token: 'is:reused', syntax: 'is:reused', description: 'Logins sharing a password' },
  { token: 'is:totp', syntax: 'is:totp', description: 'Logins with 2FA enabled' },
  { token: 'key:', syntax: 'key:<pattern>', description: 'Match KEY names (* wildcard)' },
  { token: 'kind:', syntax: 'kind:<login|env|note|key>', description: 'Filter by entry kind' },
  { token: 'type:', syntax: 'type:<login|env|note|key>', description: 'Another name for kind:' },
  { token: 'env:', syntax: 'env:<name>', description: 'Filter by environment name' },
  { token: 'project:', syntax: 'project:<name>', description: 'Filter by project name' },
]

export const MAX_RESULTS = 20
const IS_FILTERS = new Set<string>(['expired', 'expiring', 'weak', 'reused', 'totp'])
const KIND_ALIASES: Record<string, KindChip> = {
  login: 'login',
  logins: 'login',
  env: 'env',
  environment: 'env',
  note: 'note',
  notes: 'note',
  key: 'key',
  keys: 'key',
}

export function parseQuery(raw: string): Query {
  const q: Query = { words: [], kind: [], env: [], project: [], is: [], key: [], unknownIs: [] }
  for (const token of raw.trim().split(/\s+/).filter(Boolean)) {
    const m = /^([a-z]+):(.+)$/i.exec(token)
    const name = m?.[1]?.toLowerCase()
    const val = m?.[2]?.toLowerCase()
    if (m && name && val) {
      if (name === 'kind' || name === 'type') q.kind.push(val)
      else if (name === 'env' || name === 'project' || name === 'key') q[name].push(val)
      else if (name === 'is') {
        if (IS_FILTERS.has(val)) q.is.push(val as IsFilter)
        else {
          const lower = token.toLowerCase()
          q.words.push(lower)
          q.unknownIs.push(lower)
        }
      } else q.words.push(token.toLowerCase())
    } else q.words.push(token.toLowerCase())
  }
  return q
}

/** A query that looks like a KEY: contains "_", or is 3+ characters, all uppercase. */
export function keyish(raw: string): boolean {
  const s = raw.replace(/\s/g, '')
  return /_/.test(s) || (s.length >= 3 && /[A-Z]/.test(s) && s === s.toUpperCase())
}

// ---- index (lower-cased fields, rebuilt when the item array changes) ----

interface Entry {
  meta: Meta
  title: string
  username: string
  project: string
  env: string
  keys: { name: string; lower: string }[]
  rec: number
}

const cache = new WeakMap<readonly Meta[], Entry[]>()

function projectNames(items: readonly Meta[]): Map<string, string> {
  const m = new Map<string, string>()
  for (const x of items) if (x.kind === 'project' && x.name) m.set(x.id, x.name)
  return m
}

function index(items: readonly Meta[]): Entry[] {
  let e = cache.get(items)
  if (e) return e
  const projects = projectNames(items)
  e = []
  for (const meta of items) {
    if (meta.kind === 'project' || meta.damaged) continue
    const project = meta.projectId ? (projects.get(meta.projectId) ?? '') : ''
    e.push({
      meta,
      title: (meta.kind === 'environment'
        ? `${project} ${meta.name}`
        : (meta.title ?? '')
      ).toLowerCase(),
      username: (meta.username ?? '').toLowerCase(),
      project: project.toLowerCase(),
      env: meta.kind === 'environment' ? (meta.name ?? '').toLowerCase() : '',
      keys: (meta.keys ?? []).map((name) => ({ name, lower: name.toLowerCase() })),
      rec: recency(meta),
    })
  }
  cache.set(items, e)
  return e
}

// Word-start separators: space, _, ., -, @, :, /
const SEP = new Set([32, 95, 46, 45, 64, 58, 47])

/** Lower is better: field weight, plus a small penalty when the word is not at a word start. */
function score(field: string, word: string, weight: number): number {
  if (!field) return Infinity
  const i = field.indexOf(word)
  if (i < 0) return Infinity
  const atStart = i === 0 || SEP.has(field.charCodeAt(i - 1))
  return weight + (atStart ? 0 : 0.5) + i / 1000
}

const kindOf = (m: Meta): KindChip =>
  m.kind === 'environment' ? 'env' : m.kind === 'note' ? 'note' : 'login'

const recency = (m: Meta) => Date.parse(m.lastCopiedAt ?? m.updatedAt ?? '') || 0

type KeyMatcher = (lowerKey: string) => boolean

function compileKeyPattern(pattern: string): KeyMatcher {
  if (!pattern.includes('*')) return (k) => k === pattern
  const norm = pattern.replace(/\*+/g, '*')
  if (norm === '*') return () => true
  const inner = norm.slice(1, -1)
  if (norm.startsWith('*') && norm.endsWith('*') && !inner.includes('*')) {
    return (k) => k.includes(inner)
  }
  if (norm.endsWith('*') && !norm.slice(0, -1).includes('*')) {
    const prefix = norm.slice(0, -1)
    return (k) => k.startsWith(prefix)
  }
  if (norm.startsWith('*') && !norm.slice(1).includes('*')) {
    const suffix = norm.slice(1)
    return (k) => k.endsWith(suffix)
  }
  const escaped = norm.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  const re = new RegExp(`^${escaped}$`)
  return (k) => re.test(k)
}

function matchesEntryIs(m: Meta, is: IsFilter[], today: string, limit: string): boolean {
  if (!is.length) return true
  let expSummary: ReturnType<typeof envExpirySummaryAt> | undefined
  for (const f of is) {
    if (f === 'weak') {
      if (m.kind !== 'login' || !m.weak || m.voidUntil) return false
    } else if (f === 'reused') {
      if (m.kind !== 'login' || !m.reused || m.voidUntil) return false
    } else if (f === 'totp') {
      if (m.kind !== 'login' || !m.hasTotp) return false
    } else {
      if (m.voidUntil) return false
      if (m.kind === 'login') {
        if (classifyExpiryDate(m.expiresAt, today, limit) !== f) return false
      } else if (m.kind === 'environment') {
        expSummary ??= envExpirySummaryAt(m, today, limit)
        if ((f === 'expired' ? expSummary.expired : expSummary.expiring) === 0) return false
      } else {
        return false
      }
    }
  }
  return true
}

function passesQualifiers(
  e: Entry,
  isKey: boolean,
  q: Query,
  chips: Chips,
  today: string,
  limit: string,
  hasLoginOnlyIs: boolean,
): boolean {
  const kind: KindChip = isKey ? 'key' : kindOf(e.meta)
  if (q.kind.length && !q.kind.some((k) => (KIND_ALIASES[k] ?? k) === kind)) return false
  if (chips.kind?.length && !chips.kind.includes(kind)) return false
  if (q.env.length && !q.env.some((v) => e.env !== '' && e.env.startsWith(v))) return false
  if (
    chips.env?.length &&
    !chips.env.some((v) => e.env !== '' && e.env.startsWith(v.toLowerCase()))
  ) {
    return false
  }
  if (q.project.length && !q.project.some((v) => e.project !== '' && e.project.startsWith(v))) {
    return false
  }
  if (isKey) return !hasLoginOnlyIs
  if (q.key.length) return false
  return matchesEntryIs(e.meta, q.is, today, limit)
}

export function search(
  items: readonly Meta[],
  raw: string,
  chips: Chips = {},
  now = Date.now(),
): Row[] {
  const q = parseQuery(raw)
  const keysFirst = keyish(raw)
  const hasLoginOnlyIs = q.is.some((f) => f === 'weak' || f === 'reused' || f === 'totp')
  const isExpiryQuery = q.is.includes('expired') || q.is.includes('expiring')
  const keyMatchers = q.key.map(compileKeyPattern)
  const { today, limit } = isExpiryQuery ? expiryWindow(now) : { today: '', limit: '' }
  // Keep only the best MAX_RESULTS while scanning: a broad query can match tens of thousands of
  // KEY rows, and building and sorting all of them breaks the 16 ms budget (AC-4).
  type Hit = { e: Entry; key?: string; s: number; isKey: boolean; r: number }
  const top: Hit[] = []
  const tailRejects = (s: number, isKey: boolean, r: number): boolean => {
    if (top.length < MAX_RESULTS) return false
    const tail = top[MAX_RESULTS - 1]!
    return ((keysFirst ? Number(tail.isKey) - (isKey ? 1 : 0) : 0) || s - tail.s || tail.r - r) >= 0
  }
  const better = (a: Hit, b: Hit) =>
    (keysFirst ? Number(b.isKey) - Number(a.isKey) : 0) || a.s - b.s || b.r - a.r
  const offer = (e: Entry, key: string | undefined, s: number, isKey: boolean, r: number) => {
    if (tailRejects(s, isKey, r)) return
    const h: Hit = key ? { e, key, s, isKey, r } : { e, s, isKey, r }
    let i = top.length
    while (i > 0 && better(h, top[i - 1]!) < 0) i--
    top.splice(i, 0, h)
    if (top.length > MAX_RESULTS) top.pop()
  }
  const wordCount = q.words.length
  const w0 = wordCount === 1 ? q.words[0]! : ''
  for (const e of index(items)) {
    // The entry itself.
    if (passesQualifiers(e, false, q, chips, today, limit, hasLoginOnlyIs)) {
      let total = 0
      let ok = true
      for (let i = 0; i < wordCount; i++) {
        const w = q.words[i]!
        const s = Math.min(
          score(e.title, w, 0),
          score(e.username, w, 3),
          score(e.project, w, 1),
          score(e.env, w, 1),
        )
        if (s === Infinity) {
          ok = false
          break
        }
        total += s
      }
      if (ok) offer(e, undefined, total, false, e.rec)
    }
    // Its KEY rows: run when words match, key: is present, or is:expired/expiring filters KEYs.
    if (
      e.keys.length &&
      (wordCount > 0 || keyMatchers.length > 0 || isExpiryQuery) &&
      passesQualifiers(e, true, q, chips, today, limit, hasLoginOnlyIs)
    ) {
      if (isExpiryQuery && (e.meta.voidUntil || !e.meta.expires)) continue
      if (wordCount === 0 && tailRejects(0, true, e.rec)) continue
      const ctx0 = wordCount === 1 ? Math.min(score(e.project, w0, 1), score(e.env, w0, 1)) : 0
      const ctx =
        wordCount > 1
          ? q.words.map((w) => Math.min(score(e.project, w, 1), score(e.env, w, 1)))
          : null
      for (const k of e.keys) {
        if (keyMatchers.length && !keyMatchers.some((match) => match(k.lower))) continue
        if (isExpiryQuery) {
          const exp = e.meta.expires
          const rawDate = exp && Object.hasOwn(exp, k.name) ? exp[k.name] : undefined
          const status = classifyExpiryDate(rawDate, today, limit)
          if (q.is.some((f) => (f === 'expired' || f === 'expiring') && status !== f)) continue
        }
        if (wordCount === 1 && !keyMatchers.length && !isExpiryQuery && !k.lower.includes(w0)) {
          continue
        }
        if (wordCount > 1 && !keyMatchers.length && !isExpiryQuery) {
          let onKey = false
          for (let i = 0; i < wordCount; i++) {
            if (k.lower.includes(q.words[i]!)) {
              onKey = true
              break
            }
          }
          if (!onKey) continue
        }
        let total = 0
        let ok = true
        if (wordCount === 1) {
          const s = Math.min(score(k.lower, w0, 0), ctx0)
          if (s === Infinity) ok = false
          else total = s
        } else {
          for (let i = 0; i < wordCount; i++) {
            const s = Math.min(score(k.lower, q.words[i]!, 0), ctx![i]!)
            if (s === Infinity) {
              ok = false
              break
            }
            total += s
          }
        }
        if (ok) {
          offer(e, k.name, total, true, e.rec)
          if (wordCount === 0 && tailRejects(0, true, e.rec)) break
        }
      }
    }
  }
  return top.map((h) =>
    h.key
      ? { rid: `${h.e.meta.id}:${h.key}`, meta: h.e.meta, key: h.key }
      : { rid: h.e.meta.id, meta: h.e.meta },
  )
}

// ---- list views (no query) ----

export type View = 'overview' | 'recent' | 'all' | 'login' | 'note' | 'projects' | 'project'
export const RECENT_COUNT = 8

const ms = (iso?: string) => (iso ? Date.parse(iso) || 0 : 0)

/** An entry's latest activity: when it was added, edited, or copied, whichever is newest. */
export const activityAt = (m: Meta): number =>
  Math.max(ms(m.createdAt), ms(m.updatedAt), ms(m.lastCopiedAt))

export function listView(items: readonly Meta[], v: { view: View; projectId?: string }): Row[] {
  const live = items.filter((m) => m.kind !== 'project')
  const rows = (ms: Meta[]) => ms.map((meta) => ({ rid: meta.id, meta }))
  switch (v.view) {
    case 'overview':
    case 'projects': // the Projects page lists projects, not entries
      return []
    case 'recent':
      return rows(
        live
          .filter((m) => !m.damaged && !m.voidUntil)
          .sort((a, b) => activityAt(b) - activityAt(a))
          .slice(0, RECENT_COUNT),
      )
    case 'all':
      return rows(live)
    case 'login':
      return rows(live.filter((m) => m.kind === 'login'))
    case 'note':
      return rows(live.filter((m) => m.kind === 'note'))
    case 'project':
      return rows(live.filter((m) => m.kind === 'environment' && m.projectId === v.projectId))
  }
}

export interface Filters {
  env?: string[]
  hasTotp?: boolean
  copied7d?: boolean
  rotated90d?: boolean
  /** Opened from the Overview's health rows (AC-52, AC-59, AC-66); shown as removable chips, not in the Filter menu. */
  noTotp?: boolean
  stale90d?: boolean
  damaged?: boolean
  weak?: boolean
  reused?: boolean
  expired?: boolean
  expiring?: boolean
}

const DAY = 86_400_000

/** AC-50: a kind a filter does not apply to is excluded while that filter is on. */
export function applyFilters(
  rows: Row[],
  _items: readonly Meta[],
  f: Filters,
  now = Date.now(),
): Row[] {
  const checkExpiry = Boolean(f.expired || f.expiring)
  const { today, limit } = checkExpiry ? expiryWindow(now) : { today: '', limit: '' }
  return rows.filter(({ meta: m }) => {
    if (
      f.env?.length &&
      !(
        m.kind === 'environment' &&
        f.env.some((e) => (m.name ?? '').toLowerCase().startsWith(e.toLowerCase()))
      )
    ) {
      return false
    }
    if (f.hasTotp && !(m.kind === 'login' && m.hasTotp)) return false
    if (f.copied7d && !(m.lastCopiedAt && now - Date.parse(m.lastCopiedAt) <= 7 * DAY)) return false
    if (
      f.rotated90d &&
      !(
        m.kind === 'environment' &&
        Object.values(m.rotated ?? {}).some((d) => now - Date.parse(d) <= 90 * DAY)
      )
    ) {
      return false
    }
    if (f.noTotp && !(m.kind === 'login' && !m.hasTotp && !m.damaged && !m.voidUntil)) return false
    if (f.stale90d && (m.voidUntil || staleKeyCount(m, now) === 0)) return false
    if (f.damaged && !m.damaged) return false
    if (f.weak && !(m.kind === 'login' && m.weak && !m.damaged && !m.voidUntil)) return false
    if (f.reused && !(m.kind === 'login' && m.reused && !m.damaged && !m.voidUntil)) return false
    if (checkExpiry) {
      if (m.voidUntil || m.damaged) return false
      if (f.expired) {
        const ok =
          m.kind === 'login'
            ? classifyExpiryDate(m.expiresAt, today, limit) === 'expired'
            : m.kind === 'environment'
              ? envExpirySummaryAt(m, today, limit).expired > 0
              : false
        if (!ok) return false
      }
      if (f.expiring) {
        const ok =
          m.kind === 'login'
            ? classifyExpiryDate(m.expiresAt, today, limit) === 'expiring'
            : m.kind === 'environment'
              ? envExpirySummaryAt(m, today, limit).expiring > 0
              : false
        if (!ok) return false
      }
    }
    return true
  })
}

export type SortKey = 'activity' | 'name' | 'edited' | 'lastCopied' | 'created'

export function displayTitle(m: Meta, items: readonly Meta[]): string {
  if (m.kind === 'environment') {
    const p = items.find((x) => x.id === m.projectId)
    return `${p?.name ?? ''} · ${m.name ?? ''}`
  }
  return m.title ?? m.name ?? ''
}

export function sortRows(rows: Row[], items: readonly Meta[], by: SortKey): Row[] {
  // Newest first; an entry with no date (never copied) sorts last. Never subtract two -Infinity
  // values: NaN breaks Array.prototype.sort.
  const t = (iso?: string) => (iso ? Date.parse(iso) || 0 : 0)
  const desc = (a?: string, b?: string) => t(b) - t(a)
  const out = [...rows]
  switch (by) {
    case 'activity':
      return out.sort((a, b) => activityAt(b.meta) - activityAt(a.meta))
    case 'name':
      return out.sort((a, b) =>
        displayTitle(a.meta, items).localeCompare(displayTitle(b.meta, items), 'en', {
          sensitivity: 'base',
        }),
      )
    case 'edited':
      return out.sort((a, b) => desc(a.meta.updatedAt, b.meta.updatedAt))
    case 'lastCopied':
      return out.sort((a, b) => desc(a.meta.lastCopiedAt, b.meta.lastCopiedAt))
    case 'created':
      return out.sort((a, b) => desc(a.meta.createdAt, b.meta.createdAt))
  }
}
