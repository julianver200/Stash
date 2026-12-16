// Detail mode (DESIGN.md Layout, value-cell, detail-meta, history-tab, tabs).
import { Crumbs } from './AppHeader'
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Copy,
  FileText,
  KeyRound,
  MoreHorizontal,
  Pencil,
  SearchX,
} from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react'
import { Calendar, CircleAlert, Eye, EyeOff, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useNavClass } from '../hooks/use-entering'
import { returnFocus } from '../lib/focus'
import { FormError } from './FormError'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Progress } from '@/components/ui/progress'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { Meta } from '../../../shared/ipc/meta'
import { api } from '../lib/api'
import { expiryLabel, fdate, rel, unit, type ExpiryBadge } from '../lib/format'
import { errorCopy } from '../lib/useSubmit'
import { useVaultStore } from '../stores/useVaultStore'
import { DuplicateEnvDialog } from './DuplicateEnvDialog'
import { DiffTab, MoveKeyDialog, NotesTab } from './EnvTabs'
import { EmptyState } from './EmptyState'
import { EnvTag } from './EnvTag'
import { Figure } from './Figure'
import { KindMark } from './KindMark'
import { StateIcon } from './StateIcon'
import { Markdown } from './Markdown'
import { TotpCell } from './Totp'
import { checklistChecked, toggleChecklist } from '../../../shared/markdown/parse'
import { announce } from '../lib/api'
import { ClipPill } from './ListPane'
import { ValueCell } from './ValueCell'

// The one layout breakpoint (AC-8): below 1180 the detail head keeps its primary plus More.
const COMPACT = '(max-width: 1179.98px)'
const subscribeCompact = (onChange: () => void) => {
  const mql = window.matchMedia(COMPACT)
  mql.addEventListener('change', onChange)
  return () => mql.removeEventListener('change', onChange)
}
const compactNow = () => window.matchMedia(COMPACT).matches
const useCompact = () => useSyncExternalStore(subscribeCompact, compactNow)

const DamagedIcon = () => <StateIcon tone="danger" />

/** The count beside a tab label, as a ledger figure in a small badge: the tab reads "Notes 2". */
function TabCount({ n }: { n: number }) {
  return n ? (
    <>
      {' '}
      <span className="tbadge">
        <Figure value={n} />
      </span>
    </>
  ) : null
}

export function DetailPane({ backLabel }: { backLabel: string }) {
  const s = useVaultStore()
  const [id, key] = (s.sel ?? '').split(':') as [string, string | undefined]
  const m = s.items.find((x) => x.id === id)
  const project = m?.projectId ? s.items.find((x) => x.id === m.projectId) : undefined

  if (!m) {
    return (
      <main className="detail" aria-label="Entry">
        <div className="phead">
          <Crumbs />
          <div className="dh">
            <h1>{backLabel}</h1>
          </div>
        </div>
        <div className="body">
          <EmptyState
            icon={SearchX}
            title="That entry no longer exists."
            description="It may have been deleted. Pick another from the list."
          />
        </div>
      </main>
    )
  }

  if (m.damaged) {
    return (
      <main className="detail" aria-label="Entry" tabIndex={-1}>
        <div className="phead">
          <Crumbs />
          <div className="dh">
            <h1>{m.title}</h1>
            <div className="acts">
              <DeleteMenu
                id={m.id}
                what={m.title ?? 'Entry'}
                kind="entry"
                items={
                  <DropdownMenuItem disabled aria-describedby="dmg-dup-detail">
                    <span className="flex flex-col">
                      <span>{m.kind === 'environment' ? 'Duplicate…' : 'Duplicate'}</span>
                      <span id="dmg-dup-detail" className="text-meta text-muted-foreground">
                        This entry is damaged
                      </span>
                    </span>
                  </DropdownMenuItem>
                }
              />
            </div>
          </div>
        </div>
        <div className="body">
          <EmptyState
            icon={DamagedIcon}
            title={<span className="dmgt">This entry couldn't be decrypted.</span>}
            description="Other entries are fine."
          />
        </div>
      </main>
    )
  }

  if (m.kind === 'environment')
    return <EnvDetail key={m.id} m={m} project={project} openedKey={key} />
  // Keyed by login too: no field state, reveal included, carries over to the next login.
  if (m.kind === 'login') return <LoginDetail key={m.id} m={m} />
  // Keyed by note: a body never carries over from the previous note (Stage 5 review).
  return <NoteDetail key={m.id} m={m} project={project} />
}

function DetailExpiryBadge({ badge }: { badge: ExpiryBadge }) {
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

function DetailMeta({ m, extra }: { m: Meta; extra?: React.ReactNode }) {
  const loginExpiry = m.kind === 'login' ? expiryLabel(m.expiresAt) : null
  return (
    <div className="dmeta">
      <p>
        Created {fdate(m.createdAt)} · Edited {rel(m.updatedAt)} ·{' '}
        {m.lastCopiedAt ? `Last copied ${rel(m.lastCopiedAt)}` : 'Never copied'}
      </p>
      {loginExpiry ? (
        <p className="flex items-center gap-1.5">
          <DetailExpiryBadge badge={loginExpiry} />
        </p>
      ) : null}
      {Object.entries(m.rotated ?? {}).map(([k, d]) => (
        <p key={k}>
          <span className="mono">{k}</span> rotated {fdate(d)}
        </p>
      ))}
      {extra}
    </div>
  )
}

interface HistoryTarget {
  rowKey: string
  field: 'password' | 'totp' | 'value'
  key?: string
  index: number
  label: string
  replacedAt: string
}

function HistoryValueRow({
  target,
  shown,
  copied,
  busy,
  onReveal,
  onCopy,
  onRestore,
  onDelete,
}: {
  target: HistoryTarget
  shown: { value: string; left: number } | null
  copied: boolean
  busy: boolean
  onReveal: () => void
  onCopy: () => void
  onRestore: () => void
  onDelete: (trigger: HTMLButtonElement) => void
}) {
  const isRevealed = Boolean(shown)
  return (
    <li className="hist-row">
      <span className="meta mono" title={target.replacedAt}>
        {fdate(target.replacedAt)}
      </span>
      <div className="vgrp">
        <div className="vcw">
          <span className={`frost${isRevealed ? ' open' : ''}`} aria-hidden="true">
            <span className="wipe">{shown ? <span>{shown.value}</span> : null}</span>
          </span>
          <span className="sr">
            {shown ? `Value shown: ${shown.value}` : `Hidden previous ${target.label}`}
          </span>
        </div>
        {shown ? (
          <span className="cdn" aria-hidden="true">
            hides in <Figure value={shown.left} /> s
          </span>
        ) : null}
      </div>
      <div className="hist-acts">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onReveal}>
          {isRevealed ? (
            <EyeOff data-icon="inline-start" aria-hidden="true" />
          ) : (
            <Eye data-icon="inline-start" aria-hidden="true" />
          )}
          {isRevealed ? 'Hide' : 'Reveal'}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCopy}>
          {copied ? (
            <Check data-icon="inline-start" aria-hidden="true" />
          ) : (
            <Copy data-icon="inline-start" aria-hidden="true" />
          )}
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onRestore}>
          <RotateCcw data-icon="inline-start" aria-hidden="true" />
          Restore
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          aria-label={`Delete archived ${target.label} from ${fdate(target.replacedAt)}`}
          onClick={(e) => onDelete(e.currentTarget)}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    </li>
  )
}

function History({ m }: { m: Meta }) {
  const s = useVaultStore()
  const [rev, setRev] = useState<{ rowKey: string; value: string; left: number } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busyRow, setBusyRow] = useState<string | null>(null)
  const [confirmTarget, setConfirmTarget] = useState<'all' | HistoryTarget | null>(null)
  const confirmOrigin = useRef<HTMLElement | null>(null)
  const hasRev = rev !== null

  useEffect(() => {
    setRev(null)
    setErr(null)
  }, [m.id, m.updatedAt])

  useEffect(() => {
    if (!hasRev) return
    const id = window.setInterval(() => {
      setRev((cur) => {
        if (!cur) return null
        if (cur.left <= 1) return null
        return { ...cur, left: cur.left - 1 }
      })
    }, 1000)
    return () => window.clearInterval(id)
  }, [hasRev])

  async function revealPast(t: HistoryTarget) {
    if (rev?.rowKey === t.rowKey) {
      setRev(null)
      return
    }
    setErr(null)
    const r = await api.entryReveal({
      id: m.id,
      field: t.field,
      ...(t.key ? { key: t.key } : {}),
      historyIndex: t.index,
    })
    if (!r.ok) {
      setErr(errorCopy(r.code))
      return
    }
    setRev({ rowKey: t.rowKey, value: r.data.value, left: r.data.hidesInSeconds })
  }

  async function copyPast(t: HistoryTarget) {
    setErr(null)
    const r = await api.entryCopy({
      id: m.id,
      field: t.field,
      ...(t.key ? { key: t.key } : {}),
      historyIndex: t.index,
    })
    if (!r.ok) {
      setErr(errorCopy(r.code))
      return
    }
    const tag = `hist:${t.rowKey}`
    useVaultStore.setState({ clipLeft: r.data.clearsInSeconds, copied: tag })
    void s.load()
    announce(`${t.label} copied. Clipboard clears in ${r.data.clearsInSeconds} seconds.`)
    window.setTimeout(() => {
      if (useVaultStore.getState().copied === tag) useVaultStore.setState({ copied: null })
    }, 1800)
  }

  async function restorePast(t: HistoryTarget) {
    setErr(null)
    setBusyRow(t.rowKey)
    const r = await s.restoreHistory({
      id: m.id,
      field: t.field,
      ...(t.key ? { key: t.key } : {}),
      index: t.index,
    })
    setBusyRow(null)
    if (!r.ok) {
      setErr(errorCopy(r.code))
      return
    }
    setRev(null)
    announce(`${t.label} restored.`)
  }

  async function deleteOne(t: HistoryTarget) {
    setErr(null)
    setBusyRow(t.rowKey)
    const r = await s.deleteHistory({
      id: m.id,
      field: t.field,
      ...(t.key ? { key: t.key } : {}),
      index: t.index,
    })
    setBusyRow(null)
    setConfirmTarget(null)
    if (!r.ok) {
      setErr(errorCopy(r.code))
      return
    }
    if (rev?.rowKey === t.rowKey) setRev(null)
    announce('History item removed.')
  }

  async function clearAll() {
    setErr(null)
    setBusyRow('__all__')
    const r = await s.deleteHistory({ id: m.id })
    setBusyRow(null)
    setConfirmTarget(null)
    if (!r.ok) {
      setErr(errorCopy(r.code))
      return
    }
    setRev(null)
    announce('Entry history cleared.')
  }

  const loginHist =
    m.kind === 'login'
      ? (m.historyAt as { password?: string[]; totp?: string[] } | undefined)
      : undefined
  const envHist =
    m.kind === 'environment' ? ((m.historyAt as Record<string, string[]> | undefined) ?? {}) : {}
  const liveKeys = new Set(m.keys ?? [])
  const activeKeyHistory = Object.entries(envHist).filter(
    ([k, list]) => liveKeys.has(k) && list.length > 0,
  )
  const removedKeyHistory = Object.entries(envHist).filter(
    ([k, list]) => !liveKeys.has(k) && list.length > 0,
  )
  const hasPastValues =
    (loginHist?.password?.length ?? 0) > 0 ||
    (loginHist?.totp?.length ?? 0) > 0 ||
    activeKeyHistory.length > 0 ||
    removedKeyHistory.length > 0

  const renderGroup = (heading: string, targets: HistoryTarget[], monoHeading = false) => (
    <div className="hist-group" key={heading}>
      <span className={monoHeading ? 'hist-label mono' : 'hist-label'}>{heading}</span>
      <ul className="hist-list">
        {targets.map((t) => (
          <HistoryValueRow
            key={t.rowKey}
            target={t}
            shown={rev?.rowKey === t.rowKey ? { value: rev.value, left: rev.left } : null}
            copied={s.copied === `hist:${t.rowKey}`}
            busy={busyRow !== null}
            onReveal={() => void revealPast(t)}
            onCopy={() => void copyPast(t)}
            onRestore={() => void restorePast(t)}
            onDelete={(trigger) => {
              confirmOrigin.current = trigger
              setConfirmTarget(t)
            }}
          />
        ))}
      </ul>
    </div>
  )

  return (
    <div className="flex flex-col gap-2">
      <dl className="history">
        <dt>Created</dt>
        <dd>{fdate(m.createdAt)}</dd>
        <dt>Edited</dt>
        <dd>{fdate(m.updatedAt)}</dd>
        {m.kind !== 'note' ? (
          <>
            <dt>Last copied</dt>
            <dd>{m.lastCopiedAt ? fdate(m.lastCopiedAt) : 'Never copied'}</dd>
          </>
        ) : null}
        {m.kind === 'login' && m.expiresAt ? (
          <>
            <dt>Expires</dt>
            <dd>{expiryLabel(m.expiresAt)?.text ?? fdate(m.expiresAt)}</dd>
          </>
        ) : null}
        {Object.entries(m.rotated ?? {}).map(([k, d]) => (
          <div key={`rot-${k}`} className="hrow">
            <dt className="mono">{k}</dt>
            <dd>Rotated {fdate(d)}</dd>
          </div>
        ))}
        {m.kind === 'environment'
          ? Object.entries(m.expires ?? {}).map(([k, d]) => (
              <div key={`exp-${k}`} className="hrow">
                <dt className="mono">{k}</dt>
                <dd>{expiryLabel(d)?.text ?? fdate(d)}</dd>
              </div>
            ))
          : null}
      </dl>

      {m.kind !== 'note' ? (
        <section className="hist-sec" aria-label="Previous values">
          <div className="hist-head">
            <h2>Previous values</h2>
            {hasPastValues ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busyRow !== null}
                onClick={(e) => {
                  confirmOrigin.current = e.currentTarget
                  setConfirmTarget('all')
                }}
              >
                Clear history
              </Button>
            ) : null}
          </div>
          <FormError message={err} />
          {!hasPastValues ? (
            <p className="meta">No previous values saved yet.</p>
          ) : (
            <>
              {loginHist?.password?.length
                ? renderGroup(
                    'Previous passwords',
                    loginHist.password.map((replacedAt, index) => ({
                      rowKey: `pw:${index}`,
                      field: 'password',
                      index,
                      label: 'password',
                      replacedAt,
                    })),
                  )
                : null}
              {loginHist?.totp?.length
                ? renderGroup(
                    'Previous 2FA secrets',
                    loginHist.totp.map((replacedAt, index) => ({
                      rowKey: `totp:${index}`,
                      field: 'totp',
                      index,
                      label: '2FA secret',
                      replacedAt,
                    })),
                  )
                : null}
              {activeKeyHistory.map(([k, list]) =>
                renderGroup(
                  k,
                  list.map((replacedAt, index) => ({
                    rowKey: `k:${k}:${index}`,
                    field: 'value',
                    key: k,
                    index,
                    label: k,
                    replacedAt,
                  })),
                  true,
                ),
              )}
              {removedKeyHistory.length ? (
                <section className="hist-sec" aria-labelledby="removed-keys-heading">
                  <h3 id="removed-keys-heading" className="hist-subhead">
                    Removed KEYs
                  </h3>
                  {removedKeyHistory.map(([k, list]) =>
                    renderGroup(
                      k,
                      list.map((replacedAt, index) => ({
                        rowKey: `rem:${k}:${index}`,
                        field: 'value',
                        key: k,
                        index,
                        label: k,
                        replacedAt,
                      })),
                      true,
                    ),
                  )}
                </section>
              ) : null}
            </>
          )}
          <AlertDialog
            open={confirmTarget !== null}
            onOpenChange={(o) => {
              const confirmBusy =
                confirmTarget === 'all'
                  ? busyRow === '__all__'
                  : confirmTarget
                    ? busyRow === confirmTarget.rowKey
                    : false
              if (!confirmBusy && !o) setConfirmTarget(null)
            }}
          >
            <AlertDialogContent
              onCloseAutoFocus={(e) => {
                e.preventDefault()
                returnFocus(confirmOrigin.current)
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle tone="danger">
                  {confirmTarget === 'all' ? 'Clear history?' : 'Delete past value?'}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  Backups keep old values until they age out.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel
                  autoFocus
                  disabled={
                    confirmTarget === 'all'
                      ? busyRow === '__all__'
                      : confirmTarget
                        ? busyRow === confirmTarget.rowKey
                        : false
                  }
                >
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  disabled={
                    confirmTarget === 'all'
                      ? busyRow === '__all__'
                      : confirmTarget
                        ? busyRow === confirmTarget.rowKey
                        : false
                  }
                  onClick={(e) => {
                    e.preventDefault()
                    if (confirmTarget === 'all') void clearAll()
                    else if (confirmTarget) void deleteOne(confirmTarget)
                  }}
                >
                  {confirmTarget === 'all'
                    ? busyRow === '__all__'
                      ? 'Clearing…'
                      : 'Clear history'
                    : confirmTarget && busyRow === confirmTarget.rowKey
                      ? 'Deleting…'
                      : 'Delete'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </section>
      ) : null}
    </div>
  )
}

function EnvDetail({ m, project, openedKey }: { m: Meta; project?: Meta; openedKey?: string }) {
  const s = useVaultStore()
  const nav = useNavClass(m.id, 260)
  const [moving, setMoving] = useState<string | null>(null)
  const [askDelete, setAskDelete] = useState(false)
  const [askDup, setAskDup] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const label = `${project?.name ?? ''} · ${m.name ?? ''}`
  const copied = s.copied === `hdr:${m.id}`
  const [tab, setTab] = useState('keys')
  const keyCount = (m.keys ?? []).length
  const noteCount = s.items.filter((n) => n.kind === 'note' && n.projectId === m.projectId).length
  const others = openedKey
    ? s.items.filter(
        (e) =>
          e.kind === 'environment' &&
          e.projectId === m.projectId &&
          e.id !== m.id &&
          e.keys?.includes(openedKey),
      )
    : []
  return (
    <main className={nav ? `detail ${nav}` : 'detail'} aria-label="Entry" tabIndex={-1}>
      <Tabs className="min-h-0 flex-1" value={tab} onValueChange={setTab}>
        <div className="phead">
          <Crumbs />
          <div className="dh">
            <KindMark kind="environment" tag />
            <h1 title={`${project?.name ?? ''} · ${m.name}`}>
              {project?.name}
              <EnvTag name={m.name ?? ''} srPrefix=", environment: " />
            </h1>
            <p className="dcount">
              <Figure size="head" value={keyCount} /> {unit(keyCount, 'key')}
            </p>
            <div className="acts">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button ref={moreRef} variant="ghost" aria-label={`More actions for ${label}`}>
                    <MoreHorizontal aria-hidden="true" />
                    More
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuGroup>
                    <DropdownMenuItem
                      onSelect={() =>
                        s.startEdit({ kind: 'environment', id: m.id, projectId: m.projectId })
                      }
                    >
                      <Pencil aria-hidden="true" />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => s.startEdit({ kind: 'paste', envId: m.id })}>
                      Paste .env
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setTab('diff')}>
                      <ArrowLeftRight aria-hidden="true" />
                      Compare…
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setAskDup(true)}>
                      <Copy aria-hidden="true" />
                      Duplicate…
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DeleteEnvItem env={m} onAsk={() => setAskDelete(true)} />
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                variant="default"
                disabled={keyCount === 0}
                onClick={() => void s.copyEnv(m.id, label, `hdr:${m.id}`)}
              >
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy as .env'}
              </Button>
            </div>
          </div>
          <TabsList aria-label="Environment">
            <TabsTrigger value="keys">
              Keys
              <TabCount n={keyCount} />
            </TabsTrigger>
            <TabsTrigger value="notes">
              Notes
              <TabCount n={noteCount} />
            </TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="keys" className="body">
          {keyCount === 0 ? (
            <EmptyState
              icon={KeyRound}
              title="This environment has no keys yet."
              description="Paste a .env, or add keys one by one."
            >
              <Button onClick={() => s.startEdit({ kind: 'paste', envId: m.id })}>
                Paste .env
              </Button>
              <Button
                onClick={() =>
                  s.startEdit({ kind: 'environment', id: m.id, projectId: m.projectId })
                }
              >
                Add key
              </Button>
            </EmptyState>
          ) : (
            (m.keys ?? []).map((k) => {
              const expDate = m.expires && Object.hasOwn(m.expires, k) ? m.expires[k] : undefined
              const rotDate = m.rotated && Object.hasOwn(m.rotated, k) ? m.rotated[k] : undefined
              const keyExp = expiryLabel(expDate)
              return (
                <div className="kv" key={k}>
                  <span className="kn">
                    <span className="k" title={k}>
                      {k}
                    </span>
                    {rotDate ? (
                      <span className="stamp st-rot" title={`Rotated ${fdate(rotDate)}`}>
                        Rotated
                      </span>
                    ) : null}
                    {keyExp ? <DetailExpiryBadge badge={keyExp} /> : null}
                  </span>
                  <ValueCell
                    id={m.id}
                    field="value"
                    keyName={k}
                    name={`Copy ${k}`}
                    secret
                    copiedWhat={`${k} copied`}
                  />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="quiet"
                        size="icon-sm"
                        className="kmore"
                        aria-label={`More for ${k}`}
                      >
                        <MoreHorizontal aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuGroup>
                        <DropdownMenuItem onSelect={() => setMoving(k)}>Move to…</DropdownMenuItem>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )
            })
          )}
          <DetailMeta
            m={m}
            extra={
              openedKey && others.length ? (
                <p>
                  <span className="mono">{openedKey}</span> also in: {project?.name} ·{' '}
                  {others.map((e, i) => (
                    <span key={e.id}>
                      {i ? ', ' : ''}
                      <button
                        type="button"
                        className="ml"
                        onClick={() => s.open(`${e.id}:${openedKey}`)}
                      >
                        {e.name}
                      </button>
                    </span>
                  ))}
                </p>
              ) : null
            }
          />
        </TabsContent>
        {/* Compare (from More) has no tab of its own; the panel names itself. */}
        <TabsContent value="diff" className="body" aria-labelledby={undefined} aria-label="Compare">
          <DiffTab env={m} />
        </TabsContent>
        <TabsContent value="notes" className="body">
          <NotesTab env={m} projectName={project?.name ?? ''} />
        </TabsContent>
        <TabsContent value="history" className="body">
          <History m={m} />
        </TabsContent>
      </Tabs>
      <MoveKeyDialog env={m} keyName={moving} onClose={() => setMoving(null)} />
      <DuplicateEnvDialog
        env={m}
        open={askDup}
        onClose={() => setAskDup(false)}
        onDone={(newId) => s.open(newId)}
      />
      <DeleteEnvConfirm
        env={m}
        label={label}
        open={askDelete}
        onClose={() => setAskDelete(false)}
        returnTo={moreRef}
      />
      <ClipPill />
    </main>
  )
}

function LoginDetail({ m }: { m: Meta }) {
  const s = useVaultStore()
  const nav = useNavClass(m.id, 260)
  const copied = s.copied === `hdr:${m.id}`
  const compact = useCompact()
  const edit = () => s.startEdit({ kind: 'login', id: m.id })
  return (
    <main className={nav ? `detail ${nav}` : 'detail'} aria-label="Entry" tabIndex={-1}>
      <Tabs className="min-h-0 flex-1" defaultValue="details">
        <div className="phead">
          <Crumbs />
          <div className="dh">
            <KindMark kind="login" tag />
            <h1 title={m.title}>{m.title}</h1>
            <div className="acts">
              <DeleteMenu
                id={m.id}
                what={m.title ?? 'Login'}
                kind="entry"
                items={
                  <>
                    {compact ? (
                      <DropdownMenuItem onSelect={edit}>
                        <Pencil aria-hidden="true" />
                        Edit
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem onSelect={() => void s.duplicateEntry(m.id)}>
                      <Copy aria-hidden="true" />
                      Duplicate
                    </DropdownMenuItem>
                  </>
                }
              />
              {compact ? null : (
                <Button onClick={edit}>
                  <Pencil aria-hidden="true" />
                  Edit
                </Button>
              )}
              <Button
                variant="default"
                onClick={() =>
                  void s.copy(
                    m.id,
                    'password',
                    undefined,
                    `hdr:${m.id}`,
                    `Password for ${m.title} copied`,
                  )
                }
              >
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy password'}
              </Button>
            </div>
          </div>
          <TabsList aria-label="Login">
            <TabsTrigger value="details">Details</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="details" className="body">
          {m.username ? (
            <div className="field">
              <span className="fl">Username</span>
              <ValueCell
                id={m.id}
                field="username"
                name="Copy username"
                plain={m.username}
                copiedWhat="Username copied"
              />
            </div>
          ) : null}
          <div className="field">
            <span className="fl">Password</span>
            <ValueCell
              id={m.id}
              field="password"
              name="Copy password"
              secret
              copiedWhat={`Password for ${m.title} copied`}
            />
          </div>
          {m.hasTotp ? (
            <div className="field">
              <span className="fl">2FA code</span>
              <TotpCell id={m.id} title={m.title ?? ''} />
            </div>
          ) : null}
          {m.url ? (
            <div className="field">
              <span className="fl">Website</span>
              <ValueCell
                id={m.id}
                field="url"
                name="Copy URL"
                plain={m.url}
                copiedWhat="URL copied"
              />
            </div>
          ) : null}
          {m.expiresAt ? (
            <div className="field">
              <span className="fl">Expires</span>
              <div className="flex items-center">
                {(() => {
                  const badge = expiryLabel(m.expiresAt)
                  return badge ? (
                    <DetailExpiryBadge badge={badge} />
                  ) : (
                    <span className="meta">{fdate(m.expiresAt)}</span>
                  )
                })()}
              </div>
            </div>
          ) : null}
          <DetailMeta m={m} />
        </TabsContent>
        <TabsContent value="history" className="body">
          <History m={m} />
        </TabsContent>
      </Tabs>
      <ClipPill />
    </main>
  )
}

function NoteDetail({ m, project }: { m: Meta; project?: Meta }) {
  const s = useVaultStore()
  const nav = useNavClass(m.id, 260)
  const [body, setBody] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  // A failed checklist save rolls its tick back and says so here; it never blanks the note (#4).
  const [tickErr, setTickErr] = useState<string | null>(null)
  // Local checklist edits win over a reveal that started before them, and saves run in order.
  const localRev = useRef(0)
  const bodyRef = useRef<string | null>(null)
  const saving = useRef<Promise<unknown>>(Promise.resolve())
  // Ticks whose save has not finished. A reveal read while any is queued may predate it, so it is
  // dropped and the body is revealed once more when the queue drains.
  const pending = useRef(0)
  const skipped = useRef(false)
  const [revealAgain, setRevealAgain] = useState(0)
  useEffect(() => {
    let live = true
    const rev = localRev.current
    // Opening a note is an explicit reveal of its body (ARCHITECTURE.md section 5).
    void api.entryReveal({ id: m.id, field: 'body' }).then((r) => {
      if (!live) return
      if (rev !== localRev.current || pending.current > 0) {
        skipped.current = true
        return
      }
      setFailed(!r.ok)
      bodyRef.current = r.ok ? r.data.value : null
      setBody(bodyRef.current)
    })
    return () => {
      live = false
    }
  }, [m.id, m.updatedAt, revealAgain])
  // PRD AC-34: E edits the open note, outside a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (
        t &&
        (t.closest('input, textarea, select, [contenteditable="true"]') ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey)
      )
        return
      if (e.key === 'e' || e.key === 'E') {
        e.preventDefault()
        s.startEdit({ kind: 'note', id: m.id })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [m.id, s])
  return (
    <main className={nav ? `detail ${nav}` : 'detail'} aria-label="Entry" tabIndex={-1}>
      <Tabs className="min-h-0 flex-1" defaultValue="read">
        <div className="phead">
          <Crumbs />
          <div className="dh">
            <KindMark kind="note" tag />
            <h1 title={m.title}>{m.title}</h1>
            <div className="acts">
              <DeleteMenu
                id={m.id}
                what={m.title ?? 'Note'}
                kind="entry"
                items={
                  <DropdownMenuItem onSelect={() => void s.duplicateEntry(m.id)}>
                    <Copy aria-hidden="true" />
                    Duplicate
                  </DropdownMenuItem>
                }
              />
              <Button onClick={() => s.startEdit({ kind: 'note', id: m.id })}>
                <Pencil aria-hidden="true" />
                Edit
              </Button>
            </div>
          </div>
          <TabsList aria-label="Note">
            <TabsTrigger value="read">Note</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="read" className="body">
          {project ? (
            <div className="dmeta nmeta">
              <p>
                Project:{' '}
                <button
                  type="button"
                  className="ml"
                  onClick={() => s.setView('project', project.id)}
                >
                  {project.name}
                </button>
              </p>
            </div>
          ) : null}
          {failed ? (
            <EmptyState
              icon={AlertTriangle}
              title="This note couldn't be opened."
              description="Try again in a moment."
            />
          ) : body === null ? (
            <div className="nload">
              <Progress label="Opening note" />
              <p className="meta">Opening note…</p>
            </div>
          ) : body.trim() === '' ? (
            <EmptyState
              icon={FileText}
              title="This note is empty."
              description="Choose Edit to write it."
            />
          ) : (
            <>
              <FormError message={tickErr} />
              <Markdown
                noteId={m.id}
                body={body}
                onToggle={(n) => {
                  // AC-36: flip the item and save the note at once, with no editor opened.
                  const current = bodyRef.current ?? body
                  // Captured now, so a failed save restores exactly this item's earlier state.
                  const was = checklistChecked(current, n)
                  const next = toggleChecklist(current, n)
                  localRev.current++
                  bodyRef.current = next
                  setBody(next)
                  setTickErr(null)
                  pending.current++
                  const rollback = () => {
                    // Restore only this item, keeping any tick made since.
                    localRev.current++
                    if (was !== null && bodyRef.current !== null) {
                      bodyRef.current = toggleChecklist(bodyRef.current, n, was)
                      setBody(bodyRef.current)
                    }
                    setTickErr("Couldn't save the checklist. Try again.")
                  }
                  saving.current = saving.current
                    .then(async () => {
                      // Save what is on screen now, so a rolled-back tick is never saved by a later one.
                      const latest = bodyRef.current ?? next
                      const r = await api.noteSave({
                        id: m.id,
                        title: m.title ?? '',
                        body: latest,
                      })
                      if (r.ok) {
                        announce('Checked. Note saved.')
                        void s.load()
                        return
                      }
                      rollback()
                    })
                    // A rejected save rolls back like a refused one, and never stalls later saves.
                    .catch(rollback)
                    .finally(() => {
                      pending.current--
                      if (pending.current === 0 && skipped.current) {
                        skipped.current = false
                        setRevealAgain((v) => v + 1)
                      }
                    })
                }}
              />
            </>
          )}
          <DetailMeta m={m} />
        </TabsContent>
        <TabsContent value="history" className="body">
          <History m={m} />
        </TabsContent>
      </Tabs>
    </main>
  )
}

function DeleteMenu({
  id,
  what,
  kind,
  items,
}: {
  id: string
  what: string
  kind: 'entry'
  /** Head actions folded into More below 1180. */
  items?: ReactNode
}) {
  const remove = useVaultStore((st) => st.remove)
  const [ask, setAsk] = useState(false)
  // The alert opens from a menu item, so no trigger owns it: focus goes back to More, or the list.
  const moreRef = useRef<HTMLButtonElement>(null)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={moreRef} variant="ghost" aria-label={`More actions for ${what}`}>
            <MoreHorizontal aria-hidden="true" />
            More
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {items ? (
            <>
              <DropdownMenuGroup>{items}</DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onSelect={() => setAsk(true)}>
              Delete
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Every delete confirms first (owner, 2026-12-01); the 8 s undo still follows. */}
      <AlertDialog open={ask} onOpenChange={setAsk}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            returnFocus(moreRef.current)
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle tone="danger">Delete {what}?</AlertDialogTitle>
            <AlertDialogDescription>You can undo for 8 s.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void remove(id, kind, what)}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function DeleteEnvItem({ env, onAsk }: { env: Meta; onAsk: () => void }) {
  const items = useVaultStore((st) => st.items)
  const last =
    items.filter((e) => e.kind === 'environment' && e.projectId === env.projectId && !e.voidUntil)
      .length <= 1
  if (last) {
    return (
      <DropdownMenuItem disabled aria-describedby="lastenv">
        Delete environment
        <span className="sr" id="lastenv">
          A project needs at least one environment. Delete the project instead.
        </span>
      </DropdownMenuItem>
    )
  }
  return (
    <DropdownMenuItem variant="destructive" onSelect={onAsk}>
      Delete environment
    </DropdownMenuItem>
  )
}

function DeleteEnvConfirm({
  env,
  label,
  open,
  onClose,
  returnTo,
}: {
  env: Meta
  label: string
  open: boolean
  onClose: () => void
  /** The More button the alert was opened from; focus returns there, or to the list. */
  returnTo: RefObject<HTMLElement | null>
}) {
  const remove = useVaultStore((st) => st.remove)
  const n = (env.keys ?? []).length
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          returnFocus(returnTo.current)
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle tone="danger">Delete {label}?</AlertDialogTitle>
          <AlertDialogDescription>
            {n ? (
              <>
                Its <Figure value={n} /> {unit(n, 'key')} {unit(n, 'goes', 'go')} with it.{' '}
              </>
            ) : null}
            You can undo for 8 s.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => void remove(env.id, 'env', label)}
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
