// Display formatting for counts and dates (AC-15): one plural rule and the viewer's locale for dates.

const locale = (): string | undefined =>
  typeof navigator !== 'undefined' && navigator.language ? navigator.language : undefined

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

/** A calendar date in the viewer's locale, e.g. "1 Dec 2026" or "Dec 1, 2026". */
export function fdate(iso?: string, lang = locale()): string {
  if (!iso) return '—'
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return '—'
  return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' }).format(
    t,
  )
}
