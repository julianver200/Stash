// ItemStore: the unlocked vault's items. It decrypts every meta blob once at unlock, opens a
// secret blob only on demand, and writes one item (or one transaction) at a time.
import { randomUUID } from 'node:crypto'
import type { Meta } from '../../shared/ipc/meta'
import { openItem, sealItem, type ItemPart } from '../crypto/item'
import { subkeys, zeroSubkeys } from '../crypto/subkeys'
import type { VaultHandle } from '../db/open'
import { deleteItems, putItem, readAllMeta, readSecret, transaction } from '../db/repo'
import { AppError } from '../ipc/gateway'
import {
  bytesToUuid,
  EnvMeta,
  ItemMeta,
  LoginMeta,
  NoteMeta,
  ProjectMeta,
  sameName,
  SECRET_SCHEMA,
  uuidToBytes,
  type EnvSecret,
  type LoginSecret,
  type NoteSecret,
} from './items'

type Loaded = { meta: ItemMeta; damaged?: false } | { meta: null; damaged: true }

const DEFAULT_ENVS = ['dev', 'staging', 'prod'] as const
export const UNDO_MS = 8000

interface PendingDelete {
  ids: string[]
  /** Notes whose project goes with this delete: unlinked, never deleted (AC-37). */
  unlink: string[]
  until: number
  timer: unknown
}

export interface StoreTimers {
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (t: unknown) => void
}

export interface SaveEnvInput {
  id?: string
  projectId: string
  name: string
  rows: { key: string; value?: string }[]
}
export interface SaveLoginInput {
  id?: string
  title: string
  username?: string
  url?: string
  password?: string
  notes?: string
  /** undefined keeps the stored 2FA secret; null removes it. */
  totp?: LoginSecret['totp'] | null
}
export interface SaveNoteInput {
  id?: string
  title: string
  projectId?: string | null
  body?: string
}

export class ItemStore {
  private readonly items = new Map<string, Loaded>()
  private readonly kMeta: Buffer
  private readonly kSecret: Buffer
  private readonly vaultId: Buffer
  private readonly pending = new Map<string, PendingDelete>()
  private readonly timers: StoreTimers

  private constructor(
    private readonly h: VaultHandle,
    dek: Buffer,
    private readonly now: () => Date,
    timers?: StoreTimers,
  ) {
    this.timers = timers ?? {
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (t) => clearTimeout(t as NodeJS.Timeout),
    }
    const k = subkeys(dek, h.header.vaultId)
    this.kMeta = k.meta
    this.kSecret = k.secret
    k.header.fill(0)
    this.vaultId = h.header.vaultId
  }

  /** Decrypts every meta blob once. A row that fails is listed as damaged; the rest load. */
  static open(
    h: VaultHandle,
    dek: Buffer,
    now: () => Date = () => new Date(),
    timers?: StoreTimers,
  ): ItemStore {
    const s = new ItemStore(h, dek, now, timers)
    for (const { id, meta } of readAllMeta(h)) {
      const key = bytesToUuid(id)
      try {
        const json = JSON.parse(openItem(s.kMeta, s.vaultId, id, 'meta', meta).toString('utf8'))
        s.items.set(key, { meta: ItemMeta.parse(json) })
      } catch {
        s.items.set(key, { meta: null, damaged: true })
      }
    }
    return s
  }

  close(): void {
    for (const p of new Set(this.pending.values())) this.timers.clearTimer(p.timer)
    this.pending.clear()
    zeroSubkeys({ meta: this.kMeta, secret: this.kSecret, header: Buffer.alloc(0) })
    this.items.clear()
  }

  keysForTest(): Buffer[] {
    return [this.kMeta, this.kSecret]
  }

  /** What entry:list returns: metadata only (ipc.md Items: read). */
  list(): Meta[] {
    const out: Meta[] = []
    for (const [id, it] of this.items) {
      if (it.damaged) {
        out.push({ id, kind: 'login', title: 'Damaged entry', damaged: true })
        continue
      }
      const m = it.meta
      const p = this.pending.get(id)
      out.push({ id, ...m, ...(p ? { voidUntil: new Date(p.until).toISOString() } : {}) } as Meta)
    }
    return out
  }

  has(id: string): boolean {
    return this.items.has(id)
  }

  get(id: string): ItemMeta | undefined {
    const it = this.items.get(id)
    return it && !it.damaged ? it.meta : undefined
  }

  /** Opens exactly one secret blob. */
  readSecret(id: string): EnvSecret | LoginSecret | NoteSecret | Record<string, never> {
    const it = this.items.get(id)
    if (!it) throw new AppError('NOT_FOUND')
    if (it.damaged) throw new AppError('CORRUPT_ENTRY')
    const bid = uuidToBytes(id)
    try {
      const blob = readSecret(this.h, bid)
      const json = JSON.parse(
        openItem(this.kSecret, this.vaultId, bid, 'secret', blob).toString('utf8'),
      )
      return SECRET_SCHEMA[it.meta.kind].parse(json)
    } catch (e) {
      if ((e as { code?: string }).code === 'NOT_FOUND') throw new AppError('NOT_FOUND')
      throw new AppError('CORRUPT_ENTRY')
    }
  }

  saveProject(input: { id?: string; name: string; pinned?: boolean }): string {
    const name = input.name.trim()
    this.assertUniqueProject(name, input.id)
    const ts = this.now().toISOString()
    if (input.id) {
      const prev = this.expect(input.id, 'project')
      const meta = ProjectMeta.parse({
        ...prev,
        name,
        pinned: input.pinned ?? prev.pinned,
        updatedAt: ts,
      })
      this.write(input.id, meta, null)
      return input.id
    }
    const pid = randomUUID()
    const meta = ProjectMeta.parse({
      kind: 'project',
      name,
      pinned: input.pinned ?? false,
      createdAt: ts,
      updatedAt: ts,
    })
    this.atomically(() => {
      this.write(pid, meta, {})
      for (const env of DEFAULT_ENVS) {
        this.write(
          randomUUID(),
          EnvMeta.parse({
            kind: 'environment',
            projectId: pid,
            name: env,
            keys: [],
            rotated: {},
            createdAt: ts,
            updatedAt: ts,
          }),
          { values: {} },
        )
      }
    })
    return pid
  }

  saveEnv(input: SaveEnvInput): string {
    this.expect(input.projectId, 'project')
    if (this.pending.has(input.projectId)) throw new AppError('NOT_FOUND')
    const name = input.name.trim()
    for (const [id, it] of this.items) {
      if (it.damaged || it.meta.kind !== 'environment') continue
      if (
        id !== input.id &&
        it.meta.projectId === input.projectId &&
        sameName(it.meta.name, name)
      ) {
        throw new AppError('NAME_TAKEN')
      }
    }
    const seen = new Set<string>()
    for (const r of input.rows) {
      if (seen.has(r.key)) throw new AppError('INVALID_INPUT')
      seen.add(r.key)
    }
    const ts = this.now().toISOString()
    const prev = input.id ? this.expect(input.id, 'environment') : null
    if (prev && prev.projectId !== input.projectId) throw new AppError('INVALID_INPUT')
    const old = input.id ? (this.readSecret(input.id) as EnvSecret).values : {}
    const values: Record<string, string> = {}
    const rotated: Record<string, string> = {}
    for (const r of input.rows) {
      // Own properties only: a KEY may be named constructor, toString, or valueOf.
      const stored = Object.hasOwn(old, r.key)
      if (r.value === undefined) {
        if (!stored) throw new AppError('INVALID_INPUT')
        values[r.key] = old[r.key]!
      } else values[r.key] = r.value
      const was = prev && Object.hasOwn(prev.rotated, r.key) ? prev.rotated[r.key] : undefined
      if (stored && r.value !== undefined && r.value !== old[r.key]) rotated[r.key] = ts
      else if (was) rotated[r.key] = was
    }
    const id = input.id ?? randomUUID()
    const meta = EnvMeta.parse({
      kind: 'environment',
      projectId: input.projectId,
      name,
      keys: input.rows.map((r) => r.key),
      rotated,
      createdAt: prev?.createdAt ?? ts,
      updatedAt: ts,
      ...(prev?.lastCopiedAt ? { lastCopiedAt: prev.lastCopiedAt } : {}),
    })
    this.write(id, meta, { values })
    return id
  }

  saveLogin(input: SaveLoginInput): string {
    const ts = this.now().toISOString()
    const prev = input.id ? this.expect(input.id, 'login') : null
    const old: LoginSecret = input.id
      ? (this.readSecret(input.id) as LoginSecret)
      : { password: '', notes: '' }
    const secret: LoginSecret = {
      ...old,
      ...(input.password !== undefined ? { password: input.password } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
    }
    if (input.totp === null) delete secret.totp
    else if (input.totp !== undefined) secret.totp = input.totp
    const meta = LoginMeta.parse({
      kind: 'login',
      title: input.title.trim(),
      username: input.username ?? prev?.username ?? '',
      url: input.url ?? prev?.url ?? '',
      hasTotp: Boolean(secret.totp),
      createdAt: prev?.createdAt ?? ts,
      updatedAt: ts,
      ...(prev?.lastCopiedAt ? { lastCopiedAt: prev.lastCopiedAt } : {}),
    })
    const id = input.id ?? randomUUID()
    const secretChanged =
      !input.id ||
      input.password !== undefined ||
      input.notes !== undefined ||
      input.totp !== undefined
    this.write(id, meta, secretChanged ? secret : null)
    return id
  }

  saveNote(input: SaveNoteInput): string {
    if (input.projectId) {
      this.expect(input.projectId, 'project')
      if (this.pending.has(input.projectId)) throw new AppError('NOT_FOUND')
    }
    const ts = this.now().toISOString()
    const prev = input.id ? this.expect(input.id, 'note') : null
    const projectId =
      input.projectId === null ? undefined : (input.projectId ?? prev?.projectId ?? undefined)
    const meta = NoteMeta.parse({
      kind: 'note',
      title: input.title.trim(),
      ...(projectId ? { projectId } : {}),
      createdAt: prev?.createdAt ?? ts,
      updatedAt: ts,
    })
    const id = input.id ?? randomUUID()
    const body = input.body !== undefined ? { body: input.body } : input.id ? null : { body: '' }
    this.write(id, meta, body)
    return id
  }

  /** AC-10: a parsed paste merges into an environment; pasted keys set, the rest kept in order. */
  importPaste(id: string, pasted: { key: string; value: string }[]): { saved: number } {
    const env = this.expect(id, 'environment')
    const pastedKeys = new Map(pasted.map((r) => [r.key, r.value] as const))
    const rows: { key: string; value?: string }[] = env.keys.map((k) =>
      pastedKeys.has(k) ? { key: k, value: pastedKeys.get(k)! } : { key: k },
    )
    for (const r of pasted) if (!env.keys.includes(r.key)) rows.push({ key: r.key, value: r.value })
    if (rows.length > 5000) throw new AppError('FILE_TOO_LARGE')
    this.saveEnv({ id, projectId: env.projectId, name: env.name, rows })
    return { saved: pasted.length }
  }

  /** The values of one environment in saved order, for Copy as .env (AC-11). Main only. */
  envRows(id: string): { key: string; value: string }[] {
    const env = this.expect(id, 'environment')
    const { values } = this.readSecret(id) as EnvSecret
    return env.keys.map((key) => ({ key, value: Object.hasOwn(values, key) ? values[key]! : '' }))
  }

  /** AC-12: marks only; values are compared here and never leave main. Left is the base. */
  diff(
    left: string,
    right: string,
  ): { key: string; mark: 'added' | 'removed' | 'changed' | 'same' }[] {
    const a = this.expect(left, 'environment')
    const b = this.expect(right, 'environment')
    if (a.projectId !== b.projectId) throw new AppError('INVALID_INPUT')
    const av = (this.readSecret(left) as EnvSecret).values
    const bv = (this.readSecret(right) as EnvSecret).values
    const keys = [...a.keys, ...b.keys.filter((k) => !a.keys.includes(k))]
    return keys.map((key) => ({
      key,
      mark: !Object.hasOwn(av, key)
        ? 'added'
        : !Object.hasOwn(bv, key)
          ? 'removed'
          : av[key] === bv[key]
            ? 'same'
            : 'changed',
    }))
  }

  /** AC-40: one transaction rewrites both environments; the value never leaves main. */
  moveKey(from: string, to: string, key: string, replace = false): void {
    if (from === to) throw new AppError('INVALID_INPUT')
    const src = this.expect(from, 'environment')
    const dst = this.expect(to, 'environment')
    if (src.projectId !== dst.projectId) throw new AppError('INVALID_INPUT')
    if (!src.keys.includes(key)) throw new AppError('NOT_FOUND')
    if (dst.keys.includes(key) && !replace) throw new AppError('KEY_EXISTS')
    const sv = { ...(this.readSecret(from) as EnvSecret).values }
    const dv = { ...(this.readSecret(to) as EnvSecret).values }
    const ts = this.now().toISOString()
    const moved = Object.hasOwn(sv, key) ? sv[key]! : ''
    const replacing = Object.hasOwn(dv, key) && dv[key] !== moved
    dv[key] = moved
    delete sv[key]
    const srcRotated = { ...src.rotated }
    const carried = Object.hasOwn(srcRotated, key) ? srcRotated[key] : undefined
    delete srcRotated[key]
    const dstRotated = { ...dst.rotated }
    // Replacing a different value in the target is a rotation there, as an edit would be.
    if (replacing) dstRotated[key] = ts
    else if (carried) dstRotated[key] = carried
    else delete dstRotated[key]
    this.atomically(() => {
      this.write(
        from,
        EnvMeta.parse({
          ...src,
          keys: src.keys.filter((k) => k !== key),
          rotated: srcRotated,
          updatedAt: ts,
        }),
        { values: sv },
      )
      this.write(
        to,
        EnvMeta.parse({
          ...dst,
          keys: dst.keys.includes(key) ? dst.keys : [...dst.keys, key],
          rotated: dstRotated,
          updatedAt: ts,
        }),
        { values: dv },
      )
    })
  }

  // ---- delete with undo (AC-22): nothing touches disk until the 8 s window ends ----

  /** Logins and notes. */
  deleteEntries(input: string[]): { undoSeconds: number } {
    const ids = [...new Set(input)]
    for (const id of ids) {
      const m = this.get(id)
      if (!m) throw new AppError(this.items.has(id) ? 'CORRUPT_ENTRY' : 'NOT_FOUND')
      if (m.kind !== 'login' && m.kind !== 'note') throw new AppError('INVALID_INPUT')
      if (this.pending.has(id)) throw new AppError('NOT_FOUND')
    }
    this.schedule(ids, [])
    return { undoSeconds: UNDO_MS / 1000 }
  }

  deleteEnv(id: string): { undoSeconds: number } {
    const env = this.expect(id, 'environment')
    if (this.pending.has(id)) throw new AppError('NOT_FOUND')
    const remaining = [...this.items].filter(
      ([k, it]) =>
        !it.damaged &&
        it.meta.kind === 'environment' &&
        it.meta.projectId === env.projectId &&
        !this.pending.has(k),
    )
    if (remaining.length <= 1) throw new AppError('LAST_ENVIRONMENT')
    this.schedule([id], [])
    return { undoSeconds: UNDO_MS / 1000 }
  }

  /** The project and its environments go together; its notes are kept and unlinked. */
  deleteProject(id: string): { undoSeconds: number } {
    this.expect(id, 'project')
    if (this.pending.has(id)) throw new AppError('NOT_FOUND')
    const envs: string[] = []
    const notes: string[] = []
    for (const [k, it] of this.items) {
      if (it.damaged) continue
      if (it.meta.kind === 'environment' && it.meta.projectId === id) envs.push(k)
      if (it.meta.kind === 'note' && it.meta.projectId === id) notes.push(k)
    }
    // Absorb this project's pending environment deletes into one group, so undoing any part
    // restores the whole project and no environment can be left pointing at a deleted project.
    for (const e of envs) {
      const g = this.pending.get(e)
      if (g) {
        this.timers.clearTimer(g.timer)
        for (const x of g.ids) this.pending.delete(x)
      }
    }
    this.schedule([id, ...envs], notes)
    return { undoSeconds: UNDO_MS / 1000 }
  }

  undoDelete(ids: string[]): void {
    for (const id of ids) if (!this.pending.has(id)) throw new AppError('NOT_FOUND')
    for (const id of ids) {
      const p = this.pending.get(id)
      if (!p) continue
      this.timers.clearTimer(p.timer)
      for (const x of p.ids) this.pending.delete(x)
    }
  }

  /** The lock sequence commits every pending delete before the keys are zeroed. */
  commitPending(): void {
    for (const p of new Set(this.pending.values())) {
      this.timers.clearTimer(p.timer)
      try {
        this.commit(p)
      } catch {
        // One failed group never stops the others; a failed delete leaves its items on disk.
      }
    }
  }

  private schedule(ids: string[], unlink: string[]): void {
    const p: PendingDelete = { ids, unlink, until: Date.now() + UNDO_MS, timer: null }
    p.timer = this.timers.setTimer(() => {
      try {
        this.commit(p)
      } catch {
        // The write failed: the items are still on disk, so they come back rather than linger
        // as VOID past their window.
        for (const id of p.ids) if (this.pending.get(id) === p) this.pending.delete(id)
      }
    }, UNDO_MS)
    for (const id of ids) this.pending.set(id, p)
  }

  private commit(p: PendingDelete): void {
    if (!p.ids.every((id) => this.pending.get(id) === p)) return
    const ts = this.now().toISOString()
    this.atomically(() => {
      for (const nid of p.unlink) {
        const n = this.get(nid)
        if (n?.kind !== 'note') continue
        const { projectId: _gone, ...rest } = n
        void _gone
        this.write(nid, NoteMeta.parse({ ...rest, updatedAt: ts }), null)
      }
      deleteItems(this.h, p.ids.map(uuidToBytes))
    })
    for (const id of p.ids) {
      this.pending.delete(id)
      this.items.delete(id)
    }
  }

  // ---- export and import (AC-24, AC-41) ----

  /** Every live item as plaintext payloads, for an export file. Pending deletes are left out. */
  exportItems(): { id: Buffer; meta: Buffer; secret: Buffer }[] {
    const out: { id: Buffer; meta: Buffer; secret: Buffer }[] = []
    for (const [id, it] of this.items) {
      if (it.damaged || this.pending.has(id)) continue
      out.push({
        id: uuidToBytes(id),
        meta: Buffer.from(JSON.stringify(it.meta), 'utf8'),
        secret: Buffer.from(JSON.stringify(this.readSecret(id)), 'utf8'),
      })
    }
    return out
  }

  /**
   * Re-encrypts an export's items into this vault in one transaction, under new IDs (an export of
   * this same vault never collides). A project whose name is taken gets " (imported)", then
   * " (imported 2)", and so on; nothing is merged or overwritten. Environments and notes follow
   * their project's new ID. Items that fail validation are counted as damaged.
   */
  importItems(plain: { id: Buffer; meta: Buffer; secret: Buffer }[]): {
    imported: number
    damaged: number
    renamed: number
  } {
    const parsed: { oldId: string; meta: ItemMeta; secret: object }[] = []
    let damaged = 0
    for (const p of plain) {
      try {
        const meta = ItemMeta.parse(JSON.parse(p.meta.toString('utf8')))
        const secret = SECRET_SCHEMA[meta.kind].parse(JSON.parse(p.secret.toString('utf8')))
        parsed.push({ oldId: bytesToUuid(p.id), meta, secret })
      } catch {
        damaged++
      }
    }
    const taken = (name: string) =>
      [...this.items.values()].some(
        (it) => !it.damaged && it.meta.kind === 'project' && sameName(it.meta.name, name),
      )
    const projectIds = new Map<string, string>()
    let renamed = 0
    let imported = 0
    this.atomically(() => {
      for (const p of parsed) {
        if (p.meta.kind !== 'project') continue
        const base = p.meta.name
        let name = base
        if (taken(name)) {
          renamed++
          // Names cap at 128 characters: trim the base so the suffix always fits.
          const withSuffix = (suffix: string) => `${base.slice(0, 128 - suffix.length)}${suffix}`
          let n = 1
          name = withSuffix(' (imported)')
          while (taken(name)) name = withSuffix(` (imported ${++n})`)
        }
        const id = randomUUID()
        projectIds.set(p.oldId, id)
        this.write(id, ProjectMeta.parse({ ...p.meta, name }), p.secret)
        imported++
      }
      for (const p of parsed) {
        const m = p.meta
        if (m.kind === 'project') continue
        let meta: ItemMeta = m
        if (m.kind === 'environment') {
          const pid = projectIds.get(m.projectId)
          if (!pid) {
            damaged++ // an environment whose project is not in the export
            continue
          }
          meta = { ...m, projectId: pid }
        } else if (m.kind === 'note' && m.projectId) {
          const pid = projectIds.get(m.projectId)
          const { projectId: _old, ...rest } = m
          void _old
          meta = pid ? { ...rest, projectId: pid } : rest
        }
        this.write(randomUUID(), meta, p.secret)
        imported++
      }
    })
    return { imported, damaged, renamed }
  }

  /** Recent and History: a copy stamps lastCopiedAt with a meta-only write (one seal). */
  markCopied(id: string): void {
    const m = this.get(id)
    if (!m || (m.kind !== 'login' && m.kind !== 'environment')) return
    this.write(id, { ...m, lastCopiedAt: this.now().toISOString() }, null)
  }

  // ---- internals ----

  /** One SQLite transaction; the in-memory list rolls back with it. */
  private atomically(fn: () => void): void {
    const snapshot = new Map(this.items)
    try {
      transaction(this.h, fn)
    } catch (e) {
      this.items.clear()
      for (const [k, v] of snapshot) this.items.set(k, v)
      throw e instanceof AppError ? e : new AppError('IO')
    }
  }

  private expect<K extends ItemMeta['kind']>(id: string, kind: K): Extract<ItemMeta, { kind: K }> {
    const it = this.items.get(id)
    if (!it) throw new AppError('NOT_FOUND')
    if (it.damaged) throw new AppError('CORRUPT_ENTRY')
    if (it.meta.kind !== kind) throw new AppError('INVALID_INPUT')
    return it.meta as Extract<ItemMeta, { kind: K }>
  }

  private assertUniqueProject(name: string, self?: string): void {
    for (const [id, it] of this.items) {
      if (
        !it.damaged &&
        it.meta.kind === 'project' &&
        id !== self &&
        sameName(it.meta.name, name)
      ) {
        throw new AppError('NAME_TAKEN')
      }
    }
  }

  private seal(id: Buffer, part: ItemPart, payload: object): Buffer {
    return sealItem(
      part === 'meta' ? this.kMeta : this.kSecret,
      this.vaultId,
      id,
      part,
      Buffer.from(JSON.stringify(payload), 'utf8'),
    )
  }

  /** Seals and stores one item. `secret: null` keeps the stored secret blob (a meta-only write). */
  private write(id: string, meta: ItemMeta, secret: object | null): void {
    const bid = uuidToBytes(id)
    const metaBlob = this.seal(bid, 'meta', meta)
    let secretBlob: Buffer
    let seals = 1
    if (secret === null) {
      try {
        secretBlob = readSecret(this.h, bid)
      } catch {
        throw new AppError('NOT_FOUND')
      }
    } else {
      secretBlob = this.seal(bid, 'secret', secret)
      seals = 2
    }
    try {
      putItem(this.h, bid, metaBlob, secretBlob, seals)
    } catch {
      throw new AppError('IO')
    }
    this.items.set(id, { meta })
  }
}
