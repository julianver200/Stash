// The Overview (PRD AC-52, AC-53; DESIGN.md components.overview): vault health first, then the few facts
// the rail cannot show, then two charts drawn with shadcn Chart (Recharts). Metadata only, derived by the
// pure overviewStats(). Charts are pictures for sighted users (hidden from assistive tech, no keyboard
// layer); each carries an sr-only table with the same numbers, and every series is named in text.
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ChevronRight, Copy, KeyRound, ShieldCheck } from 'lucide-react'
import { overviewStats, type OverviewStats } from '../../../shared/stats/overview'
import type { Filters, View } from '../../../shared/search/search'
import { announce } from '../lib/api'
import { cn } from '@/lib/utils'
import { useVaultStore } from '../stores/useVaultStore'
import { Figure } from './Figure'
import { ClipPill, VaultEmpty } from './ListPane'
import { plural, unit } from '../lib/format'
import { StateIcon, type StateTone } from './StateIcon'
import { Badge } from '@/components/ui/badge'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

// Recharts (~200 KB gzip) loads only when the Overview shows charts, never with the lock screen.
const OverviewCharts = lazy(() => import('./OverviewCharts'))

/** If the chart chunk fails to load or Recharts throws, the rest of the Overview stays usable. */
class ChartsBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <p className="ovw-none">Charts could not be shown. The numbers above are complete.</p>
    ) : (
      this.props.children
    )
  }
}

/** The same phrase as plural(), with the number as an inline ledger figure. */
const counted = (n: number, one: string, many = `${one}s`) => (
  <>
    <Figure value={n} /> {unit(n, one, many)}
  </>
)
/** Counts up tabular numbers smoothly on mount/update unless reduced motion is active. */
function useCountUp(target: number, duration = 340): number {
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const [shown, setShown] = useState(() => (reduced || target === 0 ? target : 0))
  const fromRef = useRef(shown)

  useEffect(() => {
    if (reduced) {
      fromRef.current = target
      setShown(target)
      return
    }
    const startVal = fromRef.current
    if (startVal === target) return
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration)
      const eased = 1 - (1 - p) ** 3
      const next = Math.round(startVal + (target - startVal) * eased)
      fromRef.current = next
      setShown(next)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, duration, reduced])

  return shown
}

function drillTo(view: View, filters: Filters | undefined, message: string) {
  const st = useVaultStore.getState()
  st.setView(view)
  if (filters) st.setFilters(filters)
  announce(message)
  // The trigger unmounts with the Overview: land focus in the filtered list, as Esc from a detail does.
  window.setTimeout(() => document.getElementById('results')?.focus(), 0)
}

export function OverviewPane() {
  const items = useVaultStore((s) => s.items)
  const loaded = useVaultStore((s) => s.loaded)
  const passwordCheckPending = useVaultStore((s) => s.passwordCheckPending)
  // The store ticks every second; the stats recompute once a minute, on the same clock the list
  // filters use, so a health count and the filtered list it opens agree.
  const minute = useVaultStore((s) => Math.floor((s.now || Date.now() / 1000) / 60))
  const stats = useMemo(() => overviewStats(items, minute * 60_000), [items, minute])
  // Same test as the list views (ListPane): an entry in its undo window still counts.
  const vaultEmpty = !items.some((m) => m.kind !== 'project')
  // The card sheen follows the pointer through CSS variables, written at most once a frame.
  const sheen = useRef<{ card?: HTMLElement | null; x: number; y: number; frame: number }>({
    x: 0,
    y: 0,
    frame: 0,
  })
  useEffect(() => {
    const s = sheen.current
    return () => cancelAnimationFrame(s.frame)
  }, [])

  return (
    <main className="pane pane-vt" aria-label="Overview" aria-busy={!loaded}>
      <div className="phead vhead">
        <div className="dh vh">
          <h1 id="overview-title" tabIndex={-1}>
            Overview
          </h1>
        </div>
        <p className="vsub">Your vault at a glance.</p>
      </div>
      <div className="plist ovw-scroll">
        {!loaded ? null : vaultEmpty ? (
          <VaultEmpty />
        ) : (
          <div
            className="ovw"
            onPointerMove={(e) => {
              if (e.pointerType !== 'mouse') return
              sheen.current.card = (e.target as HTMLElement | null)?.closest<HTMLElement>(
                "[data-slot='card']",
              )
              sheen.current.x = e.clientX
              sheen.current.y = e.clientY
              // One layout read and one style write per frame, however fast the pointer events arrive.
              sheen.current.frame ||= requestAnimationFrame(() => {
                const { card, x, y } = sheen.current
                sheen.current.frame = 0
                if (!card?.isConnected) return
                const r = card.getBoundingClientRect()
                card.style.setProperty('--mx', `${Math.round(x - r.left)}px`)
                card.style.setProperty('--my', `${Math.round(y - r.top)}px`)
              })
            }}
          >
            <Health stats={stats} passwordCheckPending={passwordCheckPending} />
            <Facts totals={stats.totals} />
            <ChartsBoundary>
              <Suspense fallback={null}>
                <OverviewCharts stats={stats} />
              </Suspense>
            </ChartsBoundary>
          </div>
        )}
      </div>
      <ClipPill />
    </main>
  )
}

interface HealthRow {
  id: string
  label: ReactNode
  value: ReactNode
  /** The same sentence for assistive tech, without markup. */
  spoken: string
  tone: StateTone
  open?: { view: View; filters: Filters }
}

function Health({
  stats,
  passwordCheckPending,
}: {
  stats: OverviewStats
  passwordCheckPending: boolean
}) {
  const { health, totals } = stats
  const rows: HealthRow[] = []
  if (health.logins > 0) {
    const without = health.logins - health.loginsWith2fa
    rows.push(
      without > 0
        ? {
            id: 'totp',
            label: 'Logins without 2FA',
            value: (
              <>
                <Figure value={without} /> of {counted(health.logins, 'login')}
              </>
            ),
            spoken: `Logins without 2FA: ${without} of ${plural(health.logins, 'login')}`,
            tone: 'warn',
            open: { view: 'login', filters: { noTotp: true } },
          }
        : {
            id: 'totp',
            label: 'Every login has 2FA',
            value: counted(health.logins, 'login'),
            spoken: `Every login has 2FA: ${plural(health.logins, 'login')}`,
            tone: 'ok',
          },
    )
    if (passwordCheckPending) {
      rows.push(
        {
          id: 'weak',
          label: 'Weak passwords',
          value: 'Checking passwords…',
          spoken: 'Weak passwords: Checking passwords…',
          tone: 'info',
        },
        {
          id: 'reused',
          label: 'Reused passwords',
          value: 'Checking passwords…',
          spoken: 'Reused passwords: Checking passwords…',
          tone: 'info',
        },
      )
    } else {
      rows.push(
        health.weakPasswords > 0
          ? {
              id: 'weak',
              label: counted(health.weakPasswords, 'weak password'),
              value: '',
              spoken: plural(health.weakPasswords, 'weak password'),
              tone: 'warn',
              open: { view: 'login', filters: { weak: true } },
            }
          : {
              id: 'weak',
              label: 'No weak passwords',
              value: counted(health.logins, 'login'),
              spoken: `No weak passwords: ${plural(health.logins, 'login')}`,
              tone: 'ok',
            },
        health.reusedPasswords > 0
          ? {
              id: 'reused',
              label: counted(health.reusedPasswords, 'reused password'),
              value: '',
              spoken: plural(health.reusedPasswords, 'reused password'),
              tone: 'warn',
              open: { view: 'login', filters: { reused: true } },
            }
          : {
              id: 'reused',
              label: 'No reused passwords',
              value: counted(health.logins, 'login'),
              spoken: `No reused passwords: ${plural(health.logins, 'login')}`,
              tone: 'ok',
            },
      )
    }
  }
  if (totals.environments > 0) {
    rows.push(
      health.staleKeys > 0
        ? {
            id: 'stale',
            label: 'Keys not rotated in 90 days',
            value: (
              <>
                {counted(health.staleKeys, 'key')} in {counted(health.staleEnvs, 'environment')}
              </>
            ),
            spoken: `Keys not rotated in 90 days: ${plural(health.staleKeys, 'key')} in ${plural(health.staleEnvs, 'environment')}`,
            tone: 'warn',
            open: { view: 'all', filters: { stale90d: true } },
          }
        : {
            id: 'stale',
            label: 'Every key rotated in the last 90 days',
            value: counted(totals.keys, 'key'),
            spoken: `Every key rotated in the last 90 days: ${plural(totals.keys, 'key')}`,
            tone: 'ok',
          },
    )
  }
  if (health.logins > 0 || totals.environments > 0) {
    rows.push(
      health.expired > 0
        ? {
            id: 'expired',
            label: (
              <>
                <Figure value={health.expired} /> expired
              </>
            ),
            value: '',
            spoken: `${health.expired} expired`,
            tone: 'danger',
            open: { view: 'all', filters: { expired: true } },
          }
        : {
            id: 'expired',
            label: 'Nothing expired',
            value: '',
            spoken: 'Nothing expired',
            tone: 'ok',
          },
      health.expiring > 0
        ? {
            id: 'expiring',
            label: (
              <>
                <Figure value={health.expiring} /> expiring within 14 days
              </>
            ),
            value: '',
            spoken: `${health.expiring} expiring within 14 days`,
            tone: 'warn',
            open: { view: 'all', filters: { expiring: true } },
          }
        : {
            id: 'expiring',
            label: 'Nothing expiring within 14 days',
            value: '',
            spoken: 'Nothing expiring within 14 days',
            tone: 'ok',
          },
    )
  }
  if (health.damaged > 0) {
    rows.push({
      id: 'damaged',
      label: 'Damaged entries',
      value: counted(health.damaged, 'entry', 'entries'),
      spoken: `Damaged entries: ${plural(health.damaged, 'entry', 'entries')}`,
      tone: 'danger',
      open: { view: 'all', filters: { damaged: true } },
    })
  }
  if (rows.length === 0) {
    rows.push({
      id: 'clean',
      label: 'Nothing needs attention',
      value: '',
      spoken: 'Nothing needs attention',
      tone: 'ok',
    })
  }

  return (
    <section aria-labelledby="ovw-health">
      <Card className="gap-0 overflow-hidden py-0">
        <CardHeader className="px-6 pt-5 pb-4">
          <CardTitle>
            <h2 id="ovw-health">Vault health</h2>
          </CardTitle>
          <CardDescription>A line with a count opens the entries it counts.</CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          <ul className="ovw-health">
            {rows.map((r) => (
              <li key={r.id}>{r.open ? <HealthLink row={r} /> : <HealthLine row={r} />}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </section>
  )
}

function HealthLine({ row }: { row: HealthRow }) {
  return (
    <div className="ovw-row">
      <StateIcon tone={row.tone} />
      <span className="flex-1">{row.label}</span>
      <span className="text-muted-foreground">{row.value}</span>
    </div>
  )
}

function HealthLink({ row }: { row: HealthRow }) {
  const open = row.open!
  return (
    <button
      type="button"
      className="ovw-row"
      aria-label={row.spoken}
      onClick={() => drillTo(open.view, open.filters, `${row.spoken}.`)}
    >
      <StateIcon tone={row.tone} />
      <span className="flex-1">{row.label}</span>
      <span>{row.value}</span>
      <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
    </button>
  )
}

function CountFigure({ value }: { value: number }) {
  return <>{useCountUp(value)}</>
}

/** Facts the rail's counts cannot show. A vault without environments shows only the copy count. */
function Facts({ totals }: { totals: OverviewStats['totals'] }) {
  const prodPct = totals.keys > 0 ? Math.round((totals.prodKeys / totals.keys) * 100) : 0
  const copied = {
    label: 'Copied this week',
    value: totals.copied7d,
    right: (
      <span className="ovw-kpi-icon" aria-hidden="true">
        <Copy />
      </span>
    ),
    footLeft: 'Last 7 days',
    footRight: (
      <>
        of <Figure value={totals.entries} /> {unit(totals.entries, 'entry', 'entries')}
      </>
    ),
    open:
      totals.copied7d > 0
        ? {
            view: 'all' as const,
            filters: { copied7d: true },
            spoken: `${plural(totals.copied7d, 'entry', 'entries')} copied this week.`,
          }
        : undefined,
  }
  const facts: Array<{
    label: string
    value: number
    tone?: 'prod' | 'ink'
    right: ReactNode
    footLeft: ReactNode
    footRight?: ReactNode
    open?: { view: View; filters?: Filters; spoken: string }
  }> =
    totals.environments > 0
      ? [
          {
            label: 'Keys',
            value: totals.keys,
            right: (
              <span className="ovw-kpi-icon" aria-hidden="true">
                <KeyRound />
              </span>
            ),
            footLeft: (
              <>
                <Figure value={totals.environments} /> {unit(totals.environments, 'environment')}
              </>
            ),
            footRight: (
              <>
                <Figure value={totals.projects} /> {unit(totals.projects, 'project')}
              </>
            ),
          },
          {
            label: 'Prod keys',
            value: totals.prodKeys,
            tone: totals.prodKeys > 0 ? 'prod' : 'ink',
            right:
              totals.prodKeys > 0 ? (
                <Badge variant="env-prod">prod</Badge>
              ) : (
                <span className="ovw-kpi-icon" aria-hidden="true">
                  <ShieldCheck />
                </span>
              ),
            footLeft:
              totals.keys > 0 ? (
                <>
                  <Figure value={prodPct} />% of keys
                </>
              ) : (
                'No keys saved'
              ),
            footRight:
              totals.keys > 0 ? (
                <span className="ovw-kpi-meter" aria-hidden="true">
                  <span style={{ transform: `scaleX(${prodPct / 100})` }} />
                </span>
              ) : undefined,
            open:
              totals.prodKeys > 0
                ? {
                    view: 'all',
                    filters: { env: ['prod'] },
                    spoken: `${plural(totals.prodKeys, 'prod key')}.`,
                  }
                : undefined,
          },
          copied,
        ]
      : [copied]

  return (
    <section aria-label="Counts" className="ovw-counts">
      <div className="ovw-kpi-grid">
        {facts.map((f) => (
          <Card
            key={f.label}
            className={cn('relative gap-0 overflow-hidden py-0', f.open && 'ovw-kpi-link')}
          >
            <CardContent className="flex items-start justify-between gap-3 px-5 pt-4 pb-3.5">
              <dl className="fig-cell m-0 gap-1.5">
                <dt className="fig-cap">{f.label}</dt>
                <dd className={cn('fig fig-headline', f.tone === 'prod' && 'fig-prod')}>
                  <CountFigure value={f.value} />
                </dd>
              </dl>
              {f.open ? (
                <button
                  type="button"
                  className="ovw-kpi-trigger"
                  aria-label={`${f.label}: ${f.value}. Open entries`}
                  onClick={() => drillTo(f.open!.view, f.open!.filters, f.open!.spoken)}
                />
              ) : null}
              {f.right}
            </CardContent>
            <CardFooter className="justify-between gap-3 border-t px-5 py-2.5 text-meta text-muted-foreground">
              <span className="min-w-0 truncate">{f.footLeft}</span>
              {f.footRight ? <span className="shrink-0">{f.footRight}</span> : null}
            </CardFooter>
          </Card>
        ))}
      </div>
    </section>
  )
}
