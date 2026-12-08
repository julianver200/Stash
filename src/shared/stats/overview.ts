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
  }
  /** The 8 projects holding the most keys, split prod / other; projects with no keys are left out. */
  perProject: { id: string; name: string; prodKeys: number; otherKeys: number }[]
  /** Entries added per week, 12 Monday-start UTC weeks, oldest first. */
  activity: { weekStart: string; added: number }[]
}

const DAY = 86_400_000
const WEEK = 7 * DAY
const WEEKS = 12
const STALE_AFTER = 90 * DAY
const TOP_PROJECTS = 8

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
  const health = { loginsWith2fa: 0, logins: 0, staleKeys: 0, staleEnvs: 0, damaged: 0 }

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
