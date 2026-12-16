// The unlocked app (DESIGN.md Layout): a fixed sidebar and a fixed header (breadcrumb, search, New)
// frame one pane that shows a list, a detail, an editor, or Settings; only the pane body scrolls.
// Ctrl+K focuses the vault search from anywhere and returns to list mode first.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { Row } from '../../../shared/search/search'
import { AppHeader } from '../components/AppHeader'
import { DiscardDialog, ShortcutsDialog } from '../components/Dialogs'
import { primaryLabel } from '../components/EntryRow'
import { ListPane, VIEW_TITLE } from '../components/ListPane'
import { OverviewPane } from '../components/OverviewPane'
import { ProjectsPane } from '../components/ProjectsPane'
import { ProdConfirm } from '../components/ProdConfirm'
import { AutolockBar } from '../components/AutolockBar'
import { Rail } from '../components/Rail'
import { useVaultStore, type EditTarget } from '../stores/useVaultStore'
import { SidebarProvider } from '@/components/ui/sidebar'

const DetailPane = lazy(() =>
  import('../components/DetailPane').then((m) => ({ default: m.DetailPane })),
)
const Settings = lazy(() => import('./Settings').then((m) => ({ default: m.Settings })))
const Editor = lazy(() => import('../components/Editors').then((m) => ({ default: m.Editor })))
const ProjectDialog = lazy(() =>
  import('../components/Editors').then((m) => ({ default: m.ProjectDialog })),
)
const inSheet = (t: EditTarget): boolean => t.kind === 'login' || t.kind === 'environment'

export function Shell() {
  const s = useVaultStore()
  const searchRef = useRef<HTMLInputElement>(null)
  const [newProject, setNewProject] = useState(false)
  const [projectDialogReady, setProjectDialogReady] = useState(false)
  if ((newProject || s.projectFirst) && !projectDialogReady) setProjectDialogReady(true)

  useEffect(() => {
    void s.load()
    const t = window.setInterval(() => useVaultStore.getState().tick(), 1000)
    const off = window.stashApi.onClipboardCleared(() => useVaultStore.setState({ clipLeft: 0 }))
    const offHealth = window.stashApi.onVaultHealthUpdated(
      () => void useVaultStore.getState().load(),
    )
    const offLocked = window.stashApi.onLocked(() => useVaultStore.getState().clear())
    return () => {
      window.clearInterval(t)
      off()
      offHealth()
      offLocked()
    }
  }, [])

  const focusSearch = useCallback(() => {
    // AC-33: from an editor with unsaved changes, Ctrl+K asks "Discard changes?" first.
    useVaultStore.getState().guard(() => {
      const st = useVaultStore.getState()
      if (st.mode === 'edit') st.endEdit()
      useVaultStore.setState({ mode: 'list' })
      // Focus now: the search sits in the header and is always mounted. Deferring it lost the
      // first keystrokes on a busy page, since Chromium runs input events ahead of timers.
      searchRef.current?.focus()
      searchRef.current?.select()
      // Fallback for when an open sheet or dialog keeps the root inert at this moment; then focus
      // can only land after React's commit, and e2e/search-focus.spec.ts covers the list path only.
      window.setTimeout(() => {
        if (document.activeElement !== searchRef.current) {
          searchRef.current?.focus()
          searchRef.current?.select()
        }
      }, 0)
    })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Lock now (owner, 2026-12-01: the sidebar button moved to Settings; the shortcut keeps it one key away).
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault()
        void window.stashApi.vaultLock({})
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        focusSearch()
        return
      }
      // AC-34: ? outside a text field opens the shortcuts.
      const t = e.target as HTMLElement | null
      const inField = t?.closest('input, textarea, select, [contenteditable="true"]')
      const dialogOpen = document.querySelector('[role="dialog"], [role="alertdialog"]')
      // Back from a detail (DESIGN.md Layout; listed in the shortcuts dialog): Esc or ←, outside text
      // fields, tabs, and menus, returns to the source list with the selection kept.
      if (
        (e.key === 'Escape' || e.key === 'ArrowLeft') &&
        !e.defaultPrevented &&
        useVaultStore.getState().mode === 'detail' &&
        !inField &&
        !dialogOpen &&
        !t?.closest('[role="tablist"], [role="menu"], [role="listbox"], [role="radiogroup"]')
      ) {
        e.preventDefault()
        useVaultStore.getState().back()
        window.setTimeout(
          () =>
            (
              document.getElementById('results') ?? document.getElementById('overview-title')
            )?.focus(),
          0,
        )
        return
      }
      if (
        e.key === '?' &&
        !inField &&
        !document.querySelector('[role="dialog"], [role="alertdialog"]')
      ) {
        e.preventDefault()
        useVaultStore.setState({ helpOpen: true })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusSearch])

  // AC-15: the global hotkey, while unlocked, returns to the list and focuses the search.
  useEffect(() => window.stashApi.onFocusSearch(() => focusSearch()), [focusSearch])

  // Unlock lands focus in "Search vault".
  useEffect(() => {
    searchRef.current?.focus()
  }, [])

  function onPrimary(r: Row) {
    // AC-22: Enter on a VOID row undoes the delete.
    if (r.meta.voidUntil) {
      void s.undo(r.meta.id, r.meta.title ?? r.meta.name ?? 'Entry')
      return
    }
    // AC-6: a Login copies its password, a KEY result its value; an environment or note opens.
    if (primaryLabel(r) === 'Copy password') {
      void s.copy(
        r.meta.id,
        'password',
        undefined,
        `row:${r.rid}`,
        `Password for ${r.meta.title} copied`,
      )
    } else if (r.key) {
      void s.copy(r.meta.id, 'value', r.key, `row:${r.rid}`, `${r.key} copied`)
    } else s.open(r.rid)
  }

  const project = s.items.find((m) => m.id === s.projectId)
  const listTitle = s.q.trim()
    ? 'Search'
    : s.view === 'project'
      ? (project?.name ?? 'Project')
      : VIEW_TITLE[s.view]

  // A sheet editor floats over the view it was opened from, which stays rendered behind it.
  const sheetEdit = s.mode === 'edit' && s.edit && inSheet(s.edit) ? s.edit : null
  const pane = sheetEdit ? (s.returnTo === 'edit' ? 'list' : s.returnTo) : s.mode

  // Rail and Projects-page navigation: asks before leaving an unsaved edit (AC-33).
  const guarded = (go: () => void) =>
    s.guard(() => {
      if (useVaultStore.getState().mode === 'edit') useVaultStore.getState().endEdit()
      go()
    })

  return (
    <SidebarProvider className="h-svh overflow-hidden">
      <Rail onNavigate={guarded} />
      <div className="shell-main">
        <AppHeader
          searchRef={searchRef}
          focusSearch={focusSearch}
          onPrimary={onPrimary}
          onNewProject={() => setNewProject(true)}
        />
        {sheetEdit ? (
          <Suspense fallback={null}>
            <Editor target={sheetEdit} />
          </Suspense>
        ) : null}
        {pane === 'settings' ? (
          <Suspense fallback={null}>
            <Settings />
          </Suspense>
        ) : pane === 'edit' && s.edit ? (
          <Suspense fallback={null}>
            <Editor target={s.edit} />
          </Suspense>
        ) : pane === 'detail' ? (
          <Suspense fallback={null}>
            <DetailPane backLabel={listTitle} />
          </Suspense>
        ) : s.view === 'overview' && !s.q.trim() ? (
          <OverviewPane />
        ) : s.view === 'projects' && !s.q.trim() ? (
          <ProjectsPane onNavigate={guarded} onNewProject={() => setNewProject(true)} />
        ) : (
          <ListPane onPrimary={onPrimary} />
        )}
      </div>
      {projectDialogReady ? (
        <Suspense fallback={null}>
          <ProjectDialog
            open={newProject || s.projectFirst}
            onOpenChange={(o) => {
              setNewProject(o)
              if (!o) useVaultStore.setState({ projectFirst: false })
            }}
            // Asked for by Paste .env: the new project opens straight into the paste editor.
            onCreated={
              s.projectFirst
                ? (id) => useVaultStore.getState().startEdit({ kind: 'paste', projectId: id })
                : undefined
            }
            description={
              s.projectFirst
                ? 'A .env goes into one of a project’s environments. Name the project first.'
                : undefined
            }
          />
        </Suspense>
      ) : null}
      <ProdConfirm />
      <AutolockBar />
      <DiscardDialog />
      <ShortcutsDialog />
    </SidebarProvider>
  )
}
