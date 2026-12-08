// The fixed app header (owner decision 2026-12-01): one 56px bar that never changes between views:
// the one vault search (Ctrl+K) on the left and the context-aware New control on the right. Only the
// content below it scrolls. Crumbs (where you are and how you got there) head each detail and editor.
import { Search } from 'lucide-react'
import { Fragment, type KeyboardEvent, type RefObject } from 'react'
import type { Row } from '../../../shared/search/search'
import { useVaultStore, type EditTarget } from '../stores/useVaultStore'
import { inSheet } from './Editors'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Kbd } from '@/components/ui/kbd'
import { useRows, VIEW_TITLE } from './ListPane'
import { NewControl } from './NewControl'

interface Crumb {
  label: string
  go?: () => void
}

const editLabel = (t: EditTarget, title: string | undefined): string => {
  if (t.kind === 'paste') return 'Paste .env'
  if (t.id) return `Edit ${title ?? ''}`.trim()
  return t.kind === 'login' ? 'New login' : t.kind === 'note' ? 'New note' : 'New environment'
}

/** The trail: the source list, then the project when it isn't the source, then the item or editor. */
function useCrumbs(): Crumb[] {
  const s = useVaultStore()
  const leave = (go: () => void) =>
    s.guard(() => {
      if (useVaultStore.getState().mode === 'edit') useVaultStore.getState().endEdit()
      go()
    })
  const project = s.items.find((m) => m.id === s.projectId)
  const source: Crumb = {
    label: s.q.trim()
      ? 'Search'
      : s.view === 'project'
        ? (project?.name ?? 'Project')
        : VIEW_TITLE[s.view],
    go: () => leave(() => useVaultStore.setState({ mode: 'list', revealed: {} })),
  }
  if (s.mode === 'settings') return [{ label: 'Settings' }]
  if (s.mode === 'list') return [{ label: source.label }]

  const id = (s.sel ?? '').split(':')[0]
  const item = s.items.find((m) => m.id === id)
  const trail: Crumb[] = [source]
  const addItem = (m: typeof item, go?: () => void) => {
    if (!m) return
    const owner = m.projectId ? s.items.find((x) => x.id === m.projectId) : undefined
    const fromOwner = !s.q.trim() && s.view === 'project' && s.projectId === owner?.id
    if (owner && !fromOwner) {
      trail.push({
        label: owner.name ?? 'Project',
        go: () => leave(() => s.setView('project', owner.id)),
      })
    }
    trail.push({ label: (m.kind === 'environment' ? m.name : m.title) ?? 'Entry', go })
  }

  if (s.mode === 'detail') {
    addItem(item)
    return trail
  }
  // Editor: opened from a detail, the item stays in the trail and leads back to it.
  const t = s.edit
  if (!t) return trail
  if (inSheet(t)) {
    if (s.returnTo === 'detail') addItem(item)
    return s.returnTo === 'list' ? [{ label: source.label }] : trail
  }
  const tid = t.kind === 'paste' ? undefined : t.id
  const editing = tid ? s.items.find((m) => m.id === tid) : undefined
  if (s.returnTo === 'detail' && item) {
    addItem(item, () => s.guard(() => useVaultStore.getState().endEdit()))
  }
  trail.push({
    label: editLabel(t, editing?.kind === 'environment' ? editing.name : editing?.title),
  })
  return trail
}

export function AppHeader({
  searchRef,
  focusSearch,
  onPrimary,
  onNewProject,
}: {
  searchRef: RefObject<HTMLInputElement | null>
  focusSearch: () => void
  onPrimary: (r: Row) => void
  onNewProject: () => void
}) {
  const s = useVaultStore()
  const rows = useRows()
  const listing = s.mode === 'list'
  const selRow = rows.find((r) => r.rid === s.sel) ?? null

  const move = (d: number) => {
    if (!rows.length) return
    const i = Math.max(
      0,
      rows.findIndex((r) => r.rid === s.sel),
    )
    s.setSel(rows[Math.min(rows.length - 1, Math.max(0, i + d))]!.rid)
  }

  function onSearchKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (s.q) s.setQuery('')
      else {
        const list = document.getElementById('results')
        if (list) {
          e.currentTarget.blur()
          list.focus()
        }
      }
      return
    }
    if (!listing) return
    const act: Record<string, (() => void) | undefined> = {
      ArrowDown: () => move(1),
      ArrowUp: () => move(-1),
      Enter: selRow ? () => onPrimary(selRow) : undefined,
    }
    const fn = act[e.key]
    if (fn) {
      e.preventDefault()
      fn()
    }
  }

  return (
    <header className="app-header app-drag">
      <label className="lfilter">
        <Search className="i" aria-hidden="true" />
        <input
          id="q"
          ref={searchRef}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listing && rows.length > 0}
          aria-controls={listing && rows.length ? 'results' : undefined}
          aria-activedescendant={listing && selRow ? `opt-${selRow.rid}` : undefined}
          placeholder="Search vault"
          aria-label="Search vault"
          aria-keyshortcuts="Control+K"
          autoComplete="off"
          spellCheck={false}
          value={s.q}
          onFocus={() => {
            // From a detail, an editor, or Settings, the search returns to the list first (with
            // "Discard changes?" when an editor has edits), so typing always filters a list.
            if (useVaultStore.getState().mode !== 'list') focusSearch()
          }}
          onChange={(e) => s.setQuery(e.target.value)}
          onKeyDown={onSearchKey}
        />
        <span className="kcs" aria-hidden="true">
          <Kbd>Ctrl</Kbd>
          <Kbd>K</Kbd>
        </span>
      </label>
      <div className="flex justify-end">
        <NewControl onNewProject={onNewProject} />
      </div>
    </header>
  )
}

/** The trail at the top of a detail or editor head: where you came from, each step clickable. The current page
 *  is the title right below, so it stays in the trail only for screen readers (no visual repeat). */
export function Crumbs() {
  const crumbs = useCrumbs()
  if (crumbs.length < 2) return null
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1
          return (
            <Fragment key={`${i}:${c.label}`}>
              <BreadcrumbItem className={last ? 'sr-only' : 'max-w-[40%] min-w-0'}>
                {last ? (
                  <BreadcrumbPage>{c.label}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <button type="button" className="truncate" title={c.label} onClick={c.go}>
                      {c.label}
                    </button>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
              {i < crumbs.length - 2 ? <BreadcrumbSeparator /> : null}
            </Fragment>
          )
        })}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
