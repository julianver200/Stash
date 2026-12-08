// Editors (DESIGN.md login-editor, env-editor, note-editor, input.secret; PRD AC-32, AC-45).
// A stored secret is never loaded: the field is empty with 'Hidden · type to replace'; Reveal
// fetches it; only fields the user typed in are sent, so an untouched secret never leaves main.
import { Crumbs } from './AppHeader'
import { FileText, Plus, Trash2 } from 'lucide-react'
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { flushSync } from 'react-dom'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { TextField as BaseField } from '@/components/TextField'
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
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { REVEAL_SECONDS } from '../stores/useVaultStore'
import { Markdown } from './Markdown'
import { EditorFooter } from './EditorFooter'
import { EmptyState } from './EmptyState'
import { KindMark, type Kind } from './KindMark'
import { PasteEnv } from './PasteEnv'
import { announce, api } from '../lib/api'
import { ERROR_COPY, showErrors, useSubmit } from '../lib/useSubmit'
import { FormError } from './FormError'
import { describedBy, escCancels, GEN_MAX, GEN_MIN, parseGenLength, TITLE_MAX } from '../lib/fields'
import { useVaultStore, type EditTarget } from '../stores/useVaultStore'

const HIDDEN = 'Hidden · type to replace'
const NO_PROJECT = 'none'

interface Secret {
  value: string
  touched: boolean
}

function SecretInput({
  label,
  id,
  field,
  keyName,
  existing,
  value,
  onChange,
  multiline,
  hideLabel,
  placeholder,
}: {
  label: string
  id?: string
  field: string
  keyName?: string
  existing: boolean
  value: Secret
  onChange: (v: Secret) => void
  multiline?: boolean
  hideLabel?: boolean
  placeholder?: string
}) {
  const auto = useId()
  const inputId = `${auto}-in`
  // A revealed stored value hides again after 12 s unless the user starts editing it.
  const revealedUntouched = !value.touched && value.value !== ''
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  useEffect(() => {
    if (!revealedUntouched) return
    const t = window.setTimeout(
      () => onChangeRef.current({ value: '', touched: false }),
      REVEAL_SECONDS * 1000,
    )
    return () => window.clearTimeout(t)
  }, [revealedUntouched])
  async function reveal() {
    if (!id) return
    const r = await api.entryReveal({ id, field: field as never, key: keyName })
    if (r.ok) onChange({ value: r.data.value, touched: false })
    // A failed reveal leaves the field as it was, so say why (#12).
    else
      announce(
        r.code === 'RATE_LIMITED' ? ERROR_COPY.RATE_LIMITED! : "Couldn't reveal it. Try again.",
      )
  }
  const common = {
    id: inputId,
    className: multiline ? 'in ta mono' : 'in mono',
    value: value.value,
    placeholder: existing && !value.touched && value.value === '' ? HIDDEN : (placeholder ?? ''),
    autoComplete: 'off',
    spellCheck: false,
    onChange: (e: { target: { value: string } }) =>
      onChange({ value: e.target.value, touched: true }),
  }
  return (
    <div className="fieldset">
      <label htmlFor={inputId} className={hideLabel ? 'sr' : 'flabel'}>
        {label}
      </label>
      <div className="secrow">
        {multiline ? <textarea {...common} rows={4} /> : <input {...common} type="text" />}
        {existing && !value.touched && value.value === '' ? (
          <Button variant="ghost" size="sm" onClick={() => void reveal()}>
            Reveal
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** The editors' text field: the shared labelled field (components/TextField) with a string setter. */
function TextField({
  label,
  value,
  onChange,
  error,
  autoFocus,
  placeholder,
  maxLength,
  inputRef,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string | null
  autoFocus?: boolean
  placeholder?: string
  maxLength?: number
  inputRef?: Ref<HTMLInputElement>
}) {
  return (
    <BaseField
      label={label}
      value={value}
      error={error}
      autoFocus={autoFocus}
      placeholder={placeholder}
      maxLength={maxLength}
      ref={inputRef}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

/** Login and environment editors open in a right sheet over the list or detail (owner, 2026-12-01);
 *  the note editor and Paste .env need width, so they keep the full pane. */
export const inSheet = (t: EditTarget): boolean => t.kind === 'login' || t.kind === 'environment'

/** After a sheet closes: keep focus that the closing action placed (Ctrl+K puts it in the search);
 *  else return it to the opener if it is still on screen; else to the view's list or first head control. */
function restoreFocus(opener: HTMLElement | null) {
  window.setTimeout(() => {
    const now = document.activeElement
    if (now && now !== document.body) return
    if (opener?.isConnected) return opener.focus()
    document.querySelector<HTMLElement>('#results, main .phead :is(button, a, input)')?.focus()
  }, 0)
}

function EditorShell({
  title,
  kind,
  description,
  onSave,
  saveDisabled,
  sheet,
  busy,
  error,
  errorAction,
  formRef,
  children,
}: {
  title: string
  kind: Kind
  /** The sheet's one-line description under its title. */
  description?: string
  onSave: () => void
  saveDisabled?: boolean
  sheet?: boolean
  /** A save is running: Save shows progress, and Cancel, Esc, and outside-click do nothing (AC-14). */
  busy: boolean
  /** The form-level error: a failure that is not one field's fault (#7). */
  error: string | null
  errorAction?: ReactNode
  formRef: RefObject<HTMLFormElement | null>
  children: ReactNode
}) {
  const endEdit = useVaultStore((s) => s.endEdit)
  const guard = useVaultStore((s) => s.guard)
  const cancel = () => {
    if (!busy) guard(() => endEdit())
  }
  const formError = <FormError message={error} action={errorAction} />
  const [opener] = useState(() => document.activeElement as HTMLElement | null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSave()
  }
  if (sheet) {
    // Radix owns Esc and outside clicks here; both route through guard, so unsaved edits ask first (AC-33).
    return (
      <Sheet open onOpenChange={(o) => !o && cancel()}>
        <SheetContent
          side="right"
          {...(description ? {} : { 'aria-describedby': undefined })}
          // The auto-lock bar floats above the sheet; pressing Keep unlocked must not close it.
          onInteractOutside={(e) => {
            if ((e.target as Element | null)?.closest?.('.autolock')) e.preventDefault()
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            restoreFocus(opener)
          }}
        >
          <form ref={formRef} className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
            <SheetHeader>
              <div className="shead">
                <KindMark kind={kind} tag />
                <SheetTitle>{title}</SheetTitle>
              </div>
              {description ? (
                <SheetDescription className="truncate" title={description}>
                  {description}
                </SheetDescription>
              ) : null}
            </SheetHeader>
            <div className="body edbody min-h-0 flex-1 overflow-auto">
              {children}
              {formError}
            </div>
            {/* Stacked, full width: the primary action first, Cancel (ghost) as the one exit under it */}
            <SheetFooter>
              <Button
                type="submit"
                variant="default"
                className="w-full"
                disabled={saveDisabled || busy}
              >
                {busy ? 'Saving…' : 'Save'}
              </Button>
              <Button variant="ghost" className="w-full" disabled={busy} onClick={cancel}>
                Cancel
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    )
  }
  return (
    // Esc cancels from anywhere in the editor region, not only the form (#26); an open Select or
    // dialog handles its own Esc first and marks it handled, so this sees only an unhandled Esc.
    <main className="detail editor" aria-label={title} onKeyDown={escCancels(cancel)}>
      <form ref={formRef} className="edform" onSubmit={submit}>
        <div className="phead">
          <Crumbs />
          <div className="dh">
            <h1 title={title}>{title}</h1>
          </div>
        </div>
        <div className="body edbody">
          {children}
          {formError}
          <EditorFooter>
            <Button variant="ghost" disabled={busy} onClick={cancel}>
              Cancel
            </Button>
            <Button type="submit" variant="default" disabled={saveDisabled || busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </EditorFooter>
        </div>
      </form>
    </main>
  )
}

const blank: Secret = { value: '', touched: false }

export function Editor({ target }: { target: EditTarget }) {
  if (target.kind === 'login') return <LoginEditor id={target.id} />
  if (target.kind === 'environment')
    return <EnvEditor id={target.id} projectId={target.projectId} />
  if (target.kind === 'paste') return <PasteEnv envId={target.envId} projectId={target.projectId} />
  return <NoteEditor id={target.id} projectId={target.projectId} />
}

function LoginEditor({ id }: { id?: string }) {
  const { items, setDirty, endEdit, load } = useVaultStore()
  const m = items.find((x) => x.id === id)
  const [title, setTitle] = useState(m?.title ?? '')
  const [username, setUsername] = useState(m?.username ?? '')
  const [url, setUrl] = useState(m?.url ?? '')
  const [password, setPassword] = useState<Secret>(blank)
  const [notes, setNotes] = useState<Secret>(blank)
  const [totp, setTotp] = useState('')
  const [removeTotp, setRemoveTotp] = useState(false)
  const [totpErr, setTotpErr] = useState<string | null>(null)
  const [gen, setGen] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const { busy, error, run, fail } = useSubmit()
  const form = useRef<HTMLFormElement>(null)
  const dirty =
    title !== (m?.title ?? '') ||
    username !== (m?.username ?? '') ||
    url !== (m?.url ?? '') ||
    password.touched ||
    notes.touched ||
    totp !== '' ||
    removeTotp
  useEffect(() => setDirty(dirty), [dirty, setDirty])

  async function save() {
    if (!title.trim()) return showErrors(form.current, () => setErr('Name the login.'))
    setErr(null)
    const r = await run(async () => {
      const r = await api.loginSave({
        ...(id ? { id } : {}),
        title: title.trim(),
        // Stray spaces around a pasted username or URL are never meant (#30).
        username: username.trim(),
        url: url.trim(),
        ...(password.touched ? { password: password.value } : {}),
        ...(notes.touched ? { notes: notes.value } : {}),
        ...(totp.trim() ? { totp: { uri: totp.trim() } } : removeTotp ? { totp: null } : {}),
      })
      if (r.ok) await load()
      return r
    })
    if (!r) return
    if (!r.ok) {
      // A bad 2FA secret is that field's fault; any other failure is the form's (#7).
      return showErrors(form.current, () =>
        r.code === 'INVALID_INPUT' && totp.trim() ? setTotpErr('Not a valid 2FA secret') : fail(r),
      )
    }
    announce('Login saved.')
    endEdit(r.data.id)
  }

  return (
    <EditorShell
      title={id ? `Edit ${m?.title ?? 'login'}` : 'New login'}
      kind="login"
      description="Only the title is required."
      onSave={() => void save()}
      sheet
      busy={busy}
      error={error}
      formRef={form}
    >
      <TextField
        label="Title"
        placeholder="e.g. GitHub"
        value={title}
        onChange={setTitle}
        error={err}
        maxLength={TITLE_MAX}
        autoFocus
      />
      <TextField
        label="Username"
        placeholder="name@example.com"
        value={username}
        onChange={setUsername}
      />
      <SecretInput
        label="Password"
        placeholder="Type or generate a password"
        id={id}
        field="password"
        existing={Boolean(id)}
        value={password}
        onChange={setPassword}
      />
      <div>
        <Button variant="ghost" size="sm" aria-expanded={gen} onClick={() => setGen(!gen)}>
          Generate password
        </Button>
      </div>
      {gen ? (
        <GeneratorPanel
          onUse={(v) => {
            setPassword({ value: v, touched: true })
            setGen(false)
          }}
        />
      ) : null}
      <TextField label="Website" placeholder="https://example.com" value={url} onChange={setUrl} />
      <div className="fieldset">
        <label htmlFor="totpin" className="flabel">
          2FA secret
        </label>
        <div className="secrow">
          <input
            id="totpin"
            className={`in mono${totpErr ? ' err' : ''}`}
            value={totp}
            autoComplete="off"
            spellCheck={false}
            placeholder={
              m?.hasTotp && !removeTotp
                ? '2FA is set · type to replace'
                : 'Base32 secret or otpauth:// link'
            }
            aria-invalid={totpErr ? true : undefined}
            aria-describedby={totpErr ? 'totperr totphelp' : 'totphelp'}
            onChange={(e) => {
              setTotp(e.target.value)
              setTotpErr(null)
            }}
          />
          {m?.hasTotp && !removeTotp ? (
            <Button variant="ghost" size="sm" onClick={() => setRemoveTotp(true)}>
              Remove 2FA
            </Button>
          ) : null}
        </div>
        {totpErr ? (
          <span className="errt" id="totperr">
            {totpErr}
          </span>
        ) : null}
        <span className="meta" id="totphelp">
          Storing the 2FA secret here means anyone who opens this vault has both factors.
        </span>
      </div>
      <SecretInput
        label="Notes"
        placeholder="Recovery hints, PINs, anything else"
        id={id}
        field="notes"
        existing={Boolean(id)}
        value={notes}
        onChange={setNotes}
        multiline
      />
    </EditorShell>
  )
}

interface EnvRow {
  key: string
  orig?: string
  value: Secret
}

function EnvEditor({ id, projectId }: { id?: string; projectId?: string }) {
  const { items, setDirty, endEdit, load } = useVaultStore()
  const m = items.find((x) => x.id === id)
  const projects = items.filter((x) => x.kind === 'project')
  const [pid, setPid] = useState(projectId ?? m?.projectId ?? projects[0]?.id ?? '')
  const [name, setName] = useState(m?.name ?? '')
  const [rows, setRows] = useState<EnvRow[]>(() =>
    (m?.keys ?? []).map((k) => ({ key: k, orig: k, value: blank })),
  )
  const [nameErr, setNameErr] = useState<string | null>(null)
  // Each bad KEY row carries its own error, named after the key (#9).
  const [rowErrs, setRowErrs] = useState<Record<number, string>>({})
  const { busy, error, run, fail } = useSubmit()
  const form = useRef<HTMLFormElement>(null)
  const dirty =
    name !== (m?.name ?? '') ||
    rows.length !== (m?.keys?.length ?? 0) ||
    rows.some((r, i) => r.key !== m?.keys?.[i] || r.value.touched)
  useEffect(() => setDirty(dirty), [dirty, setDirty])
  const project = projects.find((p) => p.id === pid)

  /** The error for each bad KEY row, by index; empty when every row can be saved. */
  function checkRows(): Record<number, string> {
    const errs: Record<number, string> = {}
    const seen = new Set<string>()
    rows.forEach((row, i) => {
      const k = row.key.trim()
      if (!k) errs[i] = `Key ${i + 1} needs a name.`
      else if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,255}$/.test(k))
        errs[i] =
          `${k} isn't a valid key. Start with a letter or _, then use letters, digits, _ . or -.`
      else if (seen.has(k)) errs[i] = `${k} is already in this environment.`
      else if (row.orig && row.orig !== k && !row.value.touched)
        errs[i] = `${k} was renamed from ${row.orig}, so type its value again.`
      seen.add(k)
    })
    return errs
  }

  async function save() {
    let nErr: string | null = null
    if (!pid) nErr = 'Create a project first.'
    else if (!name.trim()) nErr = 'Name the environment.'
    else if (name.trim().length > 64) nErr = 'Use 64 characters or fewer.'
    const rErrs = checkRows()
    if (nErr || Object.keys(rErrs).length) {
      return showErrors(form.current, () => {
        setNameErr(nErr)
        setRowErrs(rErrs)
      })
    }
    setNameErr(null)
    setRowErrs({})
    const r = await run(async () => {
      const r = await api.envSave({
        ...(id ? { id } : {}),
        projectId: pid,
        name: name.trim(),
        rows: rows.map((row) => {
          const key = row.key.trim()
          // Untouched and not renamed: omit the value so the stored one is kept (AC-32).
          if (!row.value.touched && row.orig === key) return { key }
          return { key, value: row.value.value }
        }),
      })
      if (r.ok) await load()
      return r
    })
    if (!r) return
    if (!r.ok) {
      // A taken name is the name field's fault; any other failure is the form's (#7).
      return showErrors(form.current, () =>
        r.code === 'NAME_TAKEN'
          ? setNameErr(`This project already has an environment named ${name.trim()}.`)
          : fail(r),
      )
    }
    announce('Environment saved.')
    endEdit(r.data.id)
  }

  return (
    <EditorShell
      title={id ? 'Edit environment' : 'New environment'}
      kind="environment"
      description={
        id
          ? [project?.name, m?.name].filter(Boolean).join(' · ') || undefined
          : 'Name it, then add its keys.'
      }
      onSave={() => void save()}
      sheet
      busy={busy}
      error={error}
      formRef={form}
    >
      {!id && !projectId ? (
        <div className="fieldset">
          <label htmlFor="envproj" className="flabel">
            Project
          </label>
          <Select value={pid} onValueChange={setPid} disabled={projects.length === 0}>
            <SelectTrigger id="envproj">
              <SelectValue placeholder="Create a project first" />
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
      ) : null}
      <TextField
        label="Environment name"
        placeholder="e.g. staging"
        value={name}
        onChange={setName}
        error={nameErr}
        autoFocus
      />
      <div className="envrows" role="group" aria-label="Keys">
        {rows.length ? (
          <div className="envrow envhead" aria-hidden="true">
            <span className="flabel">Key</span>
            <span className="flabel">Value</span>
          </div>
        ) : null}
        {rows.map((row, i) => (
          <div className="envrow" key={i}>
            <div className="fieldset">
              <label className="sr" htmlFor={`k-${i}`}>
                Key {i + 1}
              </label>
              <input
                id={`k-${i}`}
                className={`in mono${rowErrs[i] ? ' err' : ''}`}
                value={row.key}
                placeholder="KEY_NAME"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={rowErrs[i] ? true : undefined}
                aria-describedby={rowErrs[i] ? `k-${i}-err` : undefined}
                onChange={(e) => {
                  setRows(rows.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)))
                  if (rowErrs[i])
                    setRowErrs((errs) => {
                      const next = { ...errs }
                      delete next[i]
                      return next
                    })
                }}
              />
              {rowErrs[i] ? (
                <span className="errt" id={`k-${i}-err`}>
                  {rowErrs[i]}
                </span>
              ) : null}
            </div>
            <SecretInput
              label={`Value of ${row.key || `key ${i + 1}`}`}
              hideLabel
              placeholder="value"
              id={row.orig ? id : undefined}
              field="value"
              keyName={row.orig}
              existing={Boolean(row.orig)}
              value={row.value}
              onChange={(v) => setRows(rows.map((r, j) => (j === i ? { ...r, value: v } : r)))}
            />
            <button
              type="button"
              className="eye"
              aria-label={`Remove ${row.key || `key ${i + 1}`}`}
              onClick={() => {
                setRows(rows.filter((_, j) => j !== i))
                // Errors are kept by row index, which a removal shifts; the next Save checks again.
                setRowErrs({})
              }}
            >
              <Trash2 className="i" aria-hidden="true" />
            </button>
          </div>
        ))}
        <div>
          <Button
            variant="ghost"
            onClick={() => setRows([...rows, { key: '', value: { value: '', touched: true } }])}
          >
            <Plus aria-hidden="true" />
            Add key
          </Button>
        </div>
      </div>
    </EditorShell>
  )
}

function NoteEditor({ id, projectId }: { id?: string; projectId?: string }) {
  const { items, setDirty, endEdit, load } = useVaultStore()
  const m = items.find((x) => x.id === id)
  const projects = items.filter((x) => x.kind === 'project')
  const [title, setTitle] = useState(m?.title ?? '')
  const [pid, setPid] = useState(projectId ?? m?.projectId ?? '')
  const [body, setBody] = useState('')
  const [orig, setOrig] = useState<string | null>(id ? null : '')
  const [err, setErr] = useState<string | null>(null)
  // The body reveal's failure is the form's, not the title's (#8); Try again bumps `tries`.
  const [revealErr, setRevealErr] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  const { busy, error, run, fail } = useSubmit()
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (!id) return
    let live = true
    setRevealErr(null)
    // Opening a note for editing is an explicit reveal of its body. If that fails, Save stays
    // disabled: saving over a body the user never saw would replace it.
    void api.entryReveal({ id, field: 'body' }).then((r) => {
      if (!live) return
      if (!r.ok) {
        setRevealErr(
          r.code === 'RATE_LIMITED'
            ? ERROR_COPY.RATE_LIMITED!
            : "This note's text couldn't be opened, so it can't be saved yet. Try again.",
        )
        return
      }
      setBody(r.data.value)
      setOrig(r.data.value)
    })
    return () => {
      live = false
    }
  }, [id, tries])
  const dirty =
    title !== (m?.title ?? '') || pid !== (m?.projectId ?? '') || (orig !== null && body !== orig)
  useEffect(() => setDirty(dirty), [dirty, setDirty])

  async function save() {
    if (!title.trim()) return showErrors(form.current, () => setErr('Name the note.'))
    setErr(null)
    const r = await run(async () => {
      const r = await api.noteSave({
        ...(id ? { id } : {}),
        title: title.trim(),
        projectId: pid || null,
        ...(orig === null || body !== orig ? { body } : {}),
      })
      if (r.ok) await load()
      return r
    })
    if (!r) return
    if (!r.ok) return showErrors(form.current, () => fail(r))
    announce('Note saved.')
    endEdit(r.data.id)
  }

  return (
    <EditorShell
      title={id ? `Edit ${m?.title ?? 'note'}` : 'New note'}
      kind="note"
      onSave={() => void save()}
      saveDisabled={orig === null}
      busy={busy}
      error={error ?? revealErr}
      errorAction={
        !error && revealErr ? (
          <Button size="sm" variant="outline" onClick={() => setTries((t) => t + 1)}>
            Try again
          </Button>
        ) : null
      }
      formRef={form}
    >
      <div className="nmetarow">
        <TextField
          label="Title"
          placeholder="e.g. Server runbook"
          value={title}
          onChange={setTitle}
          error={err}
          maxLength={TITLE_MAX}
          autoFocus
        />
        <div className="fieldset">
          <label htmlFor="nproj" className="flabel">
            Project
          </label>
          {/* A Select item can't hold '': "None" is the sentinel 'none', and pid stays '' for it. */}
          <Select
            value={pid || NO_PROJECT}
            onValueChange={(v) => setPid(v === NO_PROJECT ? '' : v)}
          >
            <SelectTrigger id="nproj">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value={NO_PROJECT}>None</SelectItem>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>
      <Tabs defaultValue="edit" className="min-h-0 flex-1 gap-3">
        <TabsList aria-label="Note">
          <TabsTrigger value="edit">Edit</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
        </TabsList>
        <TabsContent value="edit" className="fieldset min-h-0">
          <label htmlFor="ed" className="flabel">
            Note body
          </label>
          <textarea
            id="ed"
            className="ed"
            placeholder="Write in Markdown…"
            value={body}
            spellCheck={false}
            onChange={(e) => setBody(e.target.value)}
          />
        </TabsContent>
        <TabsContent value="preview">
          {body.trim() ? (
            <Markdown noteId={id ?? 'new'} body={body} />
          ) : (
            <EmptyState
              icon={FileText}
              title="Nothing to preview yet."
              description="Write the note in Edit to see it here."
            />
          )}
        </TabsContent>
      </Tabs>
    </EditorShell>
  )
}

/** DESIGN.md project-dialog; AC-45 NAME_TAKEN; a new project opens with dev, staging, and prod. */
export function ProjectDialog({
  open,
  onOpenChange,
  onCreated,
  description,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  /** Why the dialog opened, when something else asked for it (e.g. Paste .env with no project yet). */
  description?: string
  /** Called with the new project's id instead of opening it (an editor that stays open, like Paste .env). */
  onCreated?: (id: string) => void
}) {
  const { load, setView } = useVaultStore()
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const { busy, error, setError, run, fail } = useSubmit()
  const form = useRef<HTMLFormElement>(null)
  // "Discard name?" asks only when a name was typed (#27); `created` sends focus somewhere stable after create.
  const [ask, setAsk] = useState(false)
  const created = useRef(false)
  const discarded = useRef(false)
  const nameRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (open) {
      setName('')
      setErr(null)
      setError(null)
      setAsk(false)
      created.current = false
      discarded.current = false
    }
  }, [open, setError])
  const requestClose = () => {
    if (busy) return
    if (name.trim()) setAsk(true)
    else onOpenChange(false)
  }
  async function create(e: FormEvent) {
    e.preventDefault()
    const n = name.trim()
    if (!n) return showErrors(form.current, () => setErr('Name the project.'))
    if (n.length > 128)
      return showErrors(form.current, () => setErr('Use 128 characters or fewer.'))
    setErr(null)
    const r = await run(async () => {
      const r = await api.projectSave({ name: n })
      if (r.ok) await load()
      return r
    })
    if (!r) return
    if (!r.ok) {
      // A taken name is the name field's fault; any other failure is the form's (#7).
      return showErrors(form.current, () =>
        r.code === 'NAME_TAKEN' ? setErr(`A project named ${n} already exists.`) : fail(r),
      )
    }
    created.current = true
    onOpenChange(false)
    if (onCreated) onCreated(r.data.id)
    else setView('project', r.data.id)
    announce(`Project ${n} created with dev, staging, and prod.`)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : requestClose())}>
      <DialogContent
        onCloseAutoFocus={(e) => {
          if (!created.current) return
          // After create, focus the paste editor that asked for the project, or the new project's heading.
          e.preventDefault()
          created.current = false
          window.setTimeout(() => {
            const to =
              (onCreated && document.getElementById('ptext')) ||
              document.querySelector<HTMLElement>('main.pane h1')
            if (!to) return
            if (to.tagName === 'H1' && !to.hasAttribute('tabindex')) to.tabIndex = -1
            to.focus()
          }, 0)
        }}
      >
        {/* contents: the form's children take the dialog's own 16px gap, with no second stack */}
        <form ref={form} onSubmit={(e) => void create(e)} className="contents">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              {description ?? 'It starts with dev, staging, and prod environments.'}
            </DialogDescription>
          </DialogHeader>
          <TextField
            label="Project name"
            placeholder="e.g. acme-api"
            value={name}
            onChange={setName}
            error={err}
            inputRef={nameRef}
            autoFocus
          />
          <FormError message={error} />
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="default" disabled={busy || !name.trim()}>
              {busy ? 'Creating…' : 'Create'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      <AlertDialog open={ask} onOpenChange={setAsk}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            // No trigger owns this question: Keep editing returns to the name; Discard closes both.
            if (discarded.current) return
            e.preventDefault()
            nameRef.current?.focus()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle tone="danger" wrap>
              Discard name?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This project hasn't been created yet. Discarding the name can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                discarded.current = true
                setAsk(false)
                onOpenChange(false)
              }}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}

/** DESIGN.md password generator: length 8–128, character sets, or hex/base64 for keys (AC-19). */
function GeneratorPanel({ onUse }: { onUse: (value: string) => void }) {
  // The length is kept as typed and checked on blur and before generating, never per keystroke (#14).
  const [length, setLength] = useState('24')
  const [lenErr, setLenErr] = useState<string | null>(null)
  const [sets, setSets] = useState({ upper: true, lower: true, digits: true, symbols: true })
  const [format, setFormat] = useState<'chars' | 'hex' | 'base64'>('chars')
  const [err, setErr] = useState<string | null>(null)
  const lenRef = useRef<HTMLInputElement>(null)
  async function run() {
    const p = parseGenLength(length)
    if ('error' in p) {
      flushSync(() => setLenErr(p.error))
      lenRef.current?.focus()
      return
    }
    const r = await api.generatorGenerate({ length: p.length, sets, format })
    if (!r.ok) return setErr('Choose at least one character set.')
    setErr(null)
    onUse(r.data.value)
  }
  return (
    <div className="genpanel" role="group" aria-label="Password generator">
      <div className="fieldset">
        <label htmlFor="genlen" className="flabel">
          Length
        </label>
        <input
          ref={lenRef}
          id="genlen"
          className={`in${lenErr ? ' err' : ''}`}
          type="number"
          inputMode="numeric"
          min={GEN_MIN}
          max={GEN_MAX}
          value={length}
          aria-invalid={lenErr ? true : undefined}
          aria-describedby={describedBy(lenErr && 'genlen-err')}
          onChange={(e) => {
            setLength(e.target.value)
            setLenErr(null)
          }}
          onBlur={() => {
            const p = parseGenLength(length)
            setLenErr('error' in p ? p.error : null)
          }}
        />
        {lenErr ? (
          <span className="errt" id="genlen-err">
            {lenErr}
          </span>
        ) : null}
      </div>
      <div className="fieldset">
        <label htmlFor="genfmt" className="flabel">
          Format
        </label>
        <Select value={format} onValueChange={(v) => setFormat(v as typeof format)}>
          <SelectTrigger id="genfmt">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="chars">Characters</SelectItem>
              <SelectItem value="hex">Hex key</SelectItem>
              <SelectItem value="base64">Base64 key</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      {format === 'chars' ? (
        <fieldset className="gensets">
          <legend className="flabel">Characters</legend>
          {(
            [
              ['upper', 'A–Z'],
              ['lower', 'a–z'],
              ['digits', '0–9'],
              ['symbols', 'Symbols'],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="check">
              <input
                type="checkbox"
                checked={sets[k]}
                onChange={(e) => setSets({ ...sets, [k]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </fieldset>
      ) : null}
      {err ? <span className="errt">{err}</span> : null}
      <div>
        {/* outline: the sheet's Save is its one primary (AC-1) */}
        <Button variant="outline" onClick={() => void run()}>
          Use generated password
        </Button>
      </div>
    </div>
  )
}
