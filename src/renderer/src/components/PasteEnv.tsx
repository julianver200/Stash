// Paste .env (PRD AC-10, P1-3; DESIGN.md env-paste-preview). The renderer sends the text to main
// and gets back KEY names and warnings only; values are parsed and saved in main.
import { Crumbs } from './AppHeader'
import { EditorFooter } from './EditorFooter'
import { ProjectDialog } from './Editors'
import { EmptyState } from './EmptyState'
import { Figure } from './Figure'
import { AlertTriangle, FolderOpen, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { announce, api } from '../lib/api'
import { plural, unit } from '../lib/format'
import { useVaultStore } from '../stores/useVaultStore'
import { errorCopy, focusFirstInvalid, useSubmit } from '../lib/useSubmit'
import { describedBy, escCancels } from '../lib/fields'
import { FormError } from './FormError'

type Preview = {
  /** The exact text this preview describes; Save sends only this text. */
  text: string
  keys: string[]
  count: number
  warnings: {
    line: number
    code: 'DUPLICATE' | 'UNPARSABLE' | 'INVALID_KEY' | 'VALUE_TOO_LARGE'
    otherLine?: number
  }[]
}

/** The paste limit (src/shared/ipc/schemas.ts `PasteText`): longer text is refused as INVALID_INPUT. */
const PASTE_MAX = 1_048_576
const TOO_LARGE = "That's too large to import. Paste up to 1 MiB or 5,000 lines."
/** A preview that failed for another reason; the text itself could not be read (copy for owner review). */
const PREVIEW_COPY = {
  INVALID_INPUT:
    "Stash couldn't read this as a .env file. Check it's KEY=value lines, then paste it again.",
}

const WARN: Record<
  Preview['warnings'][number]['code'],
  (w: Preview['warnings'][number]) => string
> = {
  DUPLICATE: (w) =>
    `Line ${w.line} repeats a key from line ${w.otherLine}. The later value is kept.`,
  UNPARSABLE: (w) => `Line ${w.line} isn't a KEY=value pair. It won't be saved.`,
  INVALID_KEY: (w) => `Line ${w.line} has a key name Stash can't use. It won't be saved.`,
  VALUE_TOO_LARGE: (w) => `Line ${w.line} has a value over 64 KiB. It won't be saved.`,
}

export function PasteEnv({ envId, projectId }: { envId?: string; projectId?: string }) {
  const { items, endEdit, load, setDirty, guard } = useVaultStore()
  const projects = useMemo(
    () =>
      items
        .filter((m) => m.kind === 'project')
        .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')),
    [items],
  )
  const startEnv = items.find((m) => m.id === envId)
  const [pid, setPid] = useState(projectId ?? startEnv?.projectId ?? projects[0]?.id ?? '')
  const envs = items.filter((m) => m.kind === 'environment' && m.projectId === pid)
  const [eid, setEid] = useState(envId ?? '')
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [tooLarge, setTooLarge] = useState(false)
  const { busy, error, setError, run, fail } = useSubmit()
  const root = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!envs.some((e) => e.id === eid)) {
      setEid(envs.find((e) => e.name === 'dev')?.id ?? envs[0]?.id ?? '')
    }
  }, [envs, eid])
  useEffect(() => setDirty(text.trim() !== ''), [text, setDirty])

  useEffect(() => {
    if (!text.trim()) {
      setPreview(null)
      setTooLarge(false)
      setError(null)
      return
    }
    let live = true
    const sent = text
    const t = window.setTimeout(() => {
      void api.envPastePreview({ text: sent }).then((r) => {
        if (!live) return
        if (r.ok) {
          setPreview({ text: sent, ...r.data })
          setTooLarge(false)
          setError(null)
        } else if (
          r.code === 'FILE_TOO_LARGE' ||
          (r.code === 'INVALID_INPUT' && sent.length > PASTE_MAX)
        ) {
          // Main refuses text over 1 MiB as INVALID_INPUT before parsing, and over 5,000 lines as too large.
          setPreview(null)
          setTooLarge(true)
          setError(null)
        } else {
          // Any other failure is the form's (#15): the last preview stays (Save is off until it matches).
          setTooLarge(false)
          setError(errorCopy(r.code, PREVIEW_COPY))
        }
      })
    }, 150)
    return () => {
      live = false
      window.clearTimeout(t)
    }
  }, [text, setError])

  async function save() {
    // Only the previewed text is ever imported (Stage 4 review): no text the user never saw.
    if (!eid || !preview?.count || preview.text !== text) return
    const sent = preview.text
    const r = await run(() => api.envImportPaste({ id: eid, text: sent }))
    if (!r) return
    if (!r.ok) {
      flushSync(() =>
        fail(r, {
          FILE_TOO_LARGE: TOO_LARGE,
        }),
      )
      focusFirstInvalid(root.current)
      return
    }
    setText('')
    await load()
    announce(`${plural(r.data.saved, 'key')} saved.`)
    endEdit(eid)
  }

  const [newProject, setNewProject] = useState(false)
  const target = envs.find((e) => e.id === eid)
  const hint = !preview && !tooLarge
  return (
    // Esc cancels from anywhere in the editor, unless a save is running (#26).
    <main
      ref={root}
      className="detail editor"
      aria-label="Paste .env"
      onKeyDown={escCancels(() => !busy && guard(() => endEdit()))}
    >
      <div className="phead">
        <Crumbs />
        <div className="dh">
          <h1>Paste .env</h1>
        </div>
      </div>
      <div className="body edbody pastebody">
        {projects.length === 0 ? (
          <EmptyState
            icon={FolderOpen}
            title="Create a project first."
            description="A .env is pasted into one of a project's environments."
          >
            <Button variant="default" onClick={() => setNewProject(true)}>
              <Plus aria-hidden="true" />
              New project
            </Button>
            <Button variant="ghost" onClick={() => guard(() => endEdit())}>
              Cancel
            </Button>
          </EmptyState>
        ) : (
          <>
            <div className="row two">
              <div className="fieldset">
                <label htmlFor="pproj" className="flabel">
                  Project
                </label>
                <Select value={pid} onValueChange={setPid}>
                  <SelectTrigger id="pproj">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              <div className="fieldset">
                <label htmlFor="penv" className="flabel">
                  Environment
                </label>
                <Select value={eid} onValueChange={setEid} disabled={envs.length === 0}>
                  <SelectTrigger id="penv">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {envs.map((e) => (
                        <SelectItem key={e.id} value={e.id}>
                          {e.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="paste">
              <div className="fieldset">
                <label htmlFor="ptext" className="flabel">
                  .env contents
                </label>
                <textarea
                  id="ptext"
                  className="ed mono"
                  placeholder="API_KEY=…"
                  spellCheck={false}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  aria-describedby={describedBy(
                    (tooLarge || preview) && 'pstate',
                    hint && 'phint',
                    error && 'perr',
                  )}
                />
                <FormError message={error} id="perr" />
                <EditorFooter
                  lead={
                    hint ? (
                      <p className="meta" id="phint">
                        Paste a .env file to see its keys.
                      </p>
                    ) : null
                  }
                >
                  <Button variant="ghost" disabled={busy} onClick={() => guard(() => endEdit())}>
                    Cancel
                  </Button>
                  <Button
                    variant="default"
                    disabled={busy || !eid || !preview?.count || preview.text !== text}
                    onClick={() => void save()}
                  >
                    {busy ? 'Saving…' : 'Save'}
                  </Button>
                </EditorFooter>
              </div>
              <div className="ppreview" aria-live="polite" id="pstate">
                {tooLarge ? (
                  <p className="errt">{TOO_LARGE}</p>
                ) : !preview ? null : (
                  <>
                    {preview.warnings.map((w) => (
                      <div className="notice" key={`${w.line}-${w.code}`}>
                        <AlertTriangle className="i" aria-hidden="true" />
                        <span>{WARN[w.code](w)}</span>
                      </div>
                    ))}
                    {preview.count === 0 ? (
                      <p className="meta">No keys to save.</p>
                    ) : (
                      <>
                        <p className="meta">
                          <Figure value={preview.count} size="head" /> {unit(preview.count, 'key')}{' '}
                          to save into{' '}
                          {target
                            ? `${projects.find((p) => p.id === pid)?.name} · ${target.name}`
                            : 'this environment'}
                          . Values stay hidden.
                        </p>
                        <ul className="pkeys" aria-label="Keys to save">
                          {preview.keys.map((k) => (
                            <li key={k}>
                              <span className="k mono">{k}</span>
                              <span className="frost" aria-hidden="true" />
                              <span className="sr">Hidden value.</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
      <ProjectDialog open={newProject} onOpenChange={setNewProject} onCreated={setPid} />
    </main>
  )
}
