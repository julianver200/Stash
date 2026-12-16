// One thermal-label row (DESIGN.md entry-row, row-placeholder, row-action). Everything inside
// the option is aria-hidden or plain text: the keyboard acts through Enter, Space, and Right.
import { Calendar, Check, CircleAlert, CornerDownLeft, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { cn } from '@/lib/utils'
import type { Meta } from '../../../shared/ipc/meta'
import type { Row } from '../../../shared/search/search'
import { envExpiryLabel, expiryLabel, rel, unit, type ExpiryBadge } from '../lib/format'
import { useLinger } from '../lib/useLinger'
import { revealKey, useVaultStore } from '../stores/useVaultStore'
import { EnvTag } from './EnvTag'
import { Figure } from './Figure'
import { KindMark, kindOf } from './KindMark'
import { HIDE_MS } from './ValueCell'

export const kindName = (m: Meta, key?: string) =>
  key
    ? 'Key'
    : m.kind === 'environment'
      ? 'Environment'
      : m.kind === 'login'
        ? 'Login'
        : 'Secure note'

export const primaryLabel = (r: Row) =>
  r.meta.voidUntil
    ? 'Undo'
    : r.key
      ? 'Copy key'
      : r.meta.kind === 'login' && !r.meta.damaged
        ? 'Copy password'
        : 'Open'

export function metaLine(m: Meta, projectName?: string): string {
  if (m.damaged) return 'Damaged entry. Restore a backup to recover it.'
  if (m.kind === 'login') return m.hasTotp ? `${m.username ?? ''} · 2FA on` : (m.username ?? '')
  if (m.kind === 'environment') {
    return m.lastCopiedAt ? `Copied ${rel(m.lastCopiedAt)}` : `Edited ${rel(m.updatedAt)}`
  }
  return projectName ? `${projectName} · Edited ${rel(m.updatedAt)}` : `Edited ${rel(m.updatedAt)}`
}

interface Props {
  row: Row
  selected: boolean
  projectName: string
  inProject: boolean
  onSelect: () => void
  onOpen: () => void
  onPrimary: () => void
  onReveal: () => void
}

function voidLeft(m: Meta): number {
  return m.voidUntil ? Math.max(0, Math.ceil((Date.parse(m.voidUntil) - Date.now()) / 1000)) : 0
}

function ExpiryChip({ badge }: { badge: ExpiryBadge }) {
  const Icon =
    badge.tone === 'danger' ? CircleAlert : badge.tone === 'warn' ? TriangleAlert : Calendar
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-sm border px-1.5 py-0.5 text-meta leading-none whitespace-nowrap',
        badge.tone === 'danger' && 'border-destructive bg-(--color-danger-fill) text-destructive',
        badge.tone === 'warn' &&
          'border-(--color-warning) bg-(--color-warning-fill) text-foreground [&_svg]:text-(--color-warning)',
        badge.tone === 'muted' && 'border-input bg-background text-muted-foreground',
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span>{badge.text}</span>
    </span>
  )
}

export function EntryRow({
  row,
  selected,
  projectName,
  inProject,
  onSelect,
  onOpen,
  onPrimary,
  onReveal,
}: Props) {
  const m = row.meta
  // Re-render each second for the VOID countdown, and once a minute so expiry rolls over at local midnight.
  useVaultStore((s) => (m.voidUntil ? s.now : Math.floor(s.now / 60)))
  const copiedTag = useVaultStore((s) => s.copied)
  const field = row.key ? 'value' : 'password'
  const rk = revealKey(m.id, field, row.key)
  const shown = useVaultStore((s) => s.revealed[rk])
  const wipe = useLinger(shown, HIDE_MS, rk)
  const copied = copiedTag === `row:${row.rid}`
  const revealable = !m.damaged && (row.key || m.kind === 'login')
  const rowMeta = row.key ? projectName : metaLine(m, !inProject ? projectName : undefined)
  const expiry =
    m.damaged || m.voidUntil
      ? null
      : row.key
        ? expiryLabel(m.expires?.[row.key])
        : m.kind === 'login'
          ? expiryLabel(m.expiresAt)
          : m.kind === 'environment'
            ? envExpiryLabel(m)
            : null

  const title =
    m.kind === 'environment' && inProject && !row.key ? (
      <span className="tt">
        <span className="sr">Environment: </span>
        <EnvTag name={m.name ?? ''} />
        {expiry ? <ExpiryChip badge={expiry} /> : null}
      </span>
    ) : (
      <span className="tt">
        <span
          className={row.key ? 't key' : 't'}
          title={row.key ?? (m.kind === 'environment' ? projectName : m.title)}
        >
          <span className="sr">{kindName(m, row.key)}: </span>
          {row.key ?? (m.kind === 'environment' ? projectName : m.title)}
        </span>
        {m.kind === 'environment' ? <EnvTag name={m.name ?? ''} srPrefix=", " /> : null}
        {expiry ? <ExpiryChip badge={expiry} /> : null}
      </span>
    )

  if (m.voidUntil) {
    const name = m.kind === 'environment' ? `${projectName} · ${m.name}` : (m.title ?? m.name ?? '')
    return (
      <div
        className={`prow void${selected ? ' sel' : ''}`}
        id={`opt-${row.rid}`}
        role="option"
        aria-selected={selected}
        aria-describedby={`vd-${row.rid}`}
        onClick={onSelect}
      >
        <KindMark kind={kindOf(m, row.key)} />
        <span hidden id={`vd-${row.rid}`}>
          Press Enter to undo.
        </span>
        <span className="tt">
          <span className="t">
            <span className="sr">Deleted: </span>
            {name}
          </span>
          <span className="stamp st-void" aria-hidden="true">
            Void
          </span>
        </span>
        <span className="meta">
          Deleted · <Figure value={voidLeft(m)} tone="danger" /> s
        </span>
        <span />
        <span className="rcta">
          <Button asChild variant="outline" size="sm" className="act undo">
            <span
              aria-hidden="true"
              onClick={(e) => {
                e.stopPropagation()
                void useVaultStore.getState().undo(m.id, name)
              }}
            >
              Undo
            </span>
          </Button>
        </span>
      </div>
    )
  }

  return (
    <div
      className={`prow${selected ? ' sel' : ''}${m.damaged ? ' dmg' : ''}`}
      id={`opt-${row.rid}`}
      role="option"
      aria-selected={selected}
      onClick={() => {
        onSelect()
        onOpen()
      }}
    >
      <KindMark kind={kindOf(m, row.key)} />
      {title}
      <span className="meta" title={rowMeta}>
        {rowMeta}
      </span>
      {m.damaged ? null : m.kind === 'note' ? (
        <span />
      ) : m.kind === 'environment' && !row.key ? (
        <span className="ph-sum">
          <Figure value={m.keys?.length ?? 0} /> {unit(m.keys?.length ?? 0, 'key')}
        </span>
      ) : (
        <span
          className={`frost ph${shown ? ' open' : ''}`}
          onClick={(e) => {
            e.stopPropagation()
            onSelect()
            onReveal()
          }}
        >
          {shown ? null : <span className="sr">Hidden value. Press Space to reveal.</span>}
          <span className="chip" aria-hidden="true" />
          <span className={`wipe${wipe.leaving ? ' closing' : ''}`}>
            {wipe.value ? (
              <>
                <span aria-hidden={wipe.leaving || undefined}>
                  <span className="sr">Value shown: </span>
                  {wipe.value.value}
                </span>
                <span className="cd" aria-hidden="true">
                  hides in <Figure value={wipe.value.left} /> s
                </span>
              </>
            ) : null}
          </span>
        </span>
      )}
      <span className="rcta">
        {selected ? (
          <span className={`khint${copied ? ' on' : ''}`} aria-hidden="true">
            {copied ? (
              <>
                <Check className="i s14" />
                Copied
              </>
            ) : revealable ? (
              <span className="kp spc">
                <kbd>Space</kbd>
                {shown ? 'Hide' : 'Reveal'}
              </span>
            ) : null}
          </span>
        ) : null}
        {m.damaged ? null : (
          <Button asChild variant="secondary" size="sm" className="act">
            <span
              aria-hidden="true"
              onClick={(e) => {
                e.stopPropagation()
                onSelect()
                onPrimary()
              }}
            >
              {primaryLabel(row)}
              {selected && !copied ? (
                <Kbd>
                  <CornerDownLeft className="size-3" />
                </Kbd>
              ) : null}
            </span>
          </Button>
        )}
      </span>
    </div>
  )
}
