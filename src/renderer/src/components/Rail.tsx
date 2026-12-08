// The fixed sidebar (DESIGN.md Layout), built on shadcn Sidebar: the brand row (logo and name, closed by a
// hairline level with the header's), the views with counts, the projects (pinned first, then A–Z, a red dot
// for a project with prod), and the footer: Settings and Keyboard shortcuts (Lock lives in Settings).
import { useRef, useState } from 'react'
import {
  Braces,
  CircleHelp,
  Clock,
  FileText,
  LayoutDashboard,
  List,
  MoreHorizontal,
  Pin,
  PinOff,
  Settings as Gear,
  Trash2,
  UserRound,
} from 'lucide-react'
import trayIcon from '../../../../resources/tray-template.svg'
import type { View } from '../../../shared/search/search'
import { announce, api } from '../lib/api'
import { useVaultStore, type EditTarget } from '../stores/useVaultStore'
import { unit } from '../lib/format'
import { Figure } from './Figure'
import { returnFocus } from '../lib/focus'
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
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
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

const NAV: { id: View; label: string; Icon: typeof Clock }[] = [
  { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
  { id: 'recent', label: 'Recent', Icon: Clock },
  { id: 'all', label: 'All entries', Icon: List },
  { id: 'login', label: 'Logins', Icon: UserRound },
  { id: 'api', label: 'API / Env', Icon: Braces },
  { id: 'note', label: 'Secure Notes', Icon: FileText },
]

// macOS draws its traffic lights over the brand row (main/window.ts), so the brand clears them there.
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)

// The current item is the primitive's active state: an accent-soft card with ink text at 600 and an accent icon, so the
// one current location reads first in the rail (DESIGN.md: accent marks the active rail item); hover is the rail-active wash.
const ITEM = 'h-8 gap-2.5 px-2'

export function Rail({ onNavigate }: { onNavigate: (go: () => void) => void }) {
  const items = useVaultStore((s) => s.items)
  const view = useVaultStore((s) => s.view)
  const projectId = useVaultStore((s) => s.projectId)
  const q = useVaultStore((s) => s.q)
  const mode = useVaultStore((s) => s.mode)
  const setView = useVaultStore((s) => s.setView)
  const load = useVaultStore((s) => s.load)
  const remove = useVaultStore((s) => s.remove)
  // The alert keeps the last project while it animates closed, so the title never reads "Delete ?".
  // The key count is snapshotted when Delete is chosen, so it holds while the project is removed.
  const [del, setDel] = useState<{ id: string; name?: string; keys: number } | null>(null)
  const [delOpen, setDelOpen] = useState(false)
  const delKeys = del?.keys ?? 0
  // No trigger owns this alert (it opens from a context menu), so it returns focus itself.
  const delReturn = useRef<HTMLElement | null>(null)
  // Exactly one current place: Settings, or the view (none while a search replaces the view).
  const inView = q.trim() === '' && mode !== 'settings'

  const count = (v: View) =>
    v === 'all'
      ? items.filter((m) => m.kind !== 'project').length
      : v === 'login'
        ? items.filter((m) => m.kind === 'login').length
        : v === 'api'
          ? items.filter((m) => m.kind === 'environment').length
          : v === 'note'
            ? items.filter((m) => m.kind === 'note').length
            : null

  const projects = items
    .filter((m) => m.kind === 'project')
    .sort(
      (a, b) =>
        Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
        (a.name ?? '').localeCompare(b.name ?? '', 'en', { sensitivity: 'base' }),
    )
  const togglePin = async (p: { id: string; name?: string; pinned?: boolean }) => {
    const r = await api.projectSave({ id: p.id, name: p.name ?? '', pinned: !p.pinned })
    if (r.ok) {
      await load()
      announce(`${p.name} ${p.pinned ? 'unpinned' : 'pinned'}.`)
    }
  }
  const hasProd = (pid: string) =>
    items.some(
      (m) => m.kind === 'environment' && m.projectId === pid && /^prod/i.test(m.name ?? ''),
    )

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
          <img src={trayIcon} alt="" />
          Stash
        </span>
        <AppMenu onNavigate={onNavigate} />
      </SidebarHeader>
      <SidebarContent className="gap-0">
        <SidebarGroup className="pt-3">
          <SidebarGroupContent>
            <nav aria-label="Vault">
              <SidebarMenu className="gap-0.5">
                {NAV.map(({ id, label, Icon }) => {
                  const on = inView && view === id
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
          <SidebarGroupLabel id="projh" className="lbl h-7 text-section text-muted-foreground">
            Projects
          </SidebarGroupLabel>
          <SidebarGroupContent className="pscroll min-h-0 flex-1 overflow-auto">
            <nav aria-labelledby="projh">
              <SidebarMenu className="gap-0.5">
                {projects.map((p) => {
                  const on = inView && view === 'project' && projectId === p.id
                  return (
                    <SidebarMenuItem key={p.id}>
                      <ContextMenu>
                        <ContextMenuTrigger asChild>
                          <SidebarMenuButton
                            isActive={on}
                            aria-current={on ? 'page' : undefined}
                            className={ITEM}
                            title={`${p.name} · right-click to ${p.pinned ? 'unpin' : 'pin'}`}
                            onClick={() => onNavigate(() => setView('project', p.id))}
                            onContextMenu={(e) => {
                              delReturn.current = e.currentTarget
                            }}
                          >
                            {p.pinned ? (
                              <Pin
                                aria-hidden="true"
                                className="pin size-3.5! text-(--color-accent)"
                              />
                            ) : null}
                            <span className="min-w-0 truncate">{p.name}</span>
                            {hasProd(p.id) ? (
                              <>
                                <span className="pdot" aria-hidden="true" />
                                <span className="sr-only">, has prod</span>
                              </>
                            ) : null}
                          </SidebarMenuButton>
                        </ContextMenuTrigger>
                        <ContextMenuContent>
                          <ContextMenuGroup>
                            <ContextMenuItem onSelect={() => void togglePin(p)}>
                              {p.pinned ? (
                                <PinOff aria-hidden="true" />
                              ) : (
                                <Pin aria-hidden="true" />
                              )}
                              {p.pinned ? 'Unpin' : 'Pin'}
                            </ContextMenuItem>
                          </ContextMenuGroup>
                          <ContextMenuSeparator />
                          <ContextMenuGroup>
                            <ContextMenuItem
                              variant="destructive"
                              onSelect={() => {
                                setDel({
                                  id: p.id,
                                  name: p.name,
                                  keys: items
                                    .filter(
                                      (m) =>
                                        m.kind === 'environment' &&
                                        m.projectId === p.id &&
                                        !m.voidUntil,
                                    )
                                    .reduce((sum, m) => sum + (m.keys?.length ?? 0), 0),
                                })
                                setDelOpen(true)
                              }}
                            >
                              <Trash2 aria-hidden="true" />
                              Delete project
                            </ContextMenuItem>
                          </ContextMenuGroup>
                        </ContextMenuContent>
                      </ContextMenu>
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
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
      <AlertDialog open={delOpen} onOpenChange={setDelOpen}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            returnFocus(delReturn.current)
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle tone="danger" wrap>
              Delete {del?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Its environments and their <Figure value={delKeys} /> {unit(delKeys, 'key')} go with
              it. Its notes are kept. You can undo for 8 s.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() =>
                del && onNavigate(() => void remove(del.id, 'project', del.name ?? 'Project'))
              }
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
                <DropdownMenuItem onSelect={() => start({ kind: 'note' })}>
                  New note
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
                {NAV.map(({ id, label }) => (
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
