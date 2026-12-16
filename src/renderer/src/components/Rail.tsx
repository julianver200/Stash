// The fixed sidebar (DESIGN.md Layout), built on shadcn Sidebar: the brand row (logo and name, closed by a
// hairline level with the header's), the views with counts (Projects opens the Projects page), the Recent
// list (latest activity first), and the footer: Settings and Keyboard shortcuts (Lock lives in Settings).
import { useMemo } from 'react'
import {
  Braces,
  CircleHelp,
  Clock,
  FolderOpen,
  FileText,
  LayoutDashboard,
  List,
  MoreHorizontal,
  Settings as Gear,
  UserRound,
} from 'lucide-react'
import { BrandMark } from './BrandMark'
import { displayTitle, listView, type View } from '../../../shared/search/search'
import { api } from '../lib/api'
import { recentDescription } from '../lib/format'
import { useVaultStore, type EditTarget } from '../stores/useVaultStore'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'

type NavItem = { id: View; label: string; Icon: typeof Clock }

// Rail order (owner, 2026-12-09): the views, with Projects as one item that opens the Projects page,
// then the Recent list in the space below. Environments live inside their project.
const NAV: NavItem[] = [
  { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
  { id: 'projects', label: 'Projects', Icon: FolderOpen },
  { id: 'all', label: 'All entries', Icon: List },
  { id: 'login', label: 'Logins', Icon: UserRound },
]

const KIND_ICON = { login: UserRound, environment: Braces, note: FileText } as const

// macOS draws its traffic lights over the brand row (main/window.ts), so the brand clears them there.
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)

// The current item is the primitive's active state: an accent-soft card with ink text at 600 and an accent icon, so the
// one current location reads first in the rail (DESIGN.md: accent marks the active rail item); hover is the rail-active wash.
const ITEM = 'h-8 gap-2.5 px-2'
const RECENT_ITEM = 'h-auto items-start gap-2.5 px-2 py-1.5'

export function Rail({ onNavigate }: { onNavigate: (go: () => void) => void }) {
  const items = useVaultStore((s) => s.items)
  const view = useVaultStore((s) => s.view)
  const q = useVaultStore((s) => s.q)
  const mode = useVaultStore((s) => s.mode)
  const sel = useVaultStore((s) => s.sel)
  const setView = useVaultStore((s) => s.setView)
  const open = useVaultStore((s) => s.open)
  useVaultStore((s) => Math.floor(s.now / 60))
  // Exactly one current place: Settings, a Recent entry, or the view (none while a search replaces it).
  const inView = q.trim() === '' && mode !== 'settings'

  const projectNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const m of items) {
      if (m.kind === 'project') map.set(m.id, m.name ?? '')
    }
    return map
  }, [items])

  const count = (v: View) =>
    v === 'all'
      ? items.filter((m) => m.kind !== 'project').length
      : v === 'login'
        ? items.filter((m) => m.kind === 'login').length
        : v === 'projects'
          ? items.filter((m) => m.kind === 'project').length
          : null
  const isOn = (id: View) =>
    inView && (id === 'projects' ? view === 'projects' || view === 'project' : view === id)

  const recent = listView(items, { view: 'recent' }).map((r) => r.meta)
  const recentOn = inView && view === 'recent' && mode === 'list'

  return (
    <Sidebar
      collapsible="none"
      role="complementary"
      aria-label="Vault navigation"
      className="rail h-svh border-r border-sidebar-border"
    >
      <SidebarHeader
        className={`app-drag h-14 shrink-0 flex-row items-center justify-between gap-2.5 border-b border-sidebar-border px-4 py-0 ${MAC ? 'pl-20' : ''}`}
      >
        <span className="brand">
          <BrandMark size={32} />
          Stash
        </span>
        <AppMenu onNavigate={onNavigate} />
      </SidebarHeader>
      <SidebarContent className="gap-0">
        <SidebarGroup className="shrink-0 pt-3">
          <SidebarGroupContent>
            <nav aria-label="Vault">
              <SidebarMenu className="gap-0.5">
                {NAV.map(({ id, label, Icon }) => {
                  const on = isOn(id)
                  const n = count(id)
                  return (
                    <SidebarMenuItem key={id}>
                      <SidebarMenuButton
                        isActive={on}
                        aria-current={on ? 'page' : undefined}
                        className={ITEM}
                        onClick={() => onNavigate(() => setView(id))}
                      >
                        <Icon aria-hidden="true" />
                        <span>{label}</span>
                      </SidebarMenuButton>
                      {n !== null ? (
                        <SidebarMenuBadge className="font-mono font-normal text-muted-foreground">
                          {n}
                        </SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup className="min-h-0 flex-1">
          {/* The heading opens the full Recent list; each row below opens that entry. */}
          <SidebarGroupLabel asChild className="lbl h-7 text-section text-muted-foreground">
            <button
              type="button"
              id="recenth"
              aria-current={recentOn ? 'page' : undefined}
              className={recentOn ? 'text-foreground' : 'hover:text-foreground'}
              onClick={() => onNavigate(() => setView('recent'))}
            >
              Recent
            </button>
          </SidebarGroupLabel>
          <SidebarGroupContent className="pscroll min-h-0 flex-1 overflow-auto">
            <nav aria-labelledby="recenth">
              {recent.length === 0 ? (
                <p className="px-2 py-1 text-sm text-muted-foreground">
                  Entries you add, edit, or copy show up here.
                </p>
              ) : (
                <SidebarMenu className="gap-0.5">
                  {recent.map((m) => {
                    const on = inView && view === 'recent' && mode === 'detail' && sel === m.id
                    const Icon = KIND_ICON[m.kind as keyof typeof KIND_ICON] ?? FileText
                    const title = displayTitle(m, items)
                    const desc = recentDescription(
                      m,
                      m.projectId ? (projectNames.get(m.projectId) ?? '') : '',
                    )
                    return (
                      <SidebarMenuItem key={m.id}>
                        <SidebarMenuButton
                          isActive={on}
                          aria-current={on ? 'page' : undefined}
                          className={RECENT_ITEM}
                          title={desc ? `${title} — ${desc}` : title}
                          onClick={() =>
                            onNavigate(() => {
                              setView('recent')
                              open(m.id)
                            })
                          }
                        >
                          <Icon className="mt-0.5" aria-hidden="true" />
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate leading-5">{title}</span>
                            <span className="truncate text-meta leading-4 font-normal text-muted-foreground">
                              {desc}
                            </span>
                          </span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )
                  })}
                </SidebarMenu>
              )}
            </nav>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="p-3 pt-2">
        <SidebarMenu className="flex-row items-center gap-1">
          <SidebarMenuItem>
            <SidebarMenuButton
              size="sm"
              isActive={mode === 'settings'}
              aria-current={mode === 'settings' ? 'page' : undefined}
              aria-label="Settings"
              title="Settings"
              className="size-7 justify-center p-0 text-muted-foreground hover:text-foreground"
              onClick={() =>
                onNavigate(() => useVaultStore.setState({ mode: 'settings', revealed: {} }))
              }
            >
              <Gear aria-hidden="true" />
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="sm"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts"
              className="size-7 justify-center p-0 text-muted-foreground hover:text-foreground"
              onClick={() => useVaultStore.setState({ helpOpen: true })}
            >
              <CircleHelp aria-hidden="true" />
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  )
}

function AppMenu({ onNavigate }: { onNavigate: (go: () => void) => void }) {
  const setView = useVaultStore((s) => s.setView)
  const start = (t: EditTarget) =>
    onNavigate(() => {
      const st = useVaultStore.getState()
      if (st.mode === 'edit') st.endEdit()
      st.startEdit(t)
    })
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen()
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="quiet"
          size="icon-sm"
          aria-label="App menu"
          title="App menu"
          className="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom">
        <DropdownMenuGroup>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>File</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-48">
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => start({ kind: 'login' })}>
                  New login
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => start({ kind: 'paste' })}>
                  Paste .env
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onSelect={() =>
                    onNavigate(() => useVaultStore.setState({ mode: 'settings', revealed: {} }))
                  }
                >
                  Settings
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void api.vaultLock({})}>
                  Lock vault
                  <DropdownMenuShortcut>Ctrl+Shift+L</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => void api.appQuit({})}>Quit</DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Edit</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-44">
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => document.execCommand('undo')}>
                  Undo
                  <DropdownMenuShortcut>Ctrl+Z</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => document.execCommand('redo')}>
                  Redo
                  <DropdownMenuShortcut>Ctrl+Y</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => document.execCommand('cut')}>
                  Cut
                  <DropdownMenuShortcut>Ctrl+X</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => document.execCommand('copy')}>
                  Copy
                  <DropdownMenuShortcut>Ctrl+C</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => document.execCommand('selectAll')}>
                  Select all
                  <DropdownMenuShortcut>Ctrl+A</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onSelect={() =>
                    onNavigate(() => {
                      useVaultStore.setState({ mode: 'list' })
                      window.setTimeout(() => {
                        const el = document.getElementById('q') as HTMLInputElement | null
                        el?.focus()
                        el?.select()
                      }, 0)
                    })
                  }
                >
                  Search vault
                  <DropdownMenuShortcut>Ctrl+K</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSub>
            <DropdownMenuSubTrigger>View</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-48">
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => window.location.reload()}>
                  Reload
                  <DropdownMenuShortcut>Ctrl+R</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                {[...NAV, { id: 'recent' as const, label: 'Recent' }].map(({ id, label }) => (
                  <DropdownMenuItem key={id} onSelect={() => onNavigate(() => setView(id))}>
                    {label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={toggleFullscreen}>
                  Toggle fullscreen
                  <DropdownMenuShortcut>F11</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => useVaultStore.setState({ helpOpen: true })}>
                  Keyboard shortcuts
                  <DropdownMenuShortcut>?</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Window</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-44">
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={toggleFullscreen}>
                  Toggle fullscreen
                  <DropdownMenuShortcut>F11</DropdownMenuShortcut>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => window.close()}>
                  Close
                  <DropdownMenuShortcut>Ctrl+W</DropdownMenuShortcut>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
