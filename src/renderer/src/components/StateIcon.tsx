// A state icon (DESIGN.md components.state-icon, AC-13): the signal colours always arrive with a
// shape, and always beside words, so colour is never the only cue.
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'

export type StateTone = 'ok' | 'warn' | 'danger' | 'info'

const ICON = { ok: CircleCheck, warn: TriangleAlert, danger: CircleAlert, info: Info } as const

export function StateIcon({ tone, className }: { tone: StateTone; className?: string }) {
  const Icon = ICON[tone]
  return <Icon aria-hidden="true" className={cn('sicon', `sicon-${tone}`, className)} />
}
