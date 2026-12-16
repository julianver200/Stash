// List mode (DESIGN.md Layout, search-field, filter-chips, filter-menu, sort-menu): one toolbar,
// then one listbox. The search field and the listbox share the selected row as active descendant.
import {
  Check,
  ChevronDown,
  Clock,
  Copy,
  Filter,
  FilterX,
  FolderOpen,
  Inbox,
  List,
  Plus,
  SearchX,
  UserRound,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { DuplicateEnvDialog } from './DuplicateEnvDialog'
import type { Meta } from '../../../shared/ipc/meta'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  applyFilters,
  keyish,
  listView,
  parseQuery,
  search,
  sortRows,
  type KindChip,
  type Row,
  type SortKey,
} from '../../../shared/search/search'
import { isProdEnv } from '../../../shared/stats/overview'
import { unit } from '../lib/format'
import { useNavClass } from '../hooks/use-entering'
import { useLinger } from '../lib/useLinger'
import { useVaultStore } from '../stores/useVaultStore'
import { EmptyState } from './EmptyState'
import { EntryRow } from './EntryRow'
import { Figure, FigureRow } from './Figure'

export const VIEW_TITLE = {
  overview: 'Overview',
  recent: 'Recent',
  all: 'All entries',
  login: 'Logins',
  projects: 'Projects',
  project: 'Project',
} as const

const SORT_LABEL: Record<SortKey, string> = {
  activity: 'Latest activity',
  name: 'Name',
  edited: 'Last edited',
  lastCopied: 'Last copied',
  created: 'Created',
}

const KIND_CHIPS: { id: KindChip; label: string }[] = [
  { id: 'login', label: 'Login' },
  { id: 'env', label: 'Env' },
  { id: 'note', label: 'Note' },
  { id: 'key', label: 'KEY' },
]
const ENV_CHIPS = ['dev', 'staging', 'prod']

export function useRows(): Row[] {
  const { items, view, projectId, q, chips, filters, sort } = useVaultStore()
  return useMemo(() => {
    if (q.trim()) return search(items, q, chips)
    const base = listView(items, { view, projectId: projectId ?? undefined })
    const by: SortKey = sort ?? (view === 'recent' ? 'activity' : 'name')
    const sorted = sortRows(applyFilters(base, items, filters), items, by)
    if (view === 'project' && by === 'name') {
      // Keep environments A-Z ahead of project notes A-Z so the project page stays grouped.
      return [
        ...sorted.filter((r) => r.meta.kind === 'environment'),
        ...sorted.filter((r) => r.meta.kind !== 'environment'),
      ]
    }
    return sorted
  }, [items, view, projectId, q, chips, filters, sort])
}

export function ListPane({ onPrimary }: { onPrimary: (r: Row) => void }) {
  const s = useVaultStore()
  const rows = useRows()
  const q = s.q.trim()
  const nav = useNavClass(q ? 'search' : `${s.view}:${s.projectId ?? ''}`)
  const listRef = useRef<HTMLDivElement>(null)
  const [dupEnv, setDupEnv] = useState<Meta | null>(null)
  const project = s.items.find((m) => m.id === s.projectId)
  const title = q
    ? 'Search'
    : s.view === 'project'
      ? (project?.name ?? 'Project')
      : VIEW_TITLE[s.view]
  const selRow = rows.find((r) => r.rid === s.sel) ?? null

  // The top row is preselected, so Enter acts on it.
  useEffect(() => {
    if (!selRow && rows[0]) s.setSel(rows[0].rid)
  }, [rows, selRow, s])

  useEffect(() => {
    if (s.sel) document.getElementById(`opt-${s.sel}`)?.scrollIntoView({ block: 'nearest' })
  }, [s.sel])

  const projectNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const m of s.items) {
      if (m.kind === 'project') map.set(m.id, m.name ?? '')
    }
    return map
  }, [s.items])
  const projectName = (pid?: string) => (pid ? (projectNames.get(pid) ?? '') : '')
  const move = (d: number) => {
    if (!rows.length) return
    const i = Math.max(
      0,
      rows.findIndex((r) => r.rid === s.sel),
    )
    s.setSel(rows[Math.min(rows.length - 1, Math.max(0, i + d))]!.rid)
  }
  const reveal = (r: Row) => {
    if (r.meta.damaged) return
    if (r.key) void s.reveal(r.meta.id, 'value', r.key)
    else if (r.meta.kind === 'login') void s.reveal(r.meta.id, 'password')
  }

  function onListKey(e: KeyboardEvent) {
    const act: Record<string, (() => void) | undefined> = {
      ArrowDown: () => move(1),
      ArrowUp: () => move(-1),
      Home: () => rows[0] && s.setSel(rows[0].rid),
      End: () => rows.at(-1) && s.setSel(rows.at(-1)!.rid),
      Enter: selRow ? () => onPrimary(selRow) : undefined,
      ' ': selRow ? () => reveal(selRow) : undefined,
      ArrowRight: selRow ? () => s.open(selRow.rid) : undefined,
    }
    const fn = act[e.key]
    if (fn) {
      e.preventDefault()
      fn()
    }
  }

  const toggleKind = (k: KindChip) => {
    const cur = s.chips.kind ?? []
    s.setChips({ ...s.chips, kind: cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k] })
  }
  const toggleEnvChip = (k: string) => {
    const cur = s.chips.env ?? []
    s.setChips({ ...s.chips, env: cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k] })
  }

  const envNames = [
    ...new Set(s.items.filter((m) => m.kind === 'environment').map((m) => m.name ?? '')),
  ].sort()
  const f = s.filters
  const activeFilters: { label: string; clear: () => void }[] = [
    ...(f.env ?? []).map((e) => ({
      label: e,
      clear: () => s.setFilters({ ...f, env: (f.env ?? []).filter((x) => x !== e) }),
    })),
    ...(f.hasTotp
      ? [{ label: 'Has 2FA', clear: () => s.setFilters({ ...f, hasTotp: false }) }]
      : []),
    ...(f.copied7d
      ? [
          {
            label: 'Copied in the last 7 days',
            clear: () => s.setFilters({ ...f, copied7d: false }),
          },
        ]
      : []),
    ...(f.rotated90d
      ? [
          {
            label: 'Rotated in the last 90 days',
            clear: () => s.setFilters({ ...f, rotated90d: false }),
          },
        ]
      : []),
    // Set by the Overview's health rows (AC-52).
    ...(f.noTotp
      ? [{ label: 'Without 2FA', clear: () => s.setFilters({ ...f, noTotp: false }) }]
      : []),
    ...(f.stale90d
      ? [
          {
            label: 'Not rotated in 90 days',
            clear: () => s.setFilters({ ...f, stale90d: false }),
          },
        ]
      : []),
    ...(f.damaged
      ? [{ label: 'Damaged', clear: () => s.setFilters({ ...f, damaged: false }) }]
      : []),
    ...(f.weak
      ? [{ label: 'Weak password', clear: () => s.setFilters({ ...f, weak: false }) }]
      : []),
    ...(f.reused
      ? [{ label: 'Reused password', clear: () => s.setFilters({ ...f, reused: false }) }]
      : []),
    ...(f.expired
      ? [{ label: 'Expired', clear: () => s.setFilters({ ...f, expired: false }) }]
      : []),
    ...(f.expiring
      ? [{ label: 'Expiring soon', clear: () => s.setFilters({ ...f, expiring: false }) }]
      : []),
  ]
  const sortNow: SortKey = s.sort ?? (s.view === 'recent' ? 'activity' : 'name')
  const words = q ? parseQuery(q).words.length : 0
  const textQuery = s.searchText.trim() || q
  const ad = selRow ? `opt-${selRow.rid}` : undefined

  // Under the title: a project shows its totals as headline figures (AC-11); every other view
  // says in one sentence what it holds (owner, 2026-12-01).
  const projEnvs = s.items.filter(
    (m) => m.kind === 'environment' && m.projectId === s.projectId && !m.voidUntil,
  )
  const projNotes = s.items.filter(
    (m) => m.kind === 'note' && m.projectId === s.projectId && !m.voidUntil,
  )
  const keysIn = (envs: typeof projEnvs) => envs.reduce((n, e) => n + (e.keys?.length ?? 0), 0)
  const projKeys = keysIn(projEnvs)
  const projProdKeys = keysIn(projEnvs.filter(isProdEnv))
  const subtitle = q
    ? 'Matches across the whole vault. Esc clears the search.'
    : {
        overview: 'Your vault at a glance.',
        recent: 'Entries you added, edited, or copied, newest first.',
        all: 'Every login, environment, and note in the vault.',
        login: 'Saved sign-ins. Enter copies the password.',
        projects: '',
        project: '',
      }[s.view]

  return (
    <main className={nav ? `pane ${nav}` : 'pane'} aria-label="Entries">
      <div className="phead vhead">
        <div className="dh vh">
          <h1 title={title}>{title}</h1>
          {/* A project's totals row already counts its environments; the count returns once a filter narrows the list */}
          {rows.length && (q || s.view !== 'project' || activeFilters.length) ? (
            <span className="vcount">
              <Figure size="head" value={rows.length} />
              <span className="sr"> {unit(rows.length, 'entry', 'entries')}</span>
            </span>
          ) : null}
          {/* Filter and Sort only when there is something to filter or sort (or a filter to undo) */}
          {!q && (rows.length || activeFilters.length) ? (
            <div className="lacts">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm">
                    <Filter className="size-3.5" aria-hidden="true" />
                    Filter
                    {activeFilters.length ? <Figure value={activeFilters.length} /> : null}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Environment</DropdownMenuLabel>
                    {envNames.map((e) => (
                      <DropdownMenuCheckboxItem
                        key={e}
                        checked={(f.env ?? []).includes(e)}
                        onSelect={(ev) => ev.preventDefault()}
                        onCheckedChange={(c) =>
                          s.setFilters({
                            ...f,
                            env: c ? [...(f.env ?? []), e] : (f.env ?? []).filter((x) => x !== e),
                          })
                        }
                      >
                        {e}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    {(
                      [
                        ['hasTotp', 'Has 2FA'],
                        ['copied7d', 'Copied in the last 7 days'],
                        ['rotated90d', 'Rotated in the last 90 days'],
                      ] as const
                    ).map(([k, label]) => (
                      <DropdownMenuCheckboxItem
                        key={k}
                        checked={Boolean(f[k])}
                        onSelect={(ev) => ev.preventDefault()}
                        onCheckedChange={(c) => s.setFilters({ ...f, [k]: c === true })}
                      >
                        {label}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm">
                    Sort: {SORT_LABEL[sortNow]}
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuRadioGroup
                    value={sortNow}
                    onValueChange={(v) => s.setSort(v as SortKey)}
                  >
                    {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
                      <DropdownMenuRadioItem key={k} value={k}>
                        {SORT_LABEL[k]}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : null}
        </div>
        {!q && s.view === 'project' ? (
          <FigureRow label="Project totals">
            <Figure size="headline" label="Environments" value={projEnvs.length} />
            <Figure size="headline" label="Keys" value={projKeys} />
            <Figure
              size="headline"
              label="Prod keys"
              value={projProdKeys}
              tone={projProdKeys > 0 ? 'prod' : 'ink'}
            />
            <Figure size="headline" label="Notes" value={projNotes.length} />
          </FigureRow>
        ) : (
          <p className="vsub">{subtitle}</p>
        )}
        {q ? (
          <div className="fchips" role="group" aria-label="Filter results">
            {KIND_CHIPS.map((c) => {
              const on = (s.chips.kind ?? []).includes(c.id)
              return (
                <button
                  key={c.id}
                  type="button"
                  className={on ? 'fchip on' : 'fchip'}
                  aria-pressed={on}
                  onClick={() => toggleKind(c.id)}
                >
                  {on ? <Check className="i s14" aria-hidden="true" /> : null}
                  {c.label}
                </button>
              )
            })}
            <span className="chipsep" aria-hidden="true" />
            {ENV_CHIPS.map((e) => {
              const on = (s.chips.env ?? []).includes(e)
              return (
                <button
                  key={e}
                  type="button"
                  className={on ? 'fchip on' : 'fchip'}
                  aria-pressed={on}
                  onClick={() => toggleEnvChip(e)}
                >
                  {on ? <Check className="i s14" aria-hidden="true" /> : null}
                  {e}
                </button>
              )
            })}
          </div>
        ) : activeFilters.length ? (
          <div className="fchips" role="group" aria-label="Active filters">
            {activeFilters.map((a) => (
              <span key={a.label} className="fchip on">
                <Check className="i s14" aria-hidden="true" />
                {a.label}
                <button
                  type="button"
                  className="chipx"
                  aria-label={`Remove filter ${a.label}`}
                  onClick={a.clear}
                >
                  <X className="i s14" aria-hidden="true" />
                </button>
              </span>
            ))}
            <button type="button" className="link" onClick={() => s.setFilters({})}>
              Clear filters
            </button>
          </div>
        ) : null}
      </div>
      <div className="plist">
        {rows.length === 0 ? (
          <EmptyList />
        ) : (
          <>
            {q ? (
              <p className="rmeta">
                <Figure value={rows.length} /> {unit(rows.length, 'match', 'matches')} across the
                vault
                {keyish(textQuery) && rows.some((r) => r.key) ? ', keys first' : ''}
                {words > 1 ? ', matching every word' : ''}.
              </p>
            ) : null}
            <div
              className={nav ? `lb ${nav}` : 'lb'}
              id="results"
              role="listbox"
              tabIndex={0}
              ref={listRef}
              aria-label={q ? 'Search results' : title}
              aria-describedby="lbHint"
              aria-activedescendant={ad}
              onKeyDown={onListKey}
            >
              {rows.map((r) => {
                const entryRow = (
                  <EntryRow
                    row={r}
                    selected={r.rid === s.sel}
                    projectName={projectName(r.meta.projectId)}
                    inProject={!q && s.view === 'project'}
                    onSelect={() => s.setSel(r.rid)}
                    onOpen={() => s.open(r.rid)}
                    onPrimary={() => onPrimary(r)}
                    onReveal={() => reveal(r)}
                  />
                )
                if (r.meta.voidUntil) {
                  return (
                    <div key={r.rid} role="none" className="contents">
                      {entryRow}
                    </div>
                  )
                }
                const dupLabel = r.meta.kind === 'environment' ? 'Duplicate…' : 'Duplicate'
                return (
                  <ContextMenu key={r.rid}>
                    <ContextMenuTrigger role="none" className="contents">
                      {entryRow}
                    </ContextMenuTrigger>
                    <ContextMenuContent>
                      <ContextMenuGroup>
                        {r.meta.damaged ? (
                          <ContextMenuItem disabled aria-describedby={`dmg-dup-${r.rid}`}>
                            <Copy aria-hidden="true" />
                            <span className="flex flex-col">
                              <span>{dupLabel}</span>
                              <span
                                id={`dmg-dup-${r.rid}`}
                                className="text-meta text-muted-foreground"
                              >
                                This entry is damaged
                              </span>
                            </span>
                          </ContextMenuItem>
                        ) : (
                          <ContextMenuItem
                            onSelect={() => {
                              if (r.meta.kind === 'environment') setDupEnv(r.meta)
                              else void s.duplicateEntry(r.meta.id)
                            }}
                          >
                            <Copy aria-hidden="true" />
                            {dupLabel}
                          </ContextMenuItem>
                        )}
                      </ContextMenuGroup>
                    </ContextMenuContent>
                  </ContextMenu>
                )
              })}
            </div>
          </>
        )}
      </div>
      <DuplicateEnvDialog
        env={dupEnv}
        open={Boolean(dupEnv)}
        onClose={() => setDupEnv(null)}
        onDone={(newId) => s.open(newId)}
      />
      <span className="sr" id="lbHint">
        Enter copies a login's password or a key's value, and opens an environment or a note. Space
        reveals a hidden value. Right arrow opens the entry.
      </span>
      <ClipPill />
    </main>
  )
}

function EmptyList() {
  const {
    items,
    q,
    searchText,
    searchChips,
    clearSearch,
    view,
    filters,
    setFilters,
    startEdit,
    projectId,
  } = useVaultStore()
  const query = searchText.trim() || q.trim()
  const chipsOnly = !searchText.trim() && searchChips.length > 0
  const vaultEmpty = !items.some((m) => m.kind !== 'project')
  if (query) {
    const multi = query.split(/\s+/).length > 1
    return (
      <EmptyState
        icon={SearchX}
        title={`No entries match “${query}”.`}
        description={
          chipsOnly
            ? 'Clear or remove a filter chip to see more entries.'
            : multi
              ? 'Every word has to match a title, username, project, environment, or key name.'
              : 'Check the spelling, or save it as a new login.'
        }
      >
        {chipsOnly ? (
          <Button onClick={() => clearSearch()}>Clear filters</Button>
        ) : (
          <Button className="max-w-full" onClick={() => startEdit({ kind: 'login' })}>
            <Plus aria-hidden="true" />
            <span className="fv">Create “{query}”</span>
          </Button>
        )}
      </EmptyState>
    )
  }
  if (Object.values(filters).some((v) => (Array.isArray(v) ? v.length : v))) {
    return (
      <EmptyState
        icon={FilterX}
        title="No entries match these filters."
        description="Clear them to see everything in this view."
      >
        <Button onClick={() => setFilters({})}>Clear filters</Button>
      </EmptyState>
    )
  }
  if (vaultEmpty && (view === 'recent' || view === 'all')) return <VaultEmpty />
  if (view === 'project') {
    return (
      <EmptyState
        icon={FolderOpen}
        title="This project has no environments yet."
        description="Paste a .env to add its first environment."
      >
        <Button
          variant="default"
          onClick={() => startEdit({ kind: 'paste', projectId: projectId ?? undefined })}
        >
          <Plus aria-hidden="true" />
          Paste .env
        </Button>
      </EmptyState>
    )
  }
  if (view === 'recent') {
    return (
      <EmptyState
        icon={Clock}
        title="Nothing here yet."
        description="Entries you add, edit, or copy show up here, newest first."
      />
    )
  }
  // An empty category says what lives there and offers to add the first one.
  const NEXT = {
    all: {
      icon: List,
      title: 'Nothing here yet.',
      why: 'Everything you save shows up here.',
      label: null,
      target: null,
    },
    login: {
      icon: UserRound,
      title: 'No logins yet.',
      why: 'Logins you save show up here.',
      label: 'New login',
      target: { kind: 'login' },
    },
  } as const
  const next = NEXT[view as keyof typeof NEXT] ?? NEXT.all
  return (
    <EmptyState icon={next.icon} title={next.title} description={next.why}>
      {next.label && next.target ? (
        <Button variant="default" onClick={() => startEdit(next.target)}>
          <Plus aria-hidden="true" />
          {next.label}
        </Button>
      ) : null}
    </EmptyState>
  )
}

export function ClipPill() {
  const left = useVaultStore((s) => s.clipLeft)
  // When the clipboard clears, the pill fades out on its last count instead of vanishing mid-read.
  const pill = useLinger(left > 0 ? left : null, 120)
  if (pill.value === null) return null
  return (
    <div className="clipbar" aria-hidden={pill.leaving || undefined}>
      <span className={`clip${pill.leaving ? ' leaving' : ''}`}>
        Clipboard clears in <b className="mono">{pill.value}</b> s
      </span>
    </div>
  )
}

/** The empty-vault state, shared by Recent, All entries, and Overview (AC-53). */
export function VaultEmpty() {
  const startEdit = useVaultStore((s) => s.startEdit)
  return (
    <EmptyState
      icon={Inbox}
      title="Your vault is empty."
      description="Add a login or paste a project's .env to get started."
    >
      <Button variant="default" onClick={() => startEdit({ kind: 'login' })}>
        <Plus aria-hidden="true" />
        New login
      </Button>
      <Button onClick={() => startEdit({ kind: 'paste' })}>
        <Plus aria-hidden="true" />
        Paste .env
      </Button>
    </EmptyState>
  )
}
