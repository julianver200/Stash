// Vault search, list views, filters, and sort (PRD AC-4, AC-5, AC-47, AC-49 to AC-51).
// Pure and metadata-only: it never sees a value, password, URL, TOTP secret, or note body.
import type { Meta } from '../ipc/meta'
import { staleKeyCount } from '../stats/overview'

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
export interface Query {
  words: string[]
  kind: string[]
  env: string[]
  project: string[]
}

export const MAX_RESULTS = 20
const QUALIFIERS = new Set(['kind', 'env', 'project'])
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
  const q: Query = { words: [], kind: [], env: [], project: [] }
  for (const token of raw.trim().split(/\s+/).filter(Boolean)) {
    const m = /^([a-z]+):(.+)$/i.exec(token)
    const name = m?.[1]?.toLowerCase()
    if (m && name && QUALIFIERS.has(name)) {
      ;(q[name as 'kind' | 'env' | 'project'] as string[]).push(m[2]!.toLowerCase())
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

function passesQualifiers(e: Entry, isKey: boolean, q: Query, chips: Chips): boolean {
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
  return true
}

export function search(items: readonly Meta[], raw: string, chips: Chips = {}): Row[] {
  const q = parseQuery(raw)
  const keysFirst = keyish(raw)
  // Keep only the best MAX_RESULTS while scanning: a broad query can match tens of thousands of
  // KEY rows, and building and sorting all of them breaks the 16 ms budget (AC-4).
  type Hit = { e: Entry; key?: string; s: number; isKey: boolean; r: number }
  const top: Hit[] = []
  const better = (a: Hit, b: Hit) =>
    (keysFirst ? Number(b.isKey) - Number(a.isKey) : 0) || a.s - b.s || b.r - a.r
  const offer = (h: Hit) => {
    if (top.length === MAX_RESULTS && better(h, top[top.length - 1]!) >= 0) return
    let i = top.length
    while (i > 0 && better(h, top[i - 1]!) < 0) i--
    top.splice(i, 0, h)
    if (top.length > MAX_RESULTS) top.pop()
  }
  for (const e of index(items)) {
    // The entry itself.
    if (passesQualifiers(e, false, q, chips)) {
      let total = 0
      let ok = true
      for (const w of q.words) {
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
      if (ok) offer({ e, s: total, isKey: false, r: recency(e.meta) })
    }
    // Its KEY rows: each needs at least one word on the KEY name itself.
    if (e.keys.length && q.words.length && passesQualifiers(e, true, q, chips)) {
      // Each word's best score on the project or environment, shared by every KEY of the entry.
      const rec = recency(e.meta)
      const ctx = q.words.map((w) => Math.min(score(e.project, w, 1), score(e.env, w, 1)))
      for (const k of e.keys) {
        let onKey = false
        for (const w of q.words) {
          if (k.lower.includes(w)) {
            onKey = true
            break
          }
        }
        if (!onKey) continue
        let total = 0
        let ok = true
        for (let i = 0; i < q.words.length; i++) {
          const s = Math.min(score(k.lower, q.words[i]!, 0), ctx[i]!)
          if (s === Infinity) {
            ok = false
            break
          }
          total += s
        }
        if (ok) offer({ e, key: k.name, s: total, isKey: true, r: rec })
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
  /** Opened from the Overview's health rows (AC-52); shown as removable chips, not in the Filter menu. */
  noTotp?: boolean
  stale90d?: boolean
  damaged?: boolean
}

const DAY = 86_400_000

/** AC-50: a kind a filter does not apply to is excluded while that filter is on. */
export function applyFilters(
  rows: Row[],
  _items: readonly Meta[],
  f: Filters,
  now = Date.now(),
): Row[] {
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
