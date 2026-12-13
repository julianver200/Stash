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
  envHistoryAt,
  loginHistoryAt,
  mergeHistory,
  pruneEnvHistory,
  pruneLoginHistory,
  pushHistory,
  sameTotp,
} from './history'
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

type HistoryField = 'password' | 'totp' | 'value'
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
  rows: { key: string; value?: string; expiresAt?: string | null; renamedFrom?: string }[]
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
  expiresAt?: string | null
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
  list(
    overlay?: (
      id: string,
      meta: ItemMeta,
    ) => Partial<Pick<Meta, 'passwordStrength' | 'weak' | 'reused'>>,
  ): Meta[] {
    const out: Meta[] = []
    for (const [id, it] of this.items) {
      if (it.damaged) {
        out.push({ id, kind: 'login', title: 'Damaged entry', damaged: true })
        continue
      }
      const m = it.meta
      const p = this.pending.get(id)
      const extra = !p && overlay ? overlay(id, m) : {}
      out.push({
        id,
        ...m,
        ...extra,
        ...(p ? { voidUntil: new Date(p.until).toISOString() } : {}),
      } as Meta)
    }
    return out
  }

  isPending(id: string): boolean {
    return this.pending.has(id)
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
    const seenRenames = new Set<string>()
    for (const r of input.rows) {
      if (seen.has(r.key)) throw new AppError('INVALID_INPUT')
      seen.add(r.key)
      if (r.renamedFrom) {
        if (seenRenames.has(r.renamedFrom)) throw new AppError('INVALID_INPUT')
        seenRenames.add(r.renamedFrom)
      }
    }
    const ts = this.now().toISOString()
    const prev = input.id ? this.expect(input.id, 'environment') : null
    if (prev && prev.projectId !== input.projectId) throw new AppError('INVALID_INPUT')
    const oldSecret: EnvSecret = input.id
      ? (this.readSecret(input.id) as EnvSecret)
      : { values: {} }
    const old = oldSecret.values
    const oldHist = oldSecret.history ?? {}
    const renamedSources = new Set<string>()
    for (const r of input.rows) {
      if (r.renamedFrom && r.renamedFrom !== r.key) renamedSources.add(r.renamedFrom)
    }
    const nextHistory: Record<string, { value: string; replacedAt: string }[]> = {}
    const values: Record<string, string> = {}
    const rotated: Record<string, string> = {}
    const expires: Record<string, string> = {}
    const consumedOld = new Set<string>()
    for (const r of input.rows) {
      const srcKey = r.renamedFrom ?? r.key
      if (r.renamedFrom && (!prev || !Object.hasOwn(old, r.renamedFrom))) {
        throw new AppError('INVALID_INPUT')
      }
      // Own properties only: a KEY may be named constructor, toString, or valueOf.
      const stored = Object.hasOwn(old, srcKey)
      if (r.value === undefined) {
        if (!stored) throw new AppError('INVALID_INPUT')
        values[r.key] = old[srcKey]!
      } else {
        values[r.key] = r.value
      }
      // Build row history solely from the immutable oldHist snapshot so swaps/chains never cross-pollinate.
      const baseDestHist =
        !renamedSources.has(r.key) && Object.hasOwn(oldHist, r.key) ? oldHist[r.key] : undefined
      let rowHist =
        r.renamedFrom && r.renamedFrom !== r.key && Object.hasOwn(oldHist, r.renamedFrom)
          ? mergeHistory(baseDestHist, oldHist[r.renamedFrom])
          : baseDestHist
      const wasRotated =
        prev && Object.hasOwn(prev.rotated, srcKey) ? prev.rotated[srcKey] : undefined
      if (stored && r.value !== undefined && r.value !== old[srcKey]) {
        rotated[r.key] = ts
        if (old[srcKey] !== '') {
          rowHist = pushHistory(rowHist, old[srcKey]!, ts)
        }
      } else if (wasRotated) {
        rotated[r.key] = wasRotated
      }
      if (rowHist?.length) nextHistory[r.key] = rowHist
      if (r.expiresAt === null) {
        // cleared explicitly
      } else if (r.expiresAt !== undefined) {
        expires[r.key] = r.expiresAt
      } else if (prev?.expires && Object.hasOwn(prev.expires, srcKey)) {
        expires[r.key] = prev.expires[srcKey]!
      }
      if (stored) consumedOld.add(srcKey)
    }
    for (const oldName of Object.keys(oldHist)) {
      if (!seen.has(oldName) && !renamedSources.has(oldName) && oldHist[oldName]!.length) {
        nextHistory[oldName] = oldHist[oldName]!
      }
    }
    if (prev) {
      for (const oldKey of prev.keys) {
        if (!consumedOld.has(oldKey) && Object.hasOwn(old, oldKey) && old[oldKey] !== '') {
          nextHistory[oldKey] = pushHistory(
            Object.hasOwn(nextHistory, oldKey) ? nextHistory[oldKey] : undefined,
            old[oldKey]!,
            ts,
          )
        }
      }
    }
    const secret = pruneEnvHistory({ values, history: nextHistory })
    const historyAt = envHistoryAt(secret)
    const id = input.id ?? randomUUID()
    const meta = EnvMeta.parse({
      kind: 'environment',
      projectId: input.projectId,
      name,
      keys: input.rows.map((r) => r.key),
      rotated,
      ...(Object.keys(expires).length ? { expires } : {}),
      ...(historyAt ? { historyAt } : {}),
      createdAt: prev?.createdAt ?? ts,
      updatedAt: ts,
      ...(prev?.lastCopiedAt ? { lastCopiedAt: prev.lastCopiedAt } : {}),
    })
    this.write(id, meta, secret)
    return id
  }

  saveLogin(input: SaveLoginInput): string {
    const ts = this.now().toISOString()
    const prev = input.id ? this.expect(input.id, 'login') : null
    const old: LoginSecret = input.id
      ? (this.readSecret(input.id) as LoginSecret)
      : { password: '', notes: '' }
    let passwordHistory = old.passwordHistory
    let totpHistory = old.totpHistory
    if (
      prev &&
      input.password !== undefined &&
      input.password !== old.password &&
      old.password !== ''
    ) {
      passwordHistory = pushHistory(passwordHistory, old.password, ts)
    }
    if (prev && old.totp) {
      const removed = input.totp === null
      const replaced =
        input.totp !== undefined && input.totp !== null && !sameTotp(old.totp, input.totp)
      if (removed || replaced) totpHistory = pushHistory(totpHistory, old.totp, ts)
    }
    const rawSecret: LoginSecret = {
      ...old,
      ...(input.password !== undefined ? { password: input.password } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(passwordHistory ? { passwordHistory } : {}),
      ...(totpHistory ? { totpHistory } : {}),
    }
    if (input.totp === null) delete rawSecret.totp
    else if (input.totp !== undefined) rawSecret.totp = input.totp
    const secret = pruneLoginHistory(rawSecret)
    const historyAt = loginHistoryAt(secret)
    const expiresAt = input.expiresAt === null ? undefined : (input.expiresAt ?? prev?.expiresAt)
    const meta = LoginMeta.parse({
      kind: 'login',
      title: input.title.trim(),
      username: input.username ?? prev?.username ?? '',
      url: input.url ?? prev?.url ?? '',
      hasTotp: Boolean(secret.totp),
      ...(expiresAt ? { expiresAt } : {}),
      ...(historyAt ? { historyAt } : {}),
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

  /** AC-40, AC-64, AC-75: one transaction rewrites both environments; carries rotated, expires, and history. */
  moveKey(from: string, to: string, key: string, replace = false): void {
    if (from === to) throw new AppError('INVALID_INPUT')
    const src = this.expect(from, 'environment')
    const dst = this.expect(to, 'environment')
    if (src.projectId !== dst.projectId) throw new AppError('INVALID_INPUT')
    if (!src.keys.includes(key)) throw new AppError('NOT_FOUND')
    if (dst.keys.includes(key) && !replace) throw new AppError('KEY_EXISTS')
    const srcSec = this.readSecret(from) as EnvSecret
    const dstSec = this.readSecret(to) as EnvSecret
    const sv = { ...srcSec.values }
    const dv = { ...dstSec.values }
    const srcHistory = { ...(srcSec.history ?? {}) }
    const dstHistory = { ...(dstSec.history ?? {}) }
    const ts = this.now().toISOString()
    const moved = Object.hasOwn(sv, key) ? sv[key]! : ''
    const replacing = Object.hasOwn(dv, key) && dv[key] !== moved
    if (replacing && dv[key] !== '') {
      dstHistory[key] = pushHistory(
        Object.hasOwn(dstHistory, key) ? dstHistory[key] : undefined,
        dv[key]!,
        ts,
      )
    }
    if (Object.hasOwn(srcHistory, key)) {
      dstHistory[key] = mergeHistory(
        Object.hasOwn(dstHistory, key) ? dstHistory[key] : undefined,
        srcHistory[key],
      )
      delete srcHistory[key]
    }
    dv[key] = moved
    delete sv[key]
    const srcRotated = { ...src.rotated }
    const carriedRotated = Object.hasOwn(srcRotated, key) ? srcRotated[key] : undefined
    delete srcRotated[key]
    const dstRotated = { ...dst.rotated }
    // Replacing a different value in the target is a rotation there, as an edit would be.
    if (replacing) dstRotated[key] = ts
    else if (carriedRotated) dstRotated[key] = carriedRotated
    else delete dstRotated[key]
    const srcExpires = { ...(src.expires ?? {}) }
    const carriedExpiry = Object.hasOwn(srcExpires, key) ? srcExpires[key] : undefined
    delete srcExpires[key]
    const dstExpires = { ...(dst.expires ?? {}) }
    if (carriedExpiry) dstExpires[key] = carriedExpiry
    else if (replacing) delete dstExpires[key]
    const nextSrcSecret = pruneEnvHistory({ values: sv, history: srcHistory })
    const nextDstSecret = pruneEnvHistory({ values: dv, history: dstHistory })
    const srcHistoryAt = envHistoryAt(nextSrcSecret)
    const dstHistoryAt = envHistoryAt(nextDstSecret)
    const { expires: _se, historyAt: _sh, ...srcBase } = src
    const { expires: _de, historyAt: _dh, ...dstBase } = dst
    void _se
    void _sh
    void _de
    void _dh
    this.atomically(() => {
      this.write(
        from,
        EnvMeta.parse({
          ...srcBase,
          keys: src.keys.filter((k) => k !== key),
          rotated: srcRotated,
          ...(Object.keys(srcExpires).length ? { expires: srcExpires } : {}),
          ...(srcHistoryAt ? { historyAt: srcHistoryAt } : {}),
          updatedAt: ts,
        }),
        nextSrcSecret,
      )
      this.write(
        to,
        EnvMeta.parse({
          ...dstBase,
          keys: dst.keys.includes(key) ? dst.keys : [...dst.keys, key],
          rotated: dstRotated,
          ...(Object.keys(dstExpires).length ? { expires: dstExpires } : {}),
          ...(dstHistoryAt ? { historyAt: dstHistoryAt } : {}),
          updatedAt: ts,
        }),
        nextDstSecret,
      )
    })
  }

  /** AC-61, AC-75: copy a Login or Secure Note in main, dropping TOTP and history. */
  duplicateEntry(id: string): string {
    const it = this.items.get(id)
    if (!it) throw new AppError('NOT_FOUND')
    if (it.damaged) throw new AppError('CORRUPT_ENTRY')
    const m = it.meta
    if (m.kind !== 'login' && m.kind !== 'note') throw new AppError('INVALID_INPUT')
    const titleTaken = (candidate: string) =>
      [...this.items.values()].some(
        (x) => !x.damaged && x.meta.kind === m.kind && sameName(x.meta.title, candidate),
      )
    const base = m.title.trim()
    const withSuffix = (suffix: string) => `${base.slice(0, 256 - suffix.length)}${suffix}`
    let title = withSuffix(' (copy)')
    let n = 1
    while (titleTaken(title)) title = withSuffix(` (copy ${++n})`)
    const ts = this.now().toISOString()
    const nextId = randomUUID()
    if (m.kind === 'login') {
      const s = this.readSecret(id) as LoginSecret
      const meta = LoginMeta.parse({
        kind: 'login',
        title,
        username: m.username,
        url: m.url,
        hasTotp: false,
        ...(m.expiresAt ? { expiresAt: m.expiresAt } : {}),
        createdAt: ts,
        updatedAt: ts,
      })
      const secret: LoginSecret = { password: s.password, notes: s.notes }
      this.write(nextId, meta, secret)
      return nextId
    }
    const s = this.readSecret(id) as NoteSecret
    const meta = NoteMeta.parse({
      kind: 'note',
      title,
      ...(m.projectId ? { projectId: m.projectId } : {}),
      createdAt: ts,
      updatedAt: ts,
    })
    this.write(nextId, meta, { body: s.body })
    return nextId
  }

  /** AC-62, AC-75: duplicate an environment in the same project without rotated dates or history. */
  duplicateEnv(id: string, name: string, copyValues: boolean): string {
    const src = this.expect(id, 'environment')
    const trimmed = name.trim()
    for (const [, it] of this.items) {
      if (
        !it.damaged &&
        it.meta.kind === 'environment' &&
        it.meta.projectId === src.projectId &&
        sameName(it.meta.name, trimmed)
      ) {
        throw new AppError('NAME_TAKEN')
      }
    }
    const ts = this.now().toISOString()
    const nextId = randomUUID()
    const srcValues = copyValues ? (this.readSecret(id) as EnvSecret).values : {}
    const values: Record<string, string> = {}
    for (const k of src.keys) {
      values[k] = copyValues && Object.hasOwn(srcValues, k) ? srcValues[k]! : ''
    }
    const meta = EnvMeta.parse({
      kind: 'environment',
      projectId: src.projectId,
      name: trimmed,
      keys: [...src.keys],
      rotated: {},
      ...(copyValues && src.expires ? { expires: { ...src.expires } } : {}),
      createdAt: ts,
      updatedAt: ts,
    })
    this.write(nextId, meta, { values })
    return nextId
  }

  /** AC-76: read a single archived value on demand; never returns a list. */
  readHistoryValue(id: string, field: HistoryField, index: number, key?: string): string {
    const it = this.items.get(id)
    if (!it) throw new AppError('NOT_FOUND')
    if (it.damaged) throw new AppError('CORRUPT_ENTRY')
    if (it.meta.kind === 'login') {
      if (field === 'value' || key !== undefined) throw new AppError('INVALID_INPUT')
      const s = this.readSecret(id) as LoginSecret
      const item = field === 'password' ? s.passwordHistory?.[index] : s.totpHistory?.[index]
      if (!item) throw new AppError('NOT_FOUND')
      return field === 'password'
        ? (item as { value: string }).value
        : (item as { value: { secret: string } }).value.secret
    }
    if (it.meta.kind === 'environment' && field === 'value') {
      if (!key) throw new AppError('INVALID_INPUT')
      const s = this.readSecret(id) as EnvSecret
      const list = s.history && Object.hasOwn(s.history, key) ? s.history[key] : undefined
      const item = list?.[index]
      if (!item) throw new AppError('NOT_FOUND')
      return item.value
    }
    throw new AppError('INVALID_INPUT')
  }

  /** AC-77, AC-82: restore one archived value (or removed KEY) without altering KEY expiry. */
  restoreHistory(id: string, field: HistoryField, index: number, key?: string): void {
    const it = this.items.get(id)
    if (!it) throw new AppError('NOT_FOUND')
    if (it.damaged) throw new AppError('CORRUPT_ENTRY')
    const ts = this.now().toISOString()
    if (it.meta.kind === 'login') {
      if (field === 'value' || key !== undefined) throw new AppError('INVALID_INPUT')
      const m = it.meta
      const old = this.readSecret(id) as LoginSecret
      if (field === 'password') {
        const entry = old.passwordHistory?.[index]
        if (!entry) throw new AppError('NOT_FOUND')
        if (entry.value === old.password) return
        const nextHist =
          old.password !== ''
            ? pushHistory(old.passwordHistory, old.password, ts)
            : old.passwordHistory
        const secret = pruneLoginHistory({
          ...old,
          password: entry.value,
          ...(nextHist ? { passwordHistory: nextHist } : {}),
        })
        const historyAt = loginHistoryAt(secret)
        const { historyAt: _ha, ...base } = m
        void _ha
        this.write(
          id,
          LoginMeta.parse({
            ...base,
            ...(historyAt ? { historyAt } : {}),
            updatedAt: ts,
          }),
          secret,
        )
        return
      }
      const entry = old.totpHistory?.[index]
      if (!entry) throw new AppError('NOT_FOUND')
      if (sameTotp(old.totp, entry.value)) return
      const nextHist = old.totp ? pushHistory(old.totpHistory, old.totp, ts) : old.totpHistory
      const secret = pruneLoginHistory({
        ...old,
        totp: entry.value,
        ...(nextHist ? { totpHistory: nextHist } : {}),
      })
      const historyAt = loginHistoryAt(secret)
      const { historyAt: _ha, ...base } = m
      void _ha
      this.write(
        id,
        LoginMeta.parse({
          ...base,
          hasTotp: true,
          ...(historyAt ? { historyAt } : {}),
          updatedAt: ts,
        }),
        secret,
      )
      return
    }
    if (it.meta.kind === 'environment' && field === 'value') {
      if (!key) throw new AppError('INVALID_INPUT')
      const m = it.meta
      const old = this.readSecret(id) as EnvSecret
      const list = old.history && Object.hasOwn(old.history, key) ? old.history[key] : undefined
      const entry = list?.[index]
      if (!entry) throw new AppError('NOT_FOUND')
      const live = m.keys.includes(key)
      if (live && Object.hasOwn(old.values, key) && old.values[key] === entry.value) return
      const nextValues = { ...old.values, [key]: entry.value }
      const nextHistory = { ...(old.history ?? {}) }
      if (live && Object.hasOwn(old.values, key) && old.values[key] !== '') {
        nextHistory[key] = pushHistory(nextHistory[key], old.values[key]!, ts)
      }
      const secret = pruneEnvHistory({ values: nextValues, history: nextHistory })
      const historyAt = envHistoryAt(secret)
      const { historyAt: _ha, ...base } = m
      void _ha
      this.write(
        id,
        EnvMeta.parse({
          ...base,
          keys: live ? m.keys : [...m.keys, key],
          rotated: { ...m.rotated, [key]: ts },
          ...(historyAt ? { historyAt } : {}),
          updatedAt: ts,
        }),
        secret,
      )
      return
    }
    throw new AppError('INVALID_INPUT')
  }

  /** AC-78: delete a single archived entry or clear all history on an entry. */
  deleteHistory(id: string, field?: HistoryField, index?: number, key?: string): void {
    const it = this.items.get(id)
    if (!it) throw new AppError('NOT_FOUND')
    if (it.damaged) throw new AppError('CORRUPT_ENTRY')
    const ts = this.now().toISOString()
    if (it.meta.kind === 'login') {
      const m = it.meta
      const old = this.readSecret(id) as LoginSecret
      const next: LoginSecret = { ...old }
      if (field === undefined) {
        if (index !== undefined || key !== undefined) throw new AppError('INVALID_INPUT')
        delete next.passwordHistory
        delete next.totpHistory
      } else if (field === 'password' && index !== undefined && key === undefined) {
        if (!old.passwordHistory?.[index]) throw new AppError('NOT_FOUND')
        next.passwordHistory = old.passwordHistory.filter((_, i) => i !== index)
      } else if (field === 'totp' && index !== undefined && key === undefined) {
        if (!old.totpHistory?.[index]) throw new AppError('NOT_FOUND')
        next.totpHistory = old.totpHistory.filter((_, i) => i !== index)
      } else {
        throw new AppError('INVALID_INPUT')
      }
      const secret = pruneLoginHistory(next)
      const historyAt = loginHistoryAt(secret)
      const { historyAt: _ha, ...base } = m
      void _ha
      this.write(
        id,
        LoginMeta.parse({ ...base, ...(historyAt ? { historyAt } : {}), updatedAt: ts }),
        secret,
      )
      return
    }
    if (it.meta.kind === 'environment') {
      const m = it.meta
      const old = this.readSecret(id) as EnvSecret
      const nextHist = { ...(old.history ?? {}) }
      if (field === undefined) {
        if (index !== undefined || key !== undefined) throw new AppError('INVALID_INPUT')
        for (const k of Object.keys(nextHist)) delete nextHist[k]
      } else if (field === 'value' && key && index !== undefined) {
        const arr = Object.hasOwn(nextHist, key) ? nextHist[key] : undefined
        if (!arr?.[index]) throw new AppError('NOT_FOUND')
        const filtered = arr.filter((_, i) => i !== index)
        if (filtered.length) nextHist[key] = filtered
        else delete nextHist[key]
      } else {
        throw new AppError('INVALID_INPUT')
      }
      const secret = pruneEnvHistory({ values: old.values, history: nextHist })
      const historyAt = envHistoryAt(secret)
      const { historyAt: _ha, ...base } = m
      void _ha
      this.write(
        id,
        EnvMeta.parse({ ...base, ...(historyAt ? { historyAt } : {}), updatedAt: ts }),
        secret,
      )
      return
    }
    throw new AppError('INVALID_INPUT')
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
