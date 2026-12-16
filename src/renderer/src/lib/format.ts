// Display formatting for counts, dates, expiry badges, and search qualifier chips (AC-15, AC-65, AC-69 to AC-72).
import type { Meta } from '../../../shared/ipc/meta'
import { QUALIFIER_DOCS, type Chips, type KindChip } from '../../../shared/search/search'
import { envExpirySummary, expiryStatus, localDateString } from '../../../shared/stats/overview'

const locale = (): string | undefined =>
  typeof navigator !== 'undefined' && navigator.language ? navigator.language : undefined

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const VALID_IS = new Set(['expired', 'expiring', 'weak', 'reused', 'totp'])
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
const MAX_SUGGESTIONS = 8

/** "1 key", "3 keys", "1 entry", "2 entries": every count in copy goes through here. */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** The noun alone, for a count shown as a separate Figure: unit(1, 'key') is "key". */
export function unit(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many
}

/** "just now", "12 minutes ago", "yesterday", "4 days ago", in the viewer's locale. */
export function rel(iso?: string, now = Date.now(), lang = locale()): string {
  if (!iso) return 'never'
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return 'never'
  const m = Math.round((now - t) / 60000)
  if (m < 1) return 'just now'
  const f = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  if (m < 60) return f.format(-m, 'minute')
  if (m < 1440) return f.format(-Math.round(m / 60), 'hour')
  return f.format(-Math.round(m / 1440), 'day')
}

/** Brief one-line description for an item in the rail's Recent list (metadata only). */
export function recentDescription(
  m: Meta,
  projectName = '',
  now = Date.now(),
  lang = locale(),
): string {
  const copied = m.lastCopiedAt ? Date.parse(m.lastCopiedAt) || 0 : 0
  const updated = m.updatedAt ? Date.parse(m.updatedAt) || 0 : 0
  const created = m.createdAt ? Date.parse(m.createdAt) || 0 : 0
  const activity =
    copied > 0 && copied >= updated && copied >= created
      ? `Copied ${rel(m.lastCopiedAt, now, lang)}`
      : updated > 0 && updated > created
        ? `Edited ${rel(m.updatedAt, now, lang)}`
        : created > 0
          ? `Added ${rel(m.createdAt, now, lang)}`
          : updated > 0
            ? `Edited ${rel(m.updatedAt, now, lang)}`
            : ''
  const context =
    m.kind === 'login'
      ? m.username?.trim() || 'Login'
      : m.kind === 'environment'
        ? plural(m.keys?.length ?? 0, 'key')
        : projectName || 'Note'
  return activity ? `${context} · ${activity}` : context
}

/** A calendar date in the viewer's locale, e.g. "1 Dec 2026" or "Dec 1, 2026". */
export function fdate(iso?: string, lang = locale()): string {
  if (!iso) return '—'
  const m = ISO_DATE_RE.exec(iso)
  if (m) {
    const y = Number(m[1])
    const mo = Number(m[2]) - 1
    const d = Number(m[3])
    const dt = new Date(y, mo, d)
    if (dt.getFullYear() !== y || dt.getMonth() !== mo || dt.getDate() !== d) return '—'
    return new Intl.DateTimeFormat(lang, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(dt)
  }
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return '—'
  return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' }).format(
    t,
  )
}

export type ExpiryTone = 'danger' | 'warn' | 'muted'
export interface ExpiryBadge {
  status: 'expired' | 'expiring' | 'scheduled'
  tone: ExpiryTone
  text: string
}

/** Formats a Login or KEY expiry date with semantic tone and copy (AC-65). */
export function expiryLabel(
  date: string | undefined,
  now = Date.now(),
  lang = locale(),
): ExpiryBadge | null {
  if (!date || !ISO_DATE_RE.test(date)) return null
  const formatted = fdate(date, lang)
  if (formatted === '—') return null
  const st = expiryStatus(date, now)
  if (st === 'expired') return { status: 'expired', tone: 'danger', text: `Expired ${formatted}` }
  if (st === 'expiring') return { status: 'expiring', tone: 'warn', text: `Expires ${formatted}` }
  return { status: 'scheduled', tone: 'muted', text: `Expires ${formatted}` }
}

/** Formats the soonest expiry state across an environment's KEYs for list rows (AC-65). */
export function envExpiryLabel(m: Meta, now = Date.now(), lang = locale()): ExpiryBadge | null {
  if (m.kind !== 'environment' || m.damaged || m.voidUntil || !m.expires) return null
  const summary = envExpirySummary(m, now)
  if (summary.expired > 0) {
    return { status: 'expired', tone: 'danger', text: `${plural(summary.expired, 'KEY')} expired` }
  }
  if (summary.soonestExpiring) {
    const formatted = fdate(summary.soonestExpiring, lang)
    if (formatted !== '—') {
      return { status: 'expiring', tone: 'warn', text: `KEY expires ${formatted}` }
    }
  }
  const today = localDateString(now)
  let soonest: string | undefined
  for (const key of m.keys ?? []) {
    const d = Object.hasOwn(m.expires, key) ? m.expires[key] : undefined
    if (!d || !ISO_DATE_RE.test(d) || d <= today || fdate(d, lang) === '—') continue
    if (!soonest || d < soonest) soonest = d
  }
  if (!soonest) return null
  return { status: 'scheduled', tone: 'muted', text: `KEY expires ${fdate(soonest, lang)}` }
}

export type SearchChipPrefix = 'kind' | 'env' | 'project' | 'key' | 'is'
export interface SearchChip {
  raw: string
  prefix: SearchChipPrefix
  value: string
  error?: boolean
}

export function chipKey(c: Pick<SearchChip, 'prefix' | 'value'>): string {
  const v = c.prefix === 'kind' ? (KIND_ALIASES[c.value] ?? c.value) : c.value
  return `${c.prefix}:${v}`
}

/** Parses one non-whitespace token into a search chip, or null when plain text. */
export function parseQualifierToken(token: string): SearchChip | null {
  const m = /^(kind|type|env|project|key|is):(\S+)$/i.exec(token)
  if (!m) return null
  const rawName = m[1]!.toLowerCase()
  const prefix: SearchChipPrefix = rawName === 'type' ? 'kind' : (rawName as SearchChipPrefix)
  const value = m[2]!.toLowerCase()
  if (prefix === 'is' && !VALID_IS.has(value)) {
    return { raw: token, prefix, value, error: true }
  }
  return { raw: token, prefix, value }
}

/**
 * Extracts whitespace-terminated qualifiers into chips when the cursor has moved past them,
 * preserving plain words and unfinished qualifiers for in-place editing (AC-71).
 */
export function extractCompletedChips(
  input: string,
  cursorPos: number,
  existing: readonly SearchChip[],
): { chips: SearchChip[]; text: string; cursor: number } {
  const seen = new Set(existing.map(chipKey))
  const extracted: SearchChip[] = []
  const chunks: { start: number; end: number; raw: string; drop: boolean }[] = []

  const re = /\S+/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(input)) !== null) {
    if (m.index > last) {
      chunks.push({ start: last, end: m.index, raw: input.slice(last, m.index), drop: false })
    }
    const start = m.index
    const end = start + m[0].length
    const chip = end < cursorPos ? parseQualifierToken(m[0]) : null
    if (chip) {
      const k = chipKey(chip)
      if (!seen.has(k)) {
        seen.add(k)
        extracted.push(chip)
      }
      chunks.push({ start, end, raw: m[0], drop: true })
    } else {
      chunks.push({ start, end, raw: m[0], drop: false })
    }
    last = end
  }
  if (last < input.length) {
    chunks.push({ start: last, end: input.length, raw: input.slice(last), drop: false })
  }

  if (extracted.length === 0) {
    return { chips: [], text: input, cursor: cursorPos }
  }

  let text = ''
  let cursor = 0
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i]!
    if (ch.drop) continue
    // Drop or collapse whitespace that only separated an extracted qualifier.
    if (/^\s+$/.test(ch.raw) && i > 0 && chunks[i - 1]!.drop) {
      const hasMoreKept = chunks.slice(i + 1).some((x) => !x.drop && !/^\s+$/.test(x.raw))
      const emit = text.length > 0 && !text.endsWith(' ') && hasMoreKept ? ' ' : ''
      if (cursorPos >= ch.end) cursor += emit.length
      text += emit
      continue
    }
    if (cursorPos >= ch.end) cursor += ch.raw.length
    else if (cursorPos > ch.start) cursor += cursorPos - ch.start
    text += ch.raw
  }
  return { chips: extracted, text, cursor }
}

/** Turns the last search chip back into editable text at the start of the field (AC-71). */
export function popLastSearchChip(
  chips: readonly SearchChip[],
  text: string,
): { chips: SearchChip[]; text: string; cursor: number } | null {
  if (!chips.length) return null
  const last = chips[chips.length - 1]!
  const nextText = text
    ? text.startsWith(' ')
      ? `${last.raw}${text}`
      : `${last.raw} ${text}`
    : last.raw
  return { chips: chips.slice(0, -1), text: nextText, cursor: last.raw.length }
}

/** Derives ListPane toggle state (`kind` / `env`) from active search chips. */
export function chipsToStoreChips(searchChips: readonly SearchChip[]): Chips {
  const kind: KindChip[] = []
  const env: string[] = []
  for (const c of searchChips) {
    if (c.prefix === 'kind') {
      const canonical = KIND_ALIASES[c.value]
      if (canonical && !kind.includes(canonical)) kind.push(canonical)
    } else if (c.prefix === 'env') {
      if (!env.some((e) => e.toLowerCase() === c.value)) env.push(c.value)
    }
  }
  return { ...(kind.length ? { kind } : {}), ...(env.length ? { env } : {}) }
}

/** Syncs ListPane toggle chips 1:1 back into search field chips while preserving other qualifiers. */
export function syncChipsToSearchChips(
  nextChips: Chips,
  current: readonly SearchChip[],
): SearchChip[] {
  const nextKinds = nextChips.kind ?? []
  const nextEnvs = nextChips.env ?? []
  const out: SearchChip[] = []
  const haveKind = new Set<KindChip>()
  const haveEnv = new Set<string>()

  for (const c of current) {
    if (c.prefix === 'kind') {
      const canonical = KIND_ALIASES[c.value]
      if (canonical && nextKinds.includes(canonical) && !haveKind.has(canonical)) {
        haveKind.add(canonical)
        out.push(c)
      }
    } else if (c.prefix === 'env') {
      const lower = c.value.toLowerCase()
      if (nextEnvs.some((e) => e.toLowerCase() === lower) && !haveEnv.has(lower)) {
        haveEnv.add(lower)
        out.push(c)
      }
    } else {
      out.push(c)
    }
  }
  for (const k of nextKinds) {
    if (!haveKind.has(k)) {
      haveKind.add(k)
      out.push({ raw: `kind:${k}`, prefix: 'kind', value: k })
    }
  }
  for (const e of nextEnvs) {
    const lower = e.toLowerCase()
    if (!haveEnv.has(lower)) {
      haveEnv.add(lower)
      out.push({ raw: `env:${e}`, prefix: 'env', value: lower })
    }
  }
  return out
}

/** Combines active search chips and editable input text into the shared query string. */
export function buildSearchQuery(chips: readonly SearchChip[], text: string): string {
  const parts = chips.map((c) => c.raw)
  const trimmed = text.trim()
  if (trimmed) parts.push(trimmed)
  return parts.join(' ')
}

export interface SearchSuggestion {
  token: string
  label: string
  description: string
  complete: boolean
}

const KIND_VALUES: readonly KindChip[] = ['login', 'env', 'note', 'key']
const docFor = (prefix: string) => QUALIFIER_DOCS.find((d) => d.token === prefix)

function distinctNames(items: readonly Meta[], kind: 'environment' | 'project'): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const m of items) {
    if (m.kind !== kind || m.damaged || m.voidUntil || !m.name) continue
    const token = m.name.trim().split(/\s+/)[0]
    if (!token) continue
    const lower = token.toLowerCase()
    if (!seen.has(lower)) {
      seen.add(lower)
      out.push(token)
    }
  }
  return out.sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
}

function distinctKeyNames(items: readonly Meta[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const m of items) {
    if (m.kind !== 'environment' || m.damaged || m.voidUntil) continue
    for (const k of m.keys ?? []) {
      const lower = k.toLowerCase()
      if (!seen.has(lower)) {
        seen.add(lower)
        out.push(k)
      }
    }
  }
  return out.sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
}

function tokenSpan(text: string, cursorPos: number): { start: number; end: number; tok: string } {
  let start = Math.max(0, Math.min(cursorPos, text.length))
  while (start > 0 && !/\s/.test(text[start - 1]!)) start--
  let end = start
  while (end < text.length && !/\s/.test(text[end]!)) end++
  return { start, end, tok: text.slice(start, end) }
}

/** Returns up to 8 qualifier suggestions for the active token under the caret (AC-72). */
export function qualifierSuggestions(
  text: string,
  cursorPos: number,
  items: readonly Meta[],
): SearchSuggestion[] {
  const { tok } = tokenSpan(text, cursorPos)
  if (!tok || (tok.length < 2 && !tok.includes(':'))) return []

  const lower = tok.toLowerCase()
  const out: SearchSuggestion[] = []
  const push = (s: SearchSuggestion) => {
    if (
      out.length < MAX_SUGGESTIONS &&
      !out.some((x) => x.token.toLowerCase() === s.token.toLowerCase())
    ) {
      out.push(s)
    }
  }
  const pushRanked = (candidates: string[], val: string, make: (c: string) => SearchSuggestion) => {
    for (const c of candidates) if (c.toLowerCase().startsWith(val)) push(make(c))
    for (const c of candidates) if (c.toLowerCase().includes(val)) push(make(c))
  }

  if (!lower.includes(':')) {
    if ('is:'.startsWith(lower)) {
      for (const d of QUALIFIER_DOCS) {
        if (d.token.startsWith('is:')) {
          push({ token: d.token, label: d.syntax, description: d.description, complete: true })
        }
      }
    }
    for (const p of ['kind:', 'type:'] as const) {
      if (p.startsWith(lower)) {
        const doc = docFor(p)
        push({
          token: p,
          label: doc?.syntax ?? p,
          description: doc?.description ?? '',
          complete: false,
        })
        for (const k of KIND_VALUES) {
          push({
            token: `${p}${k}`,
            label: `${p}${k}`,
            description: doc?.description ?? '',
            complete: true,
          })
        }
      }
    }
    if ('env:'.startsWith(lower)) {
      const doc = docFor('env:')
      push({
        token: 'env:',
        label: doc?.syntax ?? 'env:',
        description: doc?.description ?? '',
        complete: false,
      })
      for (const name of distinctNames(items, 'environment')) {
        push({
          token: `env:${name}`,
          label: `env:${name}`,
          description: 'Environment',
          complete: true,
        })
      }
    }
    if ('project:'.startsWith(lower)) {
      const doc = docFor('project:')
      push({
        token: 'project:',
        label: doc?.syntax ?? 'project:',
        description: doc?.description ?? '',
        complete: false,
      })
      for (const name of distinctNames(items, 'project')) {
        push({
          token: `project:${name}`,
          label: `project:${name}`,
          description: 'Project',
          complete: true,
        })
      }
    }
    if ('key:'.startsWith(lower)) {
      const doc = docFor('key:')
      push({
        token: 'key:',
        label: doc?.syntax ?? 'key:',
        description: doc?.description ?? '',
        complete: false,
      })
    }
    return out
  }

  const colon = lower.indexOf(':')
  const prefix = lower.slice(0, colon)
  const val = lower.slice(colon + 1)

  if (prefix === 'is') {
    const docs = QUALIFIER_DOCS.filter((d) => d.token.startsWith('is:'))
    pushRanked(
      docs.map((d) => d.token.slice(3)),
      val,
      (v) => {
        const d = docFor(`is:${v}`)!
        return { token: d.token, label: d.syntax, description: d.description, complete: true }
      },
    )
  } else if (prefix === 'kind' || prefix === 'type') {
    const desc = docFor(`${prefix}:`)?.description ?? 'Filter by entry kind'
    for (const k of KIND_VALUES) {
      if (k.startsWith(val)) {
        push({
          token: `${prefix}:${k}`,
          label: `${prefix}:${k}`,
          description: desc,
          complete: true,
        })
      }
    }
  } else if (prefix === 'env') {
    pushRanked(distinctNames(items, 'environment'), val, (name) => ({
      token: `env:${name}`,
      label: `env:${name}`,
      description: 'Environment',
      complete: true,
    }))
  } else if (prefix === 'project') {
    pushRanked(distinctNames(items, 'project'), val, (name) => ({
      token: `project:${name}`,
      label: `project:${name}`,
      description: 'Project',
      complete: true,
    }))
  } else if (prefix === 'key' && !val.includes('*')) {
    pushRanked(distinctKeyNames(items), val, (k) => ({
      token: `key:${k}`,
      label: `key:${k}`,
      description: 'Key name',
      complete: true,
    }))
  }

  return out
}

/** Applies a chosen autocomplete suggestion as a chip (if complete) or prefix text (AC-71, AC-72). */
export function applySearchSuggestion(
  chips: readonly SearchChip[],
  text: string,
  cursorPos: number,
  suggestion: SearchSuggestion,
): { chips: SearchChip[]; text: string; cursor: number } {
  const { start, end } = tokenSpan(text, cursorPos)
  if (!suggestion.complete) {
    const nextText = `${text.slice(0, start)}${suggestion.token}${text.slice(end)}`
    return { chips: [...chips], text: nextText, cursor: start + suggestion.token.length }
  }
  const parsed = parseQualifierToken(suggestion.token)
  const nextChips =
    parsed && !chips.some((c) => chipKey(c) === chipKey(parsed)) ? [...chips, parsed] : [...chips]
  const before = text.slice(0, start)
  const after = text.slice(end)
  const trimmedAfter =
    before.length === 0 || before.endsWith(' ') ? after.replace(/^\s+/, '') : after
  return { chips: nextChips, text: `${before}${trimmedAfter}`, cursor: before.length }
}
