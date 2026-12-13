// Overview page statistics (PRD AC-52). Pure and metadata-only: it never sees a secret.
import type { Meta } from '../ipc/meta'

export interface OverviewStats {
  totals: {
    /** Logins, environments, and notes (not projects). */
    entries: number
    logins: number
    environments: number
    notes: number
    projects: number
    keys: number
    /** Keys in environments whose name starts with "prod". */
    prodKeys: number
    /** Entries copied in the last 7 days. */
    copied7d: number
  }
  health: {
    loginsWith2fa: number
    logins: number
    staleKeys: number
    /** Environments holding at least one stale key: the rows the stale filter shows. */
    staleEnvs: number
    damaged: number
    weakPasswords: number
    reusedPasswords: number
    expired: number
    expiring: number
  }
  /** The 8 projects holding the most keys, split prod / other; projects with no keys are left out. */
  perProject: { id: string; name: string; prodKeys: number; otherKeys: number }[]
  /** Entries added per week, 12 Monday-start UTC weeks, oldest first. */
  activity: { weekStart: string; added: number }[]
}

export const EXPIRING_DAYS = 14
const DAY = 86_400_000
const WEEK = 7 * DAY
const WEEKS = 12
const STALE_AFTER = 90 * DAY
const TOP_PROJECTS = 8
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

const pad2 = (n: number) => String(n).padStart(2, '0')
const formatLocalYmd = (d: Date) =>
  `${String(d.getFullYear()).padStart(4, '0')}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

/** Local calendar date YYYY-MM-DD (AC-66: expired from start of local day). */
export function localDateString(now = Date.now()): string {
  return formatLocalYmd(new Date(now))
}

/** Local calendar date + `EXPIRING_DAYS` window boundaries for fast batch classification. */
export function expiryWindow(now = Date.now()): { today: string; limit: string } {
  const d = new Date(now)
  return {
    today: formatLocalYmd(d),
    limit: formatLocalYmd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + EXPIRING_DAYS)),
  }
}

/** Classifies a YYYY-MM-DD expiry date against precomputed local window bounds. */
export function classifyExpiryDate(
  date: string | undefined,
  today: string,
  limit: string,
): 'expired' | 'expiring' | null {
  if (!date || !ISO_DATE_RE.test(date)) return null
  if (date <= today) return 'expired'
  return date <= limit ? 'expiring' : null
}

/** Classifies an expiry date as expired, expiring within 14 local days, or null. */
export function expiryStatus(
  date: string | undefined,
  now = Date.now(),
): 'expired' | 'expiring' | null {
  if (!date || !ISO_DATE_RE.test(date)) return null
  const { today, limit } = expiryWindow(now)
  return classifyExpiryDate(date, today, limit)
}

export interface EnvExpirySummary {
  expired: number
  expiring: number
  soonestExpiring?: string
  soonestExpired?: string
}

/** Counts expired and expiring KEYs of an environment against precomputed window bounds. */
export function envExpirySummaryAt(m: Meta, today: string, limit: string): EnvExpirySummary {
  if (m.kind !== 'environment' || !m.expires) return { expired: 0, expiring: 0 }
  let expired = 0
  let expiring = 0
  let soonestExpired: string | undefined
  let soonestExpiring: string | undefined
  for (const key of m.keys ?? []) {
    const d = Object.hasOwn(m.expires, key) ? m.expires[key] : undefined
    const status = classifyExpiryDate(d, today, limit)
    if (status === 'expired') {
      expired++
      if (!soonestExpired || d! < soonestExpired) soonestExpired = d
    } else if (status === 'expiring') {
      expiring++
      if (!soonestExpiring || d! < soonestExpiring) soonestExpiring = d
    }
  }
  return {
    expired,
    expiring,
    ...(soonestExpiring ? { soonestExpiring } : {}),
    ...(soonestExpired ? { soonestExpired } : {}),
  }
}

/** Counts expired and expiring KEYs of an environment and finds the soonest dates (AC-65, AC-66). */
export function envExpirySummary(m: Meta, now = Date.now()): EnvExpirySummary {
  if (m.kind !== 'environment' || !m.expires) return { expired: 0, expiring: 0 }
  const { today, limit } = expiryWindow(now)
  return envExpirySummaryAt(m, today, limit)
}

export const isProdEnv = (m: Meta) => m.kind === 'environment' && /^prod/i.test(m.name ?? '')

/**
 * Keys of an environment not rotated in 90 days or more: the KEY's rotation date, or the
 * environment's creation date when it was never rotated. Shared with the "not rotated" list filter.
 */
export function staleKeyCount(m: Meta, now: number): number {
  if (m.kind !== 'environment') return 0
  const created = m.createdAt ? Date.parse(m.createdAt) : NaN
  let n = 0
  for (const key of m.keys ?? []) {
    const rotated = m.rotated?.[key] ? Date.parse(m.rotated[key]) : NaN
    const since = Number.isNaN(rotated) ? created : rotated
    if (!Number.isNaN(since) && now - since >= STALE_AFTER) n++
  }
  return n
}

export function overviewStats(items: readonly Meta[], now: number): OverviewStats {
  const totals = {
    entries: 0,
    logins: 0,
    environments: 0,
    notes: 0,
    projects: 0,
    keys: 0,
    prodKeys: 0,
    copied7d: 0,
  }
  const health = {
    loginsWith2fa: 0,
    logins: 0,
    staleKeys: 0,
    staleEnvs: 0,
    damaged: 0,
    weakPasswords: 0,
    reusedPasswords: 0,
    expired: 0,
    expiring: 0,
  }
  const { today: localToday, limit: localLimit } = expiryWindow(now)

  // Monday 00:00 UTC of the week containing `now`; getUTCDay is 0 for Sunday.
  const today = Math.floor(now / DAY) * DAY
  const thisWeek = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY
  const first = thisWeek - (WEEKS - 1) * WEEK
  const activity = Array.from({ length: WEEKS }, (_, i) => ({
    weekStart: new Date(first + i * WEEK).toISOString().slice(0, 10),
    added: 0,
  }))

  const projects: Meta[] = []
  const perId = new Map<string, { prodKeys: number; otherKeys: number }>()

  for (const m of items) {
    if (m.voidUntil) continue
    if (m.kind === 'project') {
      // A damaged project has no row anywhere, so it is not an entry the user can open.
      if (!m.damaged) {
        totals.projects++
        projects.push(m)
      }
      continue
    }
    if (m.damaged) {
      health.damaged++
      continue
    }
    totals.entries++
    const t = m.createdAt ? Date.parse(m.createdAt) : NaN
    if (t >= first) {
      const w = activity[Math.floor((t - first) / WEEK)]
      if (w) w.added++
    }
    if (m.lastCopiedAt && now - Date.parse(m.lastCopiedAt) <= 7 * DAY) totals.copied7d++

    if (m.kind === 'login') {
      totals.logins++
      health.logins++
      if (m.hasTotp) health.loginsWith2fa++
      if (m.weak) health.weakPasswords++
      if (m.reused) health.reusedPasswords++
      const exp = classifyExpiryDate(m.expiresAt, localToday, localLimit)
      if (exp === 'expired') health.expired++
      else if (exp === 'expiring') health.expiring++
    } else if (m.kind === 'note') {
      totals.notes++
    } else {
      totals.environments++
      const keys = m.keys?.length ?? 0
      const prod = isProdEnv(m)
      totals.keys += keys
      if (prod) totals.prodKeys += keys
      const stale = staleKeyCount(m, now)
      health.staleKeys += stale
      if (stale) health.staleEnvs++
      const exp = envExpirySummaryAt(m, localToday, localLimit)
      health.expired += exp.expired
      health.expiring += exp.expiring
      if (m.projectId && keys) {
        const p = perId.get(m.projectId) ?? { prodKeys: 0, otherKeys: 0 }
        if (prod) p.prodKeys += keys
        else p.otherKeys += keys
        perId.set(m.projectId, p)
      }
    }
  }

  const perProject = projects
    .flatMap((m) => {
      const p = perId.get(m.id)
      return p ? [{ id: m.id, name: m.name ?? '', ...p }] : []
    })
    .sort(
      (a, b) =>
        b.prodKeys + b.otherKeys - (a.prodKeys + a.otherKeys) ||
        a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
    )
    .slice(0, TOP_PROJECTS)

  return { totals, health, perProject, activity }
}
