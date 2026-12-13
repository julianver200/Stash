// The fixed app header (owner decision 2026-12-01): one 56px bar that never changes between views:
// the one vault search (Ctrl+K) on the left and the context-aware New control on the right. Only the
// content below it scrolls. Crumbs (where you are and how you got there) head each detail and editor.
import { CircleAlert, Search, X } from 'lucide-react'
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { QUALIFIER_DOCS, type Row } from '../../../shared/search/search'
import { applySearchSuggestion, qualifierSuggestions, type SearchSuggestion } from '../lib/format'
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
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { cn } from '@/lib/utils'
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
  const wellRef = useRef<HTMLDivElement>(null)
  const pendingCursor = useRef<number | null>(null)
  const [focused, setFocused] = useState(false)
  const [cursorPos, setCursorPos] = useState(0)
  const [acDismissed, setAcDismissed] = useState(false)
  const [acIdx, setAcIdx] = useState(0)
  const [chipsSelected, setChipsSelected] = useState(false)

  const suggestions = useMemo(
    () => qualifierSuggestions(s.searchText, cursorPos, s.items),
    [s.searchText, cursorPos, s.items],
  )
  const acOpen = focused && !acDismissed && suggestions.length > 0
  const safeAcIdx = acIdx < suggestions.length ? acIdx : 0
  const activeSuggestion = acOpen ? suggestions[safeAcIdx] : undefined

  useLayoutEffect(() => {
    const pos = pendingCursor.current
    if (pos !== null && searchRef.current && document.activeElement === searchRef.current) {
      searchRef.current.setSelectionRange(pos, pos)
    }
    pendingCursor.current = null
  }, [s.searchText, s.searchChips, searchRef])

  useEffect(() => {
    if (wellRef.current) wellRef.current.scrollLeft = wellRef.current.scrollWidth
  }, [s.searchChips.length])

  const move = (d: number) => {
    if (!rows.length) return
    const i = Math.max(
      0,
      rows.findIndex((r) => r.rid === s.sel),
    )
    s.setSel(rows[Math.min(rows.length - 1, Math.max(0, i + d))]!.rid)
  }

  function applySuggestion(suggestion: SearchSuggestion) {
    const res = applySearchSuggestion(s.searchChips, s.searchText, cursorPos, suggestion)
    s.setSearchState(res.chips, res.text)
    pendingCursor.current = res.cursor
    setCursorPos(res.cursor)
    setAcIdx(0)
    setAcDismissed(false)
    setChipsSelected(false)
    searchRef.current?.focus()
  }

  function onSearchKey(e: KeyboardEvent<HTMLInputElement>) {
    if (
      (e.ctrlKey || e.metaKey) &&
      !e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'a' &&
      s.searchChips.length > 0
    ) {
      setChipsSelected(true)
      return
    }
    if (e.key === 'Backspace') {
      if (chipsSelected) {
        e.preventDefault()
        s.clearSearch()
        setChipsSelected(false)
        setAcDismissed(false)
        setCursorPos(0)
        return
      }
      if (
        s.searchChips.length > 0 &&
        e.currentTarget.selectionStart === 0 &&
        e.currentTarget.selectionEnd === 0
      ) {
        e.preventDefault()
        const nextPos = s.popSearchChip()
        if (nextPos !== null) {
          pendingCursor.current = nextPos
          setCursorPos(nextPos)
          setAcDismissed(false)
          setAcIdx(0)
        }
        return
      }
    }
    if (e.key === 'Delete' && chipsSelected) {
      e.preventDefault()
      s.clearSearch()
      setChipsSelected(false)
      setAcDismissed(false)
      setCursorPos(0)
      return
    }
    if (
      chipsSelected &&
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End')
    ) {
      setChipsSelected(false)
    }

    if (acOpen) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setAcDismissed(true)
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setAcIdx((i) => (i + 1) % suggestions.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setAcIdx((i) => (i - 1 + suggestions.length) % suggestions.length)
        return
      }
      if ((e.key === 'Tab' || e.key === 'Enter') && activeSuggestion) {
        e.preventDefault()
        applySuggestion(activeSuggestion)
        return
      }
    }

    if (e.key === 'Escape') {
      e.preventDefault()
      if (s.q) {
        s.clearSearch()
        setChipsSelected(false)
        setAcDismissed(false)
        setCursorPos(0)
      } else {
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
      <div className="lfilter relative [-webkit-app-region:no-drag] [app-region:no-drag]">
        <Search className="i shrink-0" aria-hidden="true" />
        <div
          ref={wellRef}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
          onClick={() => searchRef.current?.focus()}
        >
          {s.searchChips.map((chip) => (
            <span
              key={chip.raw}
              className={cn(
                'inline-flex h-6 shrink-0 items-center gap-1 rounded-sm border px-1.5 font-mono text-meta leading-none font-semibold',
                chip.error
                  ? 'border-destructive bg-(--color-danger-fill) text-destructive'
                  : 'border-(--color-accent) bg-secondary text-foreground',
                chipsSelected && 'bg-(--color-selection) ring-1 ring-ring',
              )}
            >
              {chip.error ? <CircleAlert className="size-3 shrink-0" aria-hidden="true" /> : null}
              <span>{chip.raw}</span>
              <button
                type="button"
                className="inline-flex size-4 items-center justify-center rounded-sm text-current hover:bg-background/60"
                aria-label={`Remove filter ${chip.raw}`}
                onClick={(e) => {
                  e.stopPropagation()
                  s.removeSearchChip(chip.raw)
                  setChipsSelected(false)
                  searchRef.current?.focus()
                }}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </span>
          ))}
          <input
            id="q"
            ref={searchRef}
            className="min-w-20"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={acOpen ? true : listing && rows.length > 0}
            aria-controls={
              acOpen ? 'search-suggestions' : listing && rows.length ? 'results' : undefined
            }
            aria-activedescendant={
              acOpen && activeSuggestion
                ? `search-opt-${safeAcIdx}`
                : listing && selRow
                  ? `opt-${selRow.rid}`
                  : undefined
            }
            placeholder={s.searchChips.length ? '' : 'Search vault'}
            aria-label="Search vault"
            aria-keyshortcuts="Control+K"
            autoComplete="off"
            spellCheck={false}
            value={s.searchText}
            onFocus={(e) => {
              setFocused(true)
              setCursorPos(e.currentTarget.selectionStart ?? s.searchText.length)
              // From a detail, an editor, or Settings, the search returns to the list first (with
              // "Discard changes?" when an editor has edits), so typing always filters a list.
              if (useVaultStore.getState().mode !== 'list') focusSearch()
            }}
            onBlur={() => {
              setFocused(false)
              setChipsSelected(false)
            }}
            onClick={(e) => {
              setChipsSelected(false)
              setCursorPos(e.currentTarget.selectionStart ?? s.searchText.length)
            }}
            onKeyUp={(e) => {
              setCursorPos(e.currentTarget.selectionStart ?? s.searchText.length)
            }}
            onChange={(e) => {
              const raw = e.target.value
              const cur = e.target.selectionStart ?? raw.length
              if (chipsSelected) {
                setChipsSelected(false)
                s.setSearchState([], '')
              }
              const nextCursor = s.setSearchInput(raw, cur)
              pendingCursor.current = nextCursor
              setCursorPos(nextCursor)
              setAcDismissed(false)
              setAcIdx(0)
            }}
            onKeyDown={onSearchKey}
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="quiet"
              size="icon-xs"
              className="font-mono text-meta"
              aria-label="Search qualifiers"
              title="Search qualifiers"
            >
              ?
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-80"
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              const el = searchRef.current
              if (!el) return
              el.focus()
              const pos = pendingCursor.current
              if (pos !== null) {
                el.setSelectionRange(pos, pos)
                pendingCursor.current = null
              }
            }}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel>Search qualifiers</DropdownMenuLabel>
              {QUALIFIER_DOCS.map((doc) => (
                <DropdownMenuItem
                  key={doc.token}
                  className="flex items-center justify-between gap-3"
                  onSelect={() => {
                    if (doc.token.endsWith(':')) {
                      const sep = s.searchText && !/\s$/.test(s.searchText) ? ' ' : ''
                      const nextText = `${s.searchText}${sep}${doc.token}`
                      s.setSearchState(s.searchChips, nextText)
                      pendingCursor.current = nextText.length
                      setCursorPos(nextText.length)
                      setAcDismissed(false)
                      setAcIdx(0)
                    } else {
                      s.addSearchChip(doc.token)
                    }
                  }}
                >
                  <span className="font-mono text-meta font-semibold text-foreground">
                    {doc.syntax}
                  </span>
                  <span className="text-right text-meta text-muted-foreground">
                    {doc.description}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {!s.searchChips.length && !s.searchText ? (
          <span className="kcs" aria-hidden="true">
            <Kbd>Ctrl</Kbd>
            <Kbd>K</Kbd>
          </span>
        ) : null}
        {acOpen ? (
          <div
            id="search-suggestions"
            role="listbox"
            aria-label="Qualifier suggestions"
            className="absolute top-full -right-px -left-px z-50 mt-1 flex flex-col gap-0.5 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
          >
            {suggestions.map((sug, idx) => (
              <button
                key={sug.token}
                id={`search-opt-${idx}`}
                type="button"
                role="option"
                aria-selected={idx === safeAcIdx}
                className={cn(
                  'flex w-full items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left text-meta',
                  idx === safeAcIdx ? 'bg-secondary text-foreground' : 'hover:bg-accent',
                )}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applySuggestion(sug)}
              >
                <span className="font-mono font-semibold text-foreground">{sug.label}</span>
                <span className="truncate text-muted-foreground">{sug.description}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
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
