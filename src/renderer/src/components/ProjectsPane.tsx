// The Projects page: every project, pinned first, then A–Z. A row opens the project; right-click
// (or the row's menu key) pins, unpins, or deletes it. Environments live inside their project.
import { useRef, useState } from 'react'
import { FolderOpen, FolderPlus, Pin, PinOff, Trash2 } from 'lucide-react'
import { announce, api } from '../lib/api'
import { useNavClass } from '../hooks/use-entering'
import { returnFocus } from '../lib/focus'
import { unit } from '../lib/format'
import { useVaultStore } from '../stores/useVaultStore'
import { EmptyState } from './EmptyState'
import { Figure } from './Figure'
import { ClipPill } from './ListPane'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'

const isProd = (name?: string) => /^prod/i.test(name ?? '')

export function ProjectsPane({
  onNavigate,
  onNewProject,
}: {
  onNavigate: (go: () => void) => void
  onNewProject: () => void
}) {
  const items = useVaultStore((s) => s.items)
  const nav = useNavClass('projects')
  const setView = useVaultStore((s) => s.setView)
  const load = useVaultStore((s) => s.load)
  const remove = useVaultStore((s) => s.remove)
  // The alert keeps the last project while it animates closed, so the title never reads "Delete ?".
  // The key and note counts are snapshotted when Delete is chosen, so they hold while the project is removed.
  const [del, setDel] = useState<{
    id: string
    name?: string
    keys: number
    notes: number
  } | null>(null)
  const [delOpen, setDelOpen] = useState(false)
  const delKeys = del?.keys ?? 0
  const delNotes = del?.notes ?? 0
  // No trigger owns this alert (it opens from a context menu), so it returns focus itself.
  const delReturn = useRef<HTMLElement | null>(null)

  const projects = items
    .filter((m) => m.kind === 'project')
    .sort(
      (a, b) =>
        Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
        (a.name ?? '').localeCompare(b.name ?? '', 'en', { sensitivity: 'base' }),
    )
  const envsOf = (pid: string) =>
    items.filter((m) => m.kind === 'environment' && m.projectId === pid && !m.voidUntil)
  const notesOf = (pid: string) =>
    items.filter((m) => m.kind === 'note' && m.projectId === pid && !m.voidUntil)
  const keysIn = (envs: ReturnType<typeof envsOf>) =>
    envs.reduce((n, e) => n + (e.keys?.length ?? 0), 0)

  const togglePin = async (p: { id: string; name?: string; pinned?: boolean }) => {
    const r = await api.projectSave({ id: p.id, name: p.name ?? '', pinned: !p.pinned })
    if (r.ok) {
      await load()
      announce(`${p.name} ${p.pinned ? 'unpinned' : 'pinned'}.`)
    }
  }

  return (
    <main className={nav ? `pane ${nav}` : 'pane'} aria-label="Projects">
      <div className="phead vhead">
        <div className="dh vh">
          <h1>Projects</h1>
          {projects.length ? (
            <span className="vcount">
              <Figure size="head" value={projects.length} />
              <span className="sr"> {unit(projects.length, 'project')}</span>
            </span>
          ) : null}
        </div>
        <p className="vsub">Pinned first. Right-click a project to pin or delete it.</p>
      </div>
      <div className="plist">
        {projects.length === 0 ? (
          <EmptyState
            icon={FolderOpen}
            title="No projects yet."
            description="A project groups one codebase's environments: dev, staging, and prod."
          >
            <Button variant="default" onClick={onNewProject}>
              <FolderPlus aria-hidden="true" />
              New project
            </Button>
          </EmptyState>
        ) : (
          <ul className={nav ? 'entering' : undefined} aria-label="Projects">
            {projects.map((p) => {
              const envs = envsOf(p.id)
              const notes = notesOf(p.id)
              const keys = keysIn(envs)
              // Every project starts with a prod environment; the tag marks one whose prod holds keys.
              const prod = keysIn(envs.filter((e) => isProd(e.name))) > 0
              return (
                <li key={p.id}>
                  <ContextMenu>
                    <ContextMenuTrigger asChild>
                      <button
                        type="button"
                        className="prow w-full text-left"
                        onClick={() => onNavigate(() => setView('project', p.id))}
                        onContextMenu={(e) => {
                          delReturn.current = e.currentTarget
                        }}
                      >
                        {p.pinned ? (
                          <Pin
                            aria-label="Pinned"
                            className="pin size-4 justify-self-center text-(--color-accent)"
                          />
                        ) : (
                          <FolderOpen
                            aria-hidden="true"
                            className="size-4 justify-self-center text-muted-foreground"
                          />
                        )}
                        <span className="tt">
                          <span className="t">{p.name}</span>
                        </span>
                        <span className="meta">
                          <Figure value={envs.length} /> {unit(envs.length, 'environment')} ·{' '}
                          <Figure value={keys} /> {unit(keys, 'key')}
                          {notes.length > 0 ? (
                            <>
                              {' '}
                              · <Figure value={notes.length} /> {unit(notes.length, 'note')}
                            </>
                          ) : null}
                        </span>
                        <span>{prod ? <Badge variant="env-prod">prod</Badge> : null}</span>
                        <span />
                      </button>
                    </ContextMenuTrigger>
                    <ContextMenuContent>
                      <ContextMenuGroup>
                        <ContextMenuItem onSelect={() => void togglePin(p)}>
                          {p.pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
                          {p.pinned ? 'Unpin' : 'Pin'}
                        </ContextMenuItem>
                      </ContextMenuGroup>
                      <ContextMenuSeparator />
                      <ContextMenuGroup>
                        <ContextMenuItem
                          variant="destructive"
                          onSelect={() => {
                            setDel({ id: p.id, name: p.name, keys, notes: notes.length })
                            setDelOpen(true)
                          }}
                        >
                          <Trash2 aria-hidden="true" />
                          Delete project
                        </ContextMenuItem>
                      </ContextMenuGroup>
                    </ContextMenuContent>
                  </ContextMenu>
                </li>
              )
            })}
          </ul>
        )}
      </div>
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
              {delNotes > 0 ? (
                <>
                  Its environments, their <Figure value={delKeys} /> {unit(delKeys, 'key')}, and{' '}
                  <Figure value={delNotes} /> {unit(delNotes, 'note')} go with it. You can undo for
                  8 s.
                </>
              ) : (
                <>
                  Its environments and their <Figure value={delKeys} /> {unit(delKeys, 'key')} go
                  with it. You can undo for 8 s.
                </>
              )}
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
      <ClipPill />
    </main>
  )
}
