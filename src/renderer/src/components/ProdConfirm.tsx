// AC-30: Copy as .env on a prod environment asks first (copy deck "Copy prod as .env").
import { useState } from 'react'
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
import { useVaultStore } from '../stores/useVaultStore'
import { unit } from '../lib/format'
import { EnvTag } from './EnvTag'
import { Figure } from './Figure'

export function ProdConfirm() {
  const pc = useVaultStore((s) => s.prodConfirm)
  const copyEnv = useVaultStore((s) => s.copyEnv)
  // Keep the last request while the dialog animates closed, so the title never loses its count.
  const [last, setLast] = useState(pc)
  if (pc && pc !== last) setLast(pc)
  const shown = pc ?? last
  const envName = useVaultStore((s) => s.items.find((m) => m.id === shown?.id)?.name) ?? 'prod'
  const n = shown?.keyCount ?? 0
  const close = () => useVaultStore.setState({ prodConfirm: null })
  return (
    <AlertDialog open={pc !== null} onOpenChange={(o) => !o && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle wrap>
            <EnvTag name={envName} /> Copy <Figure value={n} /> prod {unit(n, 'secret')} to the
            clipboard?
          </AlertDialogTitle>
          <AlertDialogDescription>
            <b>{shown?.label}</b> as a .env block. The clipboard clears in <Figure value={30} /> s.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => pc && void copyEnv(pc.id, pc.label, pc.tag, true)}>
            Copy
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
