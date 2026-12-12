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
import { fdate, rel, unit } from '../lib/format'
import { useVaultStore } from '../stores/useVaultStore'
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

function DetailMeta({ m, extra }: { m: Meta; extra?: React.ReactNode }) {
  return (
    <div className="dmeta">
      <p>
        Created {fdate(m.createdAt)} · Edited {rel(m.updatedAt)} ·{' '}
        {m.lastCopiedAt ? `Last copied ${rel(m.lastCopiedAt)}` : 'Never copied'}
      </p>
      {Object.entries(m.rotated ?? {}).map(([k, d]) => (
        <p key={k}>
          <span className="mono">{k}</span> rotated {fdate(d)}
        </p>
      ))}
      {extra}
    </div>
  )
}

function History({ m }: { m: Meta }) {
  return (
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
      {Object.entries(m.rotated ?? {}).map(([k, d]) => (
        <div key={k} className="hrow">
          <dt className="mono">{k}</dt>
          <dd>Rotated {fdate(d)}</dd>
        </div>
      ))}
    </dl>
  )
}

function EnvDetail({ m, project, openedKey }: { m: Meta; project?: Meta; openedKey?: string }) {
  const s = useVaultStore()
  const [moving, setMoving] = useState<string | null>(null)
  const [askDelete, setAskDelete] = useState(false)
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
    <main className="detail" aria-label="Entry" tabIndex={-1}>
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
            (m.keys ?? []).map((k) => (
              <div className="kv" key={k}>
                <span className="kn">
                  <span className="k" title={k}>
                    {k}
                  </span>
                  {m.rotated?.[k] ? (
                    <span className="stamp st-rot" title={`Rotated ${fdate(m.rotated[k])}`}>
                      Rotated
                    </span>
                  ) : null}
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
            ))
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
  const copied = s.copied === `hdr:${m.id}`
  const compact = useCompact()
  const edit = () => s.startEdit({ kind: 'login', id: m.id })
  return (
    <main className="detail" aria-label="Entry" tabIndex={-1}>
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
                  compact ? (
                    <DropdownMenuItem onSelect={edit}>
                      <Pencil aria-hidden="true" />
                      Edit
                    </DropdownMenuItem>
                  ) : null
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
    <main className="detail" aria-label="Entry" tabIndex={-1}>
      <Tabs className="min-h-0 flex-1" defaultValue="read">
        <div className="phead">
          <Crumbs />
          <div className="dh">
            <KindMark kind="note" tag />
            <h1 title={m.title}>{m.title}</h1>
            <div className="acts">
              <DeleteMenu id={m.id} what={m.title ?? 'Note'} kind="entry" />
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
