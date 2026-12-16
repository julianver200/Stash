// The New control (DESIGN.md new-control): one named action per view, or a menu. It is an outline button, so the
// pane's own action is the one solid fill on screen (owner, 2026-12-01).
import { Folder, Plus } from 'lucide-react'
import { KindMark } from './KindMark'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useVaultStore, type EditTarget } from '../stores/useVaultStore'

/** The header shows New over editors too, so starting something new asks "Discard changes?" first (AC-33). */
function leaveThen(go: () => void) {
  useVaultStore.getState().guard(() => {
    if (useVaultStore.getState().mode === 'edit') useVaultStore.getState().endEdit()
    go()
  })
}

export function NewControl({ onNewProject }: { onNewProject: () => void }) {
  const view = useVaultStore((s) => s.view)
  const q = useVaultStore((s) => s.q)
  const projectId = useVaultStore((s) => s.projectId)
  const start = (t: EditTarget) => leaveThen(() => useVaultStore.getState().startEdit(t))
  const searching = q.trim() !== ''

  if (!searching && view === 'login') {
    return (
      <Button variant="outline" onClick={() => start({ kind: 'login' })}>
        <Plus aria-hidden="true" />
        New login
      </Button>
    )
  }
  if (!searching && view === 'project' && projectId) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" id="newBtn">
            <Plus aria-hidden="true" />
            New
          </Button>
        </DropdownMenuTrigger>
        {/* Radix items tint child svgs muted; the kind tile keeps its ink. */}
        <DropdownMenuContent className="[&_.kmark-tile_svg]:text-inherit!">
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => start({ kind: 'environment', projectId })}>
              <KindMark kind="environment" />
              Environment
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => start({ kind: 'note', projectId })}>
              <KindMark kind="note" />
              Note
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => start({ kind: 'paste', projectId })}>
              <KindMark kind="environment" />
              Paste .env
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" id="newBtn">
          <Plus aria-hidden="true" />
          New
        </Button>
      </DropdownMenuTrigger>
      {/* Radix items tint child svgs muted; the kind tile keeps its ink. */}
      <DropdownMenuContent className="[&_.kmark-tile_svg]:text-inherit!">
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={() => start({ kind: 'login' })}>
            <KindMark kind="login" />
            Login
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => leaveThen(onNewProject)}>
            {/* No project kind: the Folder sits on the same tile so the rows line up. */}
            <span className="kmark" aria-hidden="true">
              <span className="kmark-tile">
                <Folder />
              </span>
            </span>
            Project
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => start({ kind: 'paste' })}>
            <KindMark kind="environment" />
            Paste .env
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
