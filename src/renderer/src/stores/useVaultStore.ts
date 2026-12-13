// The unlocked vault in the renderer: metadata only (ARCHITECTURE.md section 5). A revealed
// value lives here only until its countdown ends; nothing persists, and lock reloads the page.
import { create } from 'zustand'
import type { ChannelInput } from '../../../shared/ipc/channels'
import type { Reply } from '../../../shared/ipc/errors'
import type { Meta } from '../../../shared/ipc/meta'
import type { Chips, Filters, SortKey, View } from '../../../shared/search/search'
import { announce, api, callIf } from '../lib/api'
import {
  buildSearchQuery,
  chipKey,
  chipsToStoreChips,
  extractCompletedChips,
  parseQualifierToken,
  popLastSearchChip,
  syncChipsToSearchChips,
  type SearchChip,
} from '../lib/format'

export type Mode = 'list' | 'detail' | 'edit' | 'settings'
export type EditTarget =
  | { kind: 'login'; id?: string }
  | { kind: 'environment'; id?: string; projectId?: string }
  | { kind: 'note'; id?: string; projectId?: string }
  | { kind: 'paste'; envId?: string; projectId?: string }

export const REVEAL_SECONDS = 12
export const CLIP_SECONDS = 30
export const COPIED_MS = 1200

interface Revealed {
  value: string
  left: number
}

export interface VaultState {
  items: Meta[]
  /** True once the first entry list has arrived, so views never show an empty state while loading. */
  loaded: boolean
  passwordCheckPending: boolean
  view: View
  projectId: string | null
  q: string
  searchText: string
  searchChips: SearchChip[]
  chips: Chips
  filters: Filters
  sort: SortKey | null
  sel: string | null
  mode: Mode
  edit: EditTarget | null
  /** Where Cancel returns: the mode the editor was opened from. */
  returnTo: Mode
  dirty: boolean
  revealed: Record<string, Revealed>
  copied: string | null
  clipLeft: number
  /** AC-30: a pending Copy as .env of a prod environment, waiting for the confirm dialog. */
  prodConfirm: { id: string; keyCount: number; label: string; tag: string } | null
  /** AC-33: a pending navigation that waits for "Discard changes?". */
  discardAsk: (() => void) | null
  helpOpen: boolean
  /** Paste .env was asked for with no project yet: the New project dialog opens first (owner, 2026-12-01). */
  projectFirst: boolean
  /** The store tick's clock, in whole seconds; drives countdowns that live in metadata. */
  now: number
  guard: (leave: () => void) => void
  remove: (id: string, kind: 'entry' | 'env' | 'project', what: string) => Promise<string | null>
  undo: (id: string, what: string) => Promise<void>
  load: () => Promise<void>
  clear: () => void
  setView: (view: View, projectId?: string | null) => void
  setQuery: (q: string) => void
  setSearchInput: (text: string, cursorPos?: number) => number
  setSearchState: (searchChips: SearchChip[], searchText: string) => void
  addSearchChip: (token: string) => void
  removeSearchChip: (raw: string) => void
  popSearchChip: () => number | null
  clearSearch: () => void
  setSel: (rid: string | null) => void
  open: (rid: string) => void
  back: () => void
  startEdit: (t: EditTarget) => void
  endEdit: (openId?: string) => void
  setDirty: (d: boolean) => void
  setChips: (c: Chips) => void
  setFilters: (f: Filters) => void
  setSort: (s: SortKey | null) => void
  reveal: (id: string, field: string, key?: string) => Promise<void>
  hide: (revealKey: string) => void
  copy: (
    id: string,
    field: string,
    key: string | undefined,
    tag: string,
    what: string,
    part?: { kind: 'code' | 'link'; index: number },
  ) => Promise<boolean>
  tick: () => void
  copyEnv: (id: string, label: string, tag: string, confirmed?: boolean) => Promise<void>
  duplicateEntry: (id: string) => Promise<Reply<{ id: string }>>
  duplicateEnv: (id: string, name: string, copyValues: boolean) => Promise<Reply<{ id: string }>>
  restoreHistory: (
    input: ChannelInput<'entry:restore-history'>,
  ) => Promise<Reply<Record<string, never>>>
  deleteHistory: (
    input: ChannelInput<'entry:delete-history'>,
  ) => Promise<Reply<Record<string, never>>>
}

export const revealKey = (id: string, field: string, key?: string) => `${id}:${field}:${key ?? ''}`

export const useVaultStore = create<VaultState>((set, get) => ({
  items: [],
  loaded: false,
  passwordCheckPending: false,
  view: 'overview',
  projectId: null,
  q: '',
  searchText: '',
  searchChips: [],
  chips: {},
  filters: {},
  sort: null,
  sel: null,
  mode: 'list',
  edit: null,
  returnTo: 'list',
  dirty: false,
  revealed: {},
  copied: null,
  clipLeft: 0,
  prodConfirm: null,
  discardAsk: null,
  helpOpen: false,
  projectFirst: false,
  now: 0,

  load: async () => {
    const r = await api.entryList({})
    set(
      r.ok
        ? {
            items: r.data.items,
            passwordCheckPending: r.data.passwordCheckPending,
            loaded: true,
          }
        : { loaded: true },
    )
  },
  clear: () =>
    set({
      items: [],
      loaded: false,
      passwordCheckPending: false,
      view: 'overview',
      projectId: null,
      q: '',
      searchText: '',
      searchChips: [],
      chips: {},
      filters: {},
      sort: null,
      sel: null,
      mode: 'list',
      edit: null,
      returnTo: 'list',
      dirty: false,
      revealed: {},
      copied: null,
      clipLeft: 0,
      prodConfirm: null,
      discardAsk: null,
      helpOpen: false,
      projectFirst: false,
    }),
  setView: (view, projectId = null) =>
    set({
      view,
      projectId,
      q: '',
      searchText: '',
      searchChips: [],
      chips: {},
      sel: null,
      mode: 'list',
      revealed: {},
      filters: {},
      sort: null,
    }),
  setQuery: (q) => {
    if (q === '') {
      set({ q: '', searchText: '', searchChips: [], chips: {}, sel: null, revealed: {} })
      return
    }
    const searchChips = get().searchChips
    set({
      searchText: q,
      q: buildSearchQuery(searchChips, q),
      sel: null,
      revealed: {},
    })
  },
  setSearchInput: (text, cursorPos = text.length) => {
    const cur = get().searchChips
    const res = extractCompletedChips(text, cursorPos, cur)
    const searchChips = res.chips.length ? [...cur, ...res.chips] : cur
    const chips = res.chips.length ? chipsToStoreChips(searchChips) : get().chips
    set({
      searchChips,
      chips,
      searchText: res.text,
      q: buildSearchQuery(searchChips, res.text),
      sel: null,
      revealed: {},
    })
    return res.cursor
  },
  setSearchState: (searchChips, searchText) => {
    set({
      searchChips,
      searchText,
      chips: chipsToStoreChips(searchChips),
      q: buildSearchQuery(searchChips, searchText),
      sel: null,
      revealed: {},
    })
  },
  addSearchChip: (token) => {
    const parsed = parseQualifierToken(token)
    if (!parsed) return
    const cur = get().searchChips
    if (cur.some((c) => chipKey(c) === chipKey(parsed))) return
    const searchChips = [...cur, parsed]
    set({
      searchChips,
      chips: chipsToStoreChips(searchChips),
      q: buildSearchQuery(searchChips, get().searchText),
      sel: null,
      revealed: {},
    })
  },
  removeSearchChip: (raw) => {
    const searchChips = get().searchChips.filter((c) => c.raw !== raw)
    set({
      searchChips,
      chips: chipsToStoreChips(searchChips),
      q: buildSearchQuery(searchChips, get().searchText),
      sel: null,
      revealed: {},
    })
  },
  popSearchChip: () => {
    const res = popLastSearchChip(get().searchChips, get().searchText)
    if (!res) return null
    set({
      searchChips: res.chips,
      searchText: res.text,
      chips: chipsToStoreChips(res.chips),
      q: buildSearchQuery(res.chips, res.text),
      sel: null,
      revealed: {},
    })
    return res.cursor
  },
  clearSearch: () =>
    set({ q: '', searchText: '', searchChips: [], chips: {}, sel: null, revealed: {} }),
  setSel: (sel) => set((s) => (s.sel === sel ? s : { sel, revealed: {} })),
  open: (rid) => set({ sel: rid, mode: 'detail', revealed: {} }),
  back: () => set({ mode: 'list', revealed: {} }),
  startEdit: (edit) => {
    // A .env always goes into a project's environment: with no project yet, create one first, in place.
    if (
      edit.kind === 'paste' &&
      !edit.projectId &&
      !edit.envId &&
      !get().items.some((m) => m.kind === 'project')
    ) {
      set({ projectFirst: true })
      return
    }
    set((s) => ({
      edit,
      returnTo: s.mode === 'edit' ? s.returnTo : s.mode,
      mode: 'edit',
      revealed: {},
      dirty: false,
    }))
  },
  endEdit: (openId) => {
    callIf('appEditorDirty', { dirty: false })
    set((s) => ({
      edit: null,
      dirty: false,
      mode: openId ? 'detail' : s.returnTo,
      sel: openId ?? s.sel,
    }))
  },
  setDirty: (dirty) => {
    if (get().dirty !== dirty) callIf('appEditorDirty', { dirty })
    set({ dirty })
  },
  setChips: (chips) => {
    const searchChips = syncChipsToSearchChips(chips, get().searchChips)
    set({
      chips,
      searchChips,
      q: buildSearchQuery(searchChips, get().searchText),
      sel: null,
    })
  },
  setFilters: (filters) => set({ filters, sel: null }),
  setSort: (sort) => set({ sort }),

  reveal: async (id, field, key) => {
    const k = revealKey(id, field, key)
    if (get().revealed[k]) {
      get().hide(k)
      return
    }
    const { sel, mode } = get()
    const r = await api.entryReveal({ id, field: field as never, key })
    // A reply for an entry the user has already left is dropped, never held.
    if (get().sel !== sel || get().mode !== mode) return
    if (!r.ok) {
      if (r.code === 'RATE_LIMITED') announce('Slow down — too many requests.')
      return
    }
    // One value at a time in view: revealing another hides the first and restarts the 12 s.
    set({ revealed: { [k]: { value: r.data.value, left: r.data.hidesInSeconds } } })
    announce('Value shown.')
  },
  hide: (k) =>
    set((s) => {
      const next = { ...s.revealed }
      delete next[k]
      return { revealed: next }
    }),
  copy: async (id, field, key, tag, what, part) => {
    const r = await api.entryCopy({ id, field: field as never, key, ...(part ? { part } : {}) })
    if (!r.ok) {
      announce(
        r.code === 'RATE_LIMITED' ? 'Slow down — too many requests.' : "That couldn't be copied.",
      )
      return false
    }
    set({ copied: tag, clipLeft: r.data.clearsInSeconds })
    announce(`${what}. The clipboard clears in ${r.data.clearsInSeconds} seconds.`)
    window.setTimeout(() => set((s) => (s.copied === tag ? { copied: null } : s)), COPIED_MS)
    void get().load()
    return true
  },
  copyEnv: async (id, label, tag, confirmed) => {
    const r = await api.envCopyAsDotenv({ id, ...(confirmed ? { confirmed: true as const } : {}) })
    if (!r.ok) {
      if (r.code === 'NEEDS_CONFIRM') {
        set({ prodConfirm: { id, keyCount: r.detail?.['keyCount'] ?? 0, label, tag } })
        return
      }
      announce(
        r.code === 'RATE_LIMITED' ? 'Slow down — too many requests.' : "That couldn't be copied.",
      )
      return
    }
    set({ copied: tag, clipLeft: r.data.clearsInSeconds, prodConfirm: null })
    announce(`${label} copied as .env. The clipboard clears in ${r.data.clearsInSeconds} seconds.`)
    window.setTimeout(() => set((s) => (s.copied === tag ? { copied: null } : s)), COPIED_MS)
    void get().load()
  },
  guard: (leave) => {
    const st = get()
    if (st.mode === 'edit' && st.dirty) set({ discardAsk: leave })
    else leave()
  },
  remove: async (id, kind, what) => {
    const r =
      kind === 'env'
        ? await api.envDelete({ id })
        : kind === 'project'
          ? await api.projectDelete({ id })
          : await api.entryDelete({ ids: [id] })
    if (!r.ok) return r.code
    await get().load()
    set((s) => ({
      // Overview has no rows, so a delete started there shows All entries, where the VOID row holds Undo (AC-22).
      view: s.view === 'overview' ? 'all' : s.view,
      mode: 'list',
      edit: null,
      dirty: false,
      sel: kind === 'project' ? null : id,
      revealed: {},
    }))
    announce(`${what} deleted. Undo is available for ${r.data.undoSeconds} seconds.`)
    return null
  },
  undo: async (id, what) => {
    const r = await api.entryUndoDelete({ ids: [id] })
    if (!r.ok) return
    await get().load()
    announce(`${what} restored.`)
  },
  duplicateEntry: async (id) => {
    const r = await api.entryDuplicate({ id })
    if (!r.ok) return r
    await get().load()
    const item = get().items.find((m) => m.id === r.data.id)
    set({ sel: r.data.id, revealed: {} })
    if (item && (item.kind === 'login' || item.kind === 'note')) {
      get().startEdit({
        kind: item.kind,
        id: r.data.id,
        ...(item.projectId ? { projectId: item.projectId } : {}),
      })
    }
    return r
  },
  duplicateEnv: async (id, name, copyValues) => {
    const r = await api.envDuplicate({ id, name, copyValues })
    if (!r.ok) return r
    await get().load()
    set({ sel: r.data.id, revealed: {} })
    return r
  },
  restoreHistory: async (input) => {
    const r = await api.entryRestoreHistory(input)
    if (!r.ok) return r
    await get().load()
    set({ revealed: {} })
    return r
  },
  deleteHistory: async (input) => {
    const r = await api.entryDeleteHistory(input)
    if (!r.ok) return r
    await get().load()
    set({ revealed: {} })
    return r
  },
  tick: () =>
    set((s) => {
      const revealed: Record<string, Revealed> = {}
      for (const [k, v] of Object.entries(s.revealed))
        if (v.left > 1) revealed[k] = { ...v, left: v.left - 1 }
      // A delete whose undo window has ended is gone from main; reload the list.
      if (s.items.some((m) => m.voidUntil && Date.parse(m.voidUntil) <= Date.now()))
        void get().load()
      return { revealed, clipLeft: Math.max(0, s.clipLeft - 1), now: Math.floor(Date.now() / 1000) }
    }),
}))
