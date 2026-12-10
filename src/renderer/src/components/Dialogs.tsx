// "Discard changes?" (AC-33) and Keyboard shortcuts (AC-34).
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
import { Kbd } from '@/components/ui/kbd'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useEffect, useRef } from 'react'
import { useVaultStore } from '../stores/useVaultStore'

export function DiscardDialog() {
  const ask = useVaultStore((s) => s.discardAsk)
  const edit = useVaultStore((s) => s.edit)
  const items = useVaultStore((s) => s.items)
  const title =
    edit?.kind === 'paste'
      ? 'this paste'
      : edit && 'id' in edit && edit.id
        ? (items.find((m) => m.id === edit.id)?.title ??
          items.find((m) => m.id === edit.id)?.name ??
          'this entry')
        : 'this new entry'
  const close = () => useVaultStore.setState({ discardAsk: null })
  return (
    <AlertDialog open={ask !== null} onOpenChange={(o) => !o && close()}>
      <AlertDialogContent
        onCloseAutoFocus={(e) => {
          // Keep editing: return to the editor, never to the asking control (the header search would ask again).
          // Discard: the navigation that was waiting places focus itself.
          if (useVaultStore.getState().mode !== 'edit') return
          e.preventDefault()
          document
            .querySelector<HTMLElement>(
              ':is(main.editor, [data-slot="dialog-content"]) :is(input, textarea, [role="combobox"])',
            )
            ?.focus()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle tone="danger">Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>
            Your changes to {title} haven't been saved. Discarding them can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>Keep editing</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              const leave = ask
              useVaultStore.setState({ discardAsk: null, dirty: false })
              leave?.()
            }}
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const SHORTCUTS: [string[], string][] = [
  [['Ctrl', 'Shift', 'Space'], 'Open Stash and search from any app (global; rebind in Settings)'],
  [['Ctrl', 'K'], 'Search vault'],
  [['Ctrl', 'Shift', 'L'], 'Lock Stash now'],
  [['↑', '↓'], 'Move the selection'],
  [['Enter'], "Copy a login's password or a key's value; open an environment or note"],
  [['Space'], 'Reveal or hide a hidden value'],
  [['→'], 'Open the selected entry'],
  [['←'], 'Back to the list'],
  [['Esc'], 'Clear the search, go back from an entry, or close a dialog'],
  [['E'], 'Edit the open note'],
  [['?'], 'Show these shortcuts'],
]

export function ShortcutsDialog() {
  const open = useVaultStore((s) => s.helpOpen)
  // AC-34: Esc or Close returns focus to where it was, also when ? opened it from the keyboard.
  const returnTo = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (open) returnTo.current = document.activeElement as HTMLElement | null
  }, [open])
  return (
    <Dialog open={open} onOpenChange={(o) => useVaultStore.setState({ helpOpen: o })}>
      <DialogContent
        size="wide"
        onCloseAutoFocus={(e) => {
          if (returnTo.current?.isConnected) {
            e.preventDefault()
            returnTo.current.focus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Press ? anywhere outside a text field to open this list.
          </DialogDescription>
        </DialogHeader>
        <dl className="flex flex-col">
          {SHORTCUTS.map(([keys, what]) => (
            <div
              key={what}
              className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3 border-b py-2 text-sm last:border-b-0"
            >
              <dt className="flex flex-wrap items-center gap-1">
                {keys.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </dt>
              <dd className="text-muted-foreground">{what}</dd>
            </div>
          ))}
        </dl>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" autoFocus>
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
