// The kind of an entry, told by shape, never by colour (DESIGN.md components.kind-mark, AC-12):
// the kind's lucide icon in ink on a small neutral label tile; with `tag`, the kind word in the
// narrow label face beside it, like a printed storage label.
import { Braces, FileText, KeyRound, UserRound } from 'lucide-react'

export type Kind = 'login' | 'environment' | 'note' | 'key'

const ICON = { login: UserRound, environment: Braces, note: FileText, key: KeyRound } as const
const WORD = { login: 'Login', environment: 'Env', note: 'Note', key: 'Key' } as const

export function KindMark({ kind, tag = false }: { kind: Kind; tag?: boolean }) {
  const Icon = ICON[kind]
  return (
    <span className={tag ? 'kmark kmark-tag' : 'kmark'} aria-hidden="true">
      <span className="kmark-tile">
        <Icon />
      </span>
      {tag ? <span className="kmark-word">{WORD[kind]}</span> : null}
    </span>
  )
}

export const kindOf = (m: { kind: string }, key?: string): Kind =>
  key ? 'key' : m.kind === 'login' ? 'login' : m.kind === 'environment' ? 'environment' : 'note'
