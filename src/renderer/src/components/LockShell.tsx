// Shared lock-family shell (DESIGN.md lock-screen & first-run): a 56px drag bar above a centred
// 820x480 Horizontal Vault Strip splitting quiet vault context (left) from actions (right).
import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { BrandMark } from './BrandMark'
import { Kbd } from '@/components/ui/kbd'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

// macOS draws traffic lights at the top-left corner, so the top bar brand clears them there.
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)

const SETUP_STEPS = [
  'Master password',
  'Tune encryption',
  'Save recovery code',
  'Confirm code',
] as const

export interface LockShellProps {
  sideTitle: string
  sideCopy: string
  /** Step 1..4 on FirstRun replaces the status ledger with a vertical step rail. */
  step?: 1 | 2 | 3 | 4
  wide?: boolean
  busy?: boolean
  busyLabel?: string
  children: ReactNode
}

export function LockShell({
  sideTitle,
  sideCopy,
  step,
  wide,
  busy,
  busyLabel,
  children,
}: LockShellProps) {
  return (
    <div className="lock">
      <header className={cn('lock-topbar app-drag', MAC && 'pl-20')}>
        <span className="brand">
          <BrandMark size={32} />
          Stash
        </span>
      </header>
      <main className="lock-stage">
        <div className={cn('lockstrip', wide && 'wide')}>
          <div className="lockstrip-left">
            <div className="lockstrip-crown" aria-hidden="true" />
            <div className="lockstrip-left-inner">
              <div className="lockstrip-id">
                <BrandMark size={48} />
                <p className="lockstrip-title">{sideTitle}</p>
                <p className="lockstrip-copy">{sideCopy}</p>
              </div>
              {step ? (
                <ol className="stepr" aria-label="Setup steps">
                  {SETUP_STEPS.map((name, i) => {
                    const n = i + 1
                    const done = n < step
                    const active = n === step
                    return (
                      <li
                        key={name}
                        className={cn('stepr-item', active && 'active', done && 'done')}
                        aria-current={active ? 'step' : undefined}
                      >
                        <span className="stepr-num" aria-hidden="true">
                          {done ? <Check className="size-3" strokeWidth={2.5} /> : n}
                        </span>
                        <span>{name}</span>
                      </li>
                    )
                  })}
                </ol>
              ) : (
                <dl className="lock-facts">
                  <div className="lock-fact">
                    <dt>Storage</dt>
                    <dd className="mono">vault.db</dd>
                  </div>
                  <div className="lock-fact">
                    <dt>Network</dt>
                    <dd>Disabled</dd>
                  </div>
                  <div className="lock-fact">
                    <dt>Quick search</dt>
                    <dd>
                      <span className="lock-kcs" aria-hidden="true">
                        <Kbd>{MAC ? 'Cmd' : 'Ctrl'}</Kbd>
                        <Kbd>K</Kbd>
                      </span>
                      <span className="sr">{MAC ? 'Command K' : 'Control K'}</span>
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          </div>
          <div className="lockstrip-right">
            {busy ? <Progress label={busyLabel ?? 'Working'} /> : null}
            {children}
          </div>
        </div>
      </main>
    </div>
  )
}
