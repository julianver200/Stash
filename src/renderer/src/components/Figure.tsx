// A ledger figure (DESIGN.md components.figure, AC-11): every number the user reads is mono and
// tabular. `inline` sits in a sentence at its size; `head` is 14/600 beside a view title; `headline`
// is 26/600 under a label-face caption. A toned figure always has a caption or sits in a sentence,
// so colour never carries the meaning alone.
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type FigureTone = 'ink' | 'muted' | 'danger' | 'warning' | 'prod' | 'success'

const TONE: Record<FigureTone, string> = {
  ink: '',
  muted: 'fig-muted',
  danger: 'fig-danger',
  warning: 'fig-warning',
  prod: 'fig-prod',
  success: 'fig-success',
}

export function Figure({
  value,
  size = 'inline',
  tone = 'ink',
  label,
  className,
}: {
  value: ReactNode
  size?: 'inline' | 'head' | 'headline'
  tone?: FigureTone
  /** Caption for a headline figure (label face, above the number). */
  label?: string
  className?: string
}) {
  if (size === 'headline' && label) {
    return (
      <div className={cn('fig-cell', className)}>
        <dt className="fig-cap">{label}</dt>
        <dd className={cn('fig fig-headline', TONE[tone])}>{value}</dd>
      </div>
    )
  }
  return <span className={cn('fig', `fig-${size}`, TONE[tone], className)}>{value}</span>
}

/** A row of headline figures, read as a definition list. */
export function FigureRow({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <dl className="fig-row" aria-label={label}>
      {children}
    </dl>
  )
}
