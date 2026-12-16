import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { openItem } from '../crypto/item'
import { subkeys } from '../crypto/subkeys'
import { makeVault, tamper } from '../db/fixtures/build'
import { openVault } from '../db/open'
import { checkHeaderMac, closeVault, readAllMeta, readSecret } from '../db/repo'
import { ItemStore } from './store'
import { NoteMeta, uuidToBytes } from './items'

function opened() {
  const v = makeVault()
  const h = openVault(v.path, 'rw')
  checkHeaderMac(h, v.dek)
  const store = ItemStore.open(h, v.dek)
  return { ...v, h, store }
}

function reopen(path: string, dek: Buffer) {
  const h = openVault(path, 'rw')
  checkHeaderMac(h, dek)
  return { h, store: ItemStore.open(h, dek) }
}

const code = (fn: () => unknown) => {
  try {
    fn()
  } catch (e) {
    return (e as { code: string }).code
  }
  return 'ok'
}

describe('projects (AC-38, AC-45)', () => {
  it('a new project gets dev, staging, and prod', () => {
    const { store } = opened()
    const pid = store.saveProject({ name: 'acme-api' })
    const envs = store.list().filter((m) => m.kind === 'environment' && m.projectId === pid)
    expect(envs.map((e) => e.name).sort()).toEqual(['dev', 'prod', 'staging'])
  })

  it('names are unique case-insensitively after trimming; nothing is saved on a clash', () => {
    const { store } = opened()
    store.saveProject({ name: 'acme-api' })
    const before = store.list().length
    expect(code(() => store.saveProject({ name: '  ACME-API ' }))).toBe('NAME_TAKEN')
    expect(store.list()).toHaveLength(before)
  })

  it('renaming a project to its own name is allowed; pinned round-trips through a reopen', () => {
    const v = opened()
    const pid = v.store.saveProject({ name: 'acme-api' })
    v.store.saveProject({ id: pid, name: 'Acme-API', pinned: true })
    closeVault(v.h)
    const r = reopen(v.path, v.dek)
    expect(r.store.list().find((m) => m.id === pid)).toMatchObject({
      name: 'Acme-API',
      pinned: true,
    })
    closeVault(r.h)
  })
})

describe('environments (AC-32, AC-45)', () => {
  it('saves ordered KEY rows; KEY names live in meta and values only in the secret blob', () => {
    const v = opened()
    const pid = v.store.saveProject({ name: 'acme-api' })
    const eid = v.store.saveEnv({
      projectId: pid,
      name: 'qa',
      rows: [
        { key: 'STRIPE_SECRET_KEY', value: 'sk_test_SECRETVALUE' },
        { key: 'LOG_LEVEL', value: 'debug' },
      ],
    })
    const k = subkeys(v.dek, v.header.vaultId)
    const id = uuidToBytes(eid)
    const meta = readAllMeta(v.h).find((r) => r.id.equals(id))!.meta
    const metaPlain = openItem(k.meta, v.header.vaultId, id, 'meta', meta).toString()
    expect(metaPlain).toContain('STRIPE_SECRET_KEY')
    expect(metaPlain).not.toContain('sk_test_SECRETVALUE')
    const secretPlain = openItem(
      k.secret,
      v.header.vaultId,
      id,
      'secret',
      readSecret(v.h, id),
    ).toString()
    expect(secretPlain).toContain('sk_test_SECRETVALUE')
    expect(v.store.list().find((m) => m.id === eid)?.keys).toEqual([
      'STRIPE_SECRET_KEY',
      'LOG_LEVEL',
    ])
  })

  it('an omitted value keeps the stored one; a changed value sets rotated; a dropped row is removed', () => {
    const { store } = opened()
    const pid = store.saveProject({ name: 'p' })
    const eid = store.saveEnv({
      projectId: pid,
      name: 'qa',
      rows: [
        { key: 'A', value: '1' },
        { key: 'B', value: '2' },
        { key: 'C', value: '3' },
      ],
    })
    store.saveEnv({
      id: eid,
      projectId: pid,
      name: 'qa',
      rows: [{ key: 'A' }, { key: 'B', value: '20' }],
    })
    expect(store.readSecret(eid)).toMatchObject({ values: { A: '1', B: '20' } })
    const m = store.list().find((x) => x.id === eid)!
    expect(m.keys).toEqual(['A', 'B'])
    expect(Object.keys(m.rotated ?? {})).toEqual(['B'])
  })

  it('a duplicate KEY is INVALID_INPUT; a taken env name in the project is NAME_TAKEN', () => {
    const { store } = opened()
    const pid = store.saveProject({ name: 'p' })
    expect(
      code(() =>
        store.saveEnv({
          projectId: pid,
          name: 'x',
          rows: [
            { key: 'A', value: '1' },
            { key: 'A', value: '2' },
          ],
        }),
      ),
    ).toBe('INVALID_INPUT')
    expect(code(() => store.saveEnv({ projectId: pid, name: 'PROD', rows: [] }))).toBe('NAME_TAKEN')
    const other = store.saveProject({ name: 'q' })
    expect(code(() => store.saveEnv({ projectId: other, name: 'qa', rows: [] }))).toBe('ok')
  })

  it('an omitted value for a KEY that was never stored is INVALID_INPUT', () => {
    const { store } = opened()
    const pid = store.saveProject({ name: 'p' })
    expect(code(() => store.saveEnv({ projectId: pid, name: 'qa', rows: [{ key: 'NEW' }] }))).toBe(
      'INVALID_INPUT',
    )
  })

  it('an unknown project is NOT_FOUND', () => {
    const { store } = opened()
    expect(
      code(() => store.saveEnv({ projectId: crypto.randomUUID(), name: 'qa', rows: [] })),
    ).toBe('NOT_FOUND')
  })
})

describe('logins and notes (AC-32)', () => {
  it('a login save writes only the fields sent; an unsent password keeps its stored value', () => {
    const { store } = opened()
    const id = store.saveLogin({ title: 'GitHub', username: 'jq', password: 'hunter2', notes: '' })
    store.saveLogin({ id, title: 'GitHub (work)' })
    expect(store.readSecret(id)).toEqual({ password: 'hunter2', notes: '' })
    expect(store.list().find((m) => m.id === id)).toMatchObject({
      title: 'GitHub (work)',
      username: 'jq',
      hasTotp: false,
    })
  })

  it('a note requires a project on create, links to a project, and legacy standalone notes stay readable', () => {
    const v = opened()
    const { store } = v
    const pid = store.saveProject({ name: 'p' })
    const pid2 = store.saveProject({ name: 'q' })
    expect(code(() => store.saveNote({ title: 'Orphan', body: '# Hi' }))).toBe('INVALID_INPUT')
    const nid = store.saveNote({ title: 'Runbook', projectId: pid, body: '# Hi' })
    expect(store.list().find((m) => m.id === nid)?.projectId).toBe(pid)
    store.saveNote({ id: nid, title: 'Runbook', projectId: pid2 })
    expect(store.list().find((m) => m.id === nid)?.projectId).toBe(pid2)
    expect(store.readSecret(nid)).toEqual({ body: '# Hi' })
    expect(code(() => store.saveNote({ title: 'x', projectId: crypto.randomUUID() }))).toBe(
      'NOT_FOUND',
    )

    // Legacy standalone note (no projectId) on disk loads and can still be updated by id.
    const legacyId = crypto.randomUUID()
    const ts = new Date().toISOString()
    ;(
      store as unknown as {
        write: (id: string, meta: unknown, secret: object) => void
      }
    ).write(
      legacyId,
      NoteMeta.parse({ kind: 'note', title: 'Legacy', createdAt: ts, updatedAt: ts }),
      {
        body: '- [ ] item',
      },
    )
    closeVault(v.h)
    const r = reopen(v.path, v.dek)
    expect(r.store.list().find((m) => m.id === legacyId)).toMatchObject({
      kind: 'note',
      title: 'Legacy',
    })
    expect(r.store.readSecret(legacyId)).toEqual({ body: '- [ ] item' })
    r.store.saveNote({ id: legacyId, title: 'Legacy', body: '- [x] item' })
    expect(r.store.readSecret(legacyId)).toEqual({ body: '- [x] item' })
    closeVault(r.h)
  })

  it('the list never carries a secret field', () => {
    const { store } = opened()
    const pid = store.saveProject({ name: 'p' })
    store.saveLogin({ title: 'GitHub', password: 'hunter2', notes: 'pin 1234' })
    store.saveNote({ title: 'n', projectId: pid, body: 'body text' })
    const json = JSON.stringify(store.list())
    for (const s of ['hunter2', 'pin 1234', 'body text', 'password', '"body"', '"values"']) {
      expect(json).not.toContain(s)
    }
  })
})

describe('copies and Recent (AC-47, AC-39)', () => {
  it('markCopied stamps lastCopiedAt on logins and environments and survives a reopen', () => {
    const v = opened()
    const id = v.store.saveLogin({ title: 'GitHub', password: 'x' })
    v.store.markCopied(id)
    const stamped = v.store.list().find((m) => m.id === id)!.lastCopiedAt
    expect(stamped).toBeTruthy()
    closeVault(v.h)
    const r = reopen(v.path, v.dek)
    expect(r.store.list().find((m) => m.id === id)!.lastCopiedAt).toBe(stamped)
    closeVault(r.h)
  })
})

describe('damaged rows (database.md Failure)', () => {
  it('one corrupt item shows as damaged and every other item still loads', () => {
    const v = opened()
    const good = v.store.saveLogin({ title: 'Good', password: 'x' })
    const bad = v.store.saveLogin({ title: 'Bad', password: 'y' })
    closeVault(v.h)
    tamper(v.path, (db) =>
      db.prepare('UPDATE items SET meta = ? WHERE id = ?').run(randomBytes(92), uuidToBytes(bad)),
    )
    const r = reopen(v.path, v.dek)
    const list = r.store.list()
    expect(list.find((m) => m.id === good)).toMatchObject({ title: 'Good' })
    expect(list.find((m) => m.id === bad)).toMatchObject({ damaged: true })
    expect(code(() => r.store.readSecret(bad))).toBe('CORRUPT_ENTRY')
    closeVault(r.h)
  })
})

describe('keys', () => {
  it('close zeroes the item subkeys', () => {
    const { store } = opened()
    const keys = store.keysForTest()
    store.close()
    for (const k of keys) expect(k.every((b) => b === 0)).toBe(true)
  })
})

describe('Stage 4: paste, diff, move (AC-10, AC-12, AC-40)', () => {
  function project() {
    const o = opened()
    const pid = o.store.saveProject({ name: 'acme-api' })
    const env = (name: string) =>
      o.store.list().find((m) => m.projectId === pid && m.name === name)!.id
    return { ...o, pid, env }
  }

  it('a paste merges into the environment: pasted keys set, others kept, order kept', () => {
    const { store, pid, env } = project()
    const dev = env('dev')
    store.saveEnv({
      id: dev,
      projectId: pid,
      name: 'dev',
      rows: [
        { key: 'KEEP', value: 'k' },
        { key: 'A', value: 'old' },
      ],
    })
    const r = store.importPaste(dev, [
      { key: 'A', value: 'new' },
      { key: 'B', value: 'b' },
    ])
    expect(r).toEqual({ saved: 2 })
    expect(store.readSecret(dev)).toMatchObject({ values: { KEEP: 'k', A: 'new', B: 'b' } })
    expect(store.list().find((m) => m.id === dev)?.keys).toEqual(['KEEP', 'A', 'B'])
  })

  it('diff marks keys added, removed, changed, and same, without values', () => {
    const { store, pid, env } = project()
    store.saveEnv({
      id: env('staging'),
      projectId: pid,
      name: 'staging',
      rows: [
        { key: 'A', value: '1' },
        { key: 'B', value: '2' },
        { key: 'C', value: '3' },
      ],
    })
    store.saveEnv({
      id: env('prod'),
      projectId: pid,
      name: 'prod',
      rows: [
        { key: 'A', value: '1' },
        { key: 'B', value: '20' },
        { key: 'D', value: '4' },
      ],
    })
    const d = store.diff(env('staging'), env('prod'))
    expect(d).toEqual([
      { key: 'A', mark: 'same' },
      { key: 'B', mark: 'changed' },
      { key: 'C', mark: 'removed' },
      { key: 'D', mark: 'added' },
    ])
    expect(JSON.stringify(d)).not.toMatch(/"(1|2|3|4|20)"/)
  })

  it('diff across projects is INVALID_INPUT', () => {
    const { store, env } = project()
    const other = store.saveProject({ name: 'billing' })
    const odev = store.list().find((m) => m.projectId === other && m.name === 'dev')!.id
    expect(code(() => store.diff(env('dev'), odev))).toBe('INVALID_INPUT')
  })

  it('moving a KEY removes it from the source and adds it to the target in one transaction', () => {
    const v = project()
    const { store, pid, env } = v
    store.saveEnv({
      id: env('dev'),
      projectId: pid,
      name: 'dev',
      rows: [
        { key: 'FLAG', value: 'on' },
        { key: 'X', value: 'x' },
      ],
    })
    store.moveKey(env('dev'), env('staging'), 'FLAG')
    expect(store.readSecret(env('dev'))).toEqual({ values: { X: 'x' } })
    expect(store.readSecret(env('staging'))).toEqual({ values: { FLAG: 'on' } })
    expect(store.list().find((m) => m.id === env('staging'))?.keys).toEqual(['FLAG'])
    closeVault(v.h)
    const r = reopen(v.path, v.dek)
    expect(r.store.readSecret(env('staging'))).toEqual({ values: { FLAG: 'on' } })
    closeVault(r.h)
  })

  it('a KEY already in the target is KEY_EXISTS unless replace is set', () => {
    const { store, pid, env } = project()
    store.saveEnv({
      id: env('dev'),
      projectId: pid,
      name: 'dev',
      rows: [{ key: 'K', value: 'dev' }],
    })
    store.saveEnv({
      id: env('prod'),
      projectId: pid,
      name: 'prod',
      rows: [{ key: 'K', value: 'prod' }],
    })
    expect(code(() => store.moveKey(env('dev'), env('prod'), 'K'))).toBe('KEY_EXISTS')
    expect(store.readSecret(env('dev'))).toEqual({ values: { K: 'dev' } })
    store.moveKey(env('dev'), env('prod'), 'K', true)
    expect(store.readSecret(env('prod'))).toMatchObject({ values: { K: 'dev' } })
    expect(store.readSecret(env('dev'))).toEqual({ values: {} })
  })

  it('moving to the same environment, another project, or a missing KEY is refused', () => {
    const { store, env } = project()
    const other = store.saveProject({ name: 'billing' })
    const odev = store.list().find((m) => m.projectId === other && m.name === 'dev')!.id
    expect(code(() => store.moveKey(env('dev'), env('dev'), 'A'))).toBe('INVALID_INPUT')
    expect(code(() => store.moveKey(env('dev'), odev, 'A'))).toBe('INVALID_INPUT')
    expect(code(() => store.moveKey(env('dev'), env('prod'), 'MISSING'))).toBe('NOT_FOUND')
  })
})

describe('KEY names that shadow Object built-ins (Stage 3 review)', () => {
  it('constructor, toString, and valueOf are ordinary keys: an omitted value is still checked', () => {
    const { store } = opened()
    const pid = store.saveProject({ name: 'p' })
    expect(
      code(() => store.saveEnv({ projectId: pid, name: 'qa', rows: [{ key: 'constructor' }] })),
    ).toBe('INVALID_INPUT')
    const id = store.saveEnv({
      projectId: pid,
      name: 'qa',
      rows: [
        { key: 'constructor', value: 'c' },
        { key: 'toString', value: 't' },
      ],
    })
    expect(store.readSecret(id)).toEqual({ values: { constructor: 'c', toString: 't' } })
    expect(store.list().find((m) => m.id === id)?.rotated).toEqual({})
    store.saveEnv({
      id,
      projectId: pid,
      name: 'qa',
      rows: [{ key: 'constructor' }, { key: 'valueOf', value: 'v' }],
    })
    expect(store.readSecret(id)).toMatchObject({ values: { constructor: 'c', valueOf: 'v' } })
  })
})

describe('Stage 4 review', () => {
  function project() {
    const o = opened()
    const pid = o.store.saveProject({ name: 'acme-api' })
    const env = (name: string) =>
      o.store.list().find((m) => m.projectId === pid && m.name === name)!.id
    return { ...o, pid, env }
  }

  it('diff marks built-in-named keys added and removed, not changed', () => {
    const { store, pid, env } = project()
    store.saveEnv({
      id: env('dev'),
      projectId: pid,
      name: 'dev',
      rows: [{ key: 'constructor', value: 'c' }],
    })
    store.saveEnv({
      id: env('prod'),
      projectId: pid,
      name: 'prod',
      rows: [{ key: 'toString', value: 't' }],
    })
    expect(store.diff(env('dev'), env('prod'))).toEqual([
      { key: 'constructor', mark: 'removed' },
      { key: 'toString', mark: 'added' },
    ])
  })

  it('moving a built-in-named KEY keeps its value', () => {
    const { store, pid, env } = project()
    store.saveEnv({
      id: env('dev'),
      projectId: pid,
      name: 'dev',
      rows: [{ key: 'valueOf', value: 'v' }],
    })
    store.moveKey(env('dev'), env('staging'), 'valueOf')
    expect(store.readSecret(env('staging'))).toEqual({ values: { valueOf: 'v' } })
  })

  it('replacing a value by a move stamps the target KEY as rotated', () => {
    let t = new Date('2026-01-01T00:00:00Z')
    const v = makeVault()
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)
    const store = ItemStore.open(h, v.dek, () => t)
    const pid = store.saveProject({ name: 'p' })
    const env = (n: string) => store.list().find((m) => m.projectId === pid && m.name === n)!.id
    store.saveEnv({ id: env('dev'), projectId: pid, name: 'dev', rows: [{ key: 'K', value: 'a' }] })
    store.saveEnv({
      id: env('prod'),
      projectId: pid,
      name: 'prod',
      rows: [{ key: 'K', value: 'b' }],
    })
    t = new Date('2026-02-01T00:00:00Z')
    store.moveKey(env('dev'), env('prod'), 'K', true)
    expect(store.list().find((m) => m.id === env('prod'))?.rotated).toEqual({ K: t.toISOString() })
  })

  it('a paste that would take an environment past 5,000 keys is FILE_TOO_LARGE and saves nothing', () => {
    const { store, env } = project()
    const rows = Array.from({ length: 5001 }, (_, i) => ({ key: `K${i}`, value: 'v' }))
    expect(code(() => store.importPaste(env('dev'), rows))).toBe('FILE_TOO_LARGE')
    expect(store.list().find((m) => m.id === env('dev'))?.keys).toEqual([])
  })
})

describe('delete with undo (AC-22)', () => {
  function timers() {
    const q: { fn: () => void; at: number }[] = []
    let now = 0
    return {
      set: (fn: () => void, ms: number) => {
        const t = { fn, at: now + ms }
        q.push(t)
        return t
      },
      clear: (t: unknown) => {
        const i = q.indexOf(t as (typeof q)[number])
        if (i >= 0) q.splice(i, 1)
      },
      advance(ms: number) {
        now += ms
        for (const t of [...q].filter((x) => x.at <= now)) {
          q.splice(q.indexOf(t), 1)
          t.fn()
        }
      },
    }
  }
  function withTimers() {
    const v = makeVault()
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)
    const t = timers()
    const store = ItemStore.open(h, v.dek, () => new Date(), {
      setTimer: t.set,
      clearTimer: t.clear,
    })
    return { ...v, h, store, t }
  }

  it('a delete issues no SQL inside its 8 s window and commits when it ends', () => {
    const v = withTimers()
    const id = v.store.saveLogin({ title: 'Old', password: 'x' })
    expect(v.store.deleteEntries([id])).toEqual({ undoSeconds: 8 })
    expect(readAllMeta(v.h)).toHaveLength(1)
    expect(v.store.list().find((m) => m.id === id)?.voidUntil).toBeTruthy()
    v.t.advance(7999)
    expect(readAllMeta(v.h)).toHaveLength(1)
    v.t.advance(1)
    expect(readAllMeta(v.h)).toHaveLength(0)
    expect(v.store.list().some((m) => m.id === id)).toBe(false)
  })

  it('undo inside the window restores the entry; undo after it is NOT_FOUND', () => {
    const v = withTimers()
    const id = v.store.saveLogin({ title: 'Old', password: 'x' })
    v.store.deleteEntries([id])
    v.store.undoDelete([id])
    v.t.advance(10_000)
    expect(readAllMeta(v.h)).toHaveLength(1)
    expect(v.store.list().find((m) => m.id === id)?.voidUntil).toBeUndefined()
    v.store.deleteEntries([id])
    v.t.advance(8000)
    expect(code(() => v.store.undoDelete([id]))).toBe('NOT_FOUND')
  })

  it('commitPending (the lock sequence) commits every pending delete at once', () => {
    const v = withTimers()
    const id = v.store.saveLogin({ title: 'Old', password: 'x' })
    v.store.deleteEntries([id])
    v.store.commitPending()
    expect(readAllMeta(v.h)).toHaveLength(0)
  })

  it('deleting a project takes its environments and notes together, and undo restores all of them', () => {
    const v = withTimers()
    const pid = v.store.saveProject({ name: 'acme' })
    const nid = v.store.saveNote({ title: 'Runbook', projectId: pid, body: 'b' })
    v.store.deleteProject(pid)
    expect(v.store.list().every((m) => Boolean(m.voidUntil))).toBe(true)
    v.store.undoDelete([pid])
    expect(v.store.list().every((m) => !m.voidUntil)).toBe(true)
    v.store.deleteProject(pid)
    v.t.advance(8000)
    expect(v.store.list()).toHaveLength(0)
    expect(readAllMeta(v.h)).toHaveLength(0)
    expect(code(() => v.store.readSecret(nid))).toBe('NOT_FOUND')
  })

  it('absorbing a pending note delete does not cancel an unrelated entry in the same delete batch', () => {
    const v = withTimers()
    const lid = v.store.saveLogin({ title: 'KeepUntilTimer', password: 'x' })
    const pid = v.store.saveProject({ name: 'acme' })
    const nid = v.store.saveNote({ title: 'Runbook', projectId: pid, body: 'b' })
    v.store.deleteEntries([lid, nid])
    v.store.deleteProject(pid)
    v.t.advance(8000)
    expect(v.store.list().some((m) => m.id === lid || m.id === pid || m.id === nid)).toBe(false)
  })

  it('the last environment of a project cannot be deleted', () => {
    const v = withTimers()
    const pid = v.store.saveProject({ name: 'acme' })
    const envs = v.store.list().filter((m) => m.projectId === pid)
    v.store.deleteEnv(envs[0]!.id)
    v.store.deleteEnv(envs[1]!.id)
    expect(code(() => v.store.deleteEnv(envs[2]!.id))).toBe('LAST_ENVIRONMENT')
  })

  it('entry:delete takes logins and notes only; unknown ids are NOT_FOUND', () => {
    const v = withTimers()
    const pid = v.store.saveProject({ name: 'acme' })
    expect(code(() => v.store.deleteEntries([pid]))).toBe('INVALID_INPUT')
    expect(code(() => v.store.deleteEntries([crypto.randomUUID()]))).toBe('NOT_FOUND')
  })
})

describe('delete races (Stage 5 review)', () => {
  function withTimers() {
    const q: { fn: () => void; at: number }[] = []
    let now = 0
    const v = makeVault()
    const h = openVault(v.path, 'rw')
    checkHeaderMac(h, v.dek)
    const store = ItemStore.open(h, v.dek, () => new Date(), {
      setTimer: (fn, ms) => {
        const t = { fn, at: now + ms }
        q.push(t)
        return t
      },
      clearTimer: (t) => {
        const i = q.indexOf(t as (typeof q)[number])
        if (i >= 0) q.splice(i, 1)
      },
    })
    const advance = (ms: number) => {
      now += ms
      for (const t of [...q].filter((x) => x.at <= now)) {
        q.splice(q.indexOf(t), 1)
        t.fn()
      }
    }
    return { ...v, h, store, advance }
  }

  it('a project delete absorbs its pending environment deletes, so undoing one cannot orphan it', () => {
    const { store, h, advance } = withTimers()
    const pid = store.saveProject({ name: 'acme' })
    const envs = store.list().filter((m) => m.projectId === pid)
    store.deleteEnv(envs[0]!.id)
    store.deleteProject(pid)
    expect(code(() => store.undoDelete([envs[0]!.id]))).toBe('ok') // undoes the whole project group
    advance(10_000)
    expect(store.list().filter((m) => m.projectId === pid)).toHaveLength(3)
    store.deleteEnv(envs[0]!.id)
    store.deleteProject(pid)
    advance(10_000)
    expect(readAllMeta(h)).toHaveLength(0)
  })

  it('saving into a project that is pending deletion is NOT_FOUND', () => {
    const { store } = withTimers()
    const pid = store.saveProject({ name: 'acme' })
    store.deleteProject(pid)
    expect(code(() => store.saveNote({ title: 'n', projectId: pid }))).toBe('NOT_FOUND')
    expect(code(() => store.saveEnv({ projectId: pid, name: 'qa', rows: [] }))).toBe('NOT_FOUND')
  })

  it('duplicate ids in one delete are collapsed', () => {
    const { store, advance, h } = withTimers()
    const id = store.saveLogin({ title: 'x', password: 'p' })
    store.deleteEntries([id, id])
    advance(8000)
    expect(readAllMeta(h)).toHaveLength(0)
  })

  it('a failed commit when the window ends restores the entry instead of looping', () => {
    const { store, h, advance } = withTimers()
    const id = store.saveLogin({ title: 'x', password: 'p' })
    store.deleteEntries([id])
    h.db.close() // every write now fails
    expect(
      EnvMeta.parse({
        kind: 'environment',
        projectId: '3f8a1c2e-4b5d-4e6f-8a9b-0c1d2e3f4a5b',
        name: 'prod',
        keys: ['A'],
        rotated: {},
        expires: { A: '2027-01-01' },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }).expires,
    ).toEqual({ A: '2027-01-01' })
    expect(() => advance(8000)).not.toThrow()
    expect(store.list().find((m) => m.id === id)?.voidUntil).toBeUndefined()
    expect(code(() => store.undoDelete([id]))).toBe('NOT_FOUND')
  })

  it('commitPending keeps going when one group fails', () => {
    const { store, h } = withTimers()
    const a = store.saveLogin({ title: 'a', password: 'p' })
    const b = store.saveLogin({ title: 'b', password: 'p' })
    store.deleteEntries([a])
    store.deleteEntries([b])
    const original = (store as unknown as { commit: (p: unknown) => void }).commit.bind(store)
    let calls = 0
    ;(store as unknown as { commit: (p: unknown) => void }).commit = (p) => {
      if (calls++ === 0) throw new Error('first group fails')
      original(p)
    }
    expect(
      EnvMeta.parse({
        kind: 'environment',
        projectId: '3f8a1c2e-4b5d-4e6f-8a9b-0c1d2e3f4a5b',
        name: 'prod',
        keys: ['A'],
        rotated: {},
        expires: { A: '2027-01-01' },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }).expires,
    ).toEqual({ A: '2027-01-01' })
    expect(() => store.commitPending()).not.toThrow()
    expect(readAllMeta(h).map((r) => r.id.length)).toHaveLength(1)
  })
})

describe('import naming (Stage 7 review)', () => {
  it('a 128-character clashing project name is trimmed so " (imported)" fits', () => {
    const { store } = opened()
    const long = 'p'.repeat(128)
    store.saveProject({ name: long })
    const meta = Buffer.from(
      JSON.stringify({
        kind: 'project',
        name: long,
        pinned: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    )
    const r = store.importItems([{ id: Buffer.alloc(16, 1), meta, secret: Buffer.from('{}') }])
    expect(r).toEqual({ imported: 1, damaged: 0, renamed: 1 })
    const names = store
      .list()
      .filter((m) => m.kind === 'project')
      .map((m) => m.name!)
    expect(names.some((n) => n.endsWith(' (imported)') && n.length === 128)).toBe(true)
  })
})

import { readFileSync } from 'node:fs'
import { EnvMeta } from './items'

describe('expiry dates, duplication, and value history (v1.1 + v1.2)', () => {
  it('EnvMeta rejects an expires key not listed in keys (ADR 0004 Confirmation)', () => {
    expect(
      EnvMeta.parse({
        kind: 'environment',
        projectId: '3f8a1c2e-4b5d-4e6f-8a9b-0c1d2e3f4a5b',
        name: 'prod',
        keys: ['A'],
        rotated: {},
        expires: { A: '2027-01-01' },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }).expires,
    ).toEqual({ A: '2027-01-01' })
    expect(() =>
      EnvMeta.parse({
        kind: 'environment',
        projectId: '3f8a1c2e-4b5d-4e6f-8a9b-0c1d2e3f4a5b',
        name: 'prod',
        keys: ['A'],
        rotated: {},
        expires: { B: '2027-01-01' },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    ).toThrow()
  })

  it('Login and KEY expiry dates persist, clear on null, and carry across moveKey (AC-64)', () => {
    const v = opened()
    const lid = v.store.saveLogin({ title: 'GH', password: 'pw1', expiresAt: '2027-03-01' })
    expect(v.store.list().find((m) => m.id === lid)?.expiresAt).toBe('2027-03-01')
    v.store.saveLogin({ id: lid, title: 'GH', expiresAt: null })
    expect(v.store.list().find((m) => m.id === lid)?.expiresAt).toBeUndefined()

    const pid = v.store.saveProject({ name: 'acme' })
    const envs = v.store.list().filter((m) => m.kind === 'environment' && m.projectId === pid)
    const dev = envs.find((e) => e.name === 'dev')!
    const prod = envs.find((e) => e.name === 'prod')!
    v.store.saveEnv({
      id: dev.id,
      projectId: pid,
      name: 'dev',
      rows: [{ key: 'API_KEY', value: 'v1', expiresAt: '2027-02-01' }],
    })
    v.store.moveKey(dev.id, prod.id, 'API_KEY')
    expect(v.store.list().find((m) => m.id === dev.id)?.expires).toBeUndefined()
    expect(v.store.list().find((m) => m.id === prod.id)?.expires).toEqual({
      API_KEY: '2027-02-01',
    })
    closeVault(v.h)
  })

  it('tracks Login password and TOTP history, skips unchanged saves, restores, and clears securely (AC-74..79)', () => {
    const v = opened()
    const lid = v.store.saveLogin({
      title: 'Bank',
      password: 'OLD_SECRET_VALUE_ZZZ',
      totp: { secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA1' },
    })
    // Saving identical password adds no history.
    v.store.saveLogin({ id: lid, title: 'Bank', password: 'OLD_SECRET_VALUE_ZZZ' })
    expect(v.store.list().find((m) => m.id === lid)?.historyAt).toBeUndefined()

    // Changing password and replacing TOTP pushes old values.
    v.store.saveLogin({
      id: lid,
      title: 'Bank',
      password: 'NEW_SECRET_VALUE_AAA',
      totp: { secret: 'NB2W45DFOIZA====', digits: 6, period: 30, algorithm: 'SHA1' },
    })
    const meta = v.store.list().find((m) => m.id === lid)!
    expect(JSON.stringify(meta)).not.toContain('OLD_SECRET_VALUE_ZZZ')
    expect(JSON.stringify(meta)).not.toContain('JBSWY3DPEHPK3PXP')
    expect(v.store.readHistoryValue(lid, 'password', 0)).toBe('OLD_SECRET_VALUE_ZZZ')
    expect(v.store.readHistoryValue(lid, 'totp', 0)).toBe('JBSWY3DPEHPK3PXP')

    // Restoring password pushes current and skips no-op when restoring equal value.
    v.store.restoreHistory(lid, 'password', 0)
    expect(v.store.readSecret(lid)).toMatchObject({ password: 'OLD_SECRET_VALUE_ZZZ' })
    expect(v.store.readHistoryValue(lid, 'password', 0)).toBe('NEW_SECRET_VALUE_AAA')
    const countBeforeNoop = v.store.list().find((m) => m.id === lid)?.historyAt
    v.store.saveLogin({ id: lid, title: 'Bank', password: 'OLD_SECRET_VALUE_ZZZ' })
    expect(v.store.list().find((m) => m.id === lid)?.historyAt).toEqual(countBeforeNoop)

    // Delete a single password history entry leaves remaining password + TOTP history intact.
    v.store.deleteHistory(lid, 'password', 0)
    expect(v.store.readHistoryValue(lid, 'password', 0)).toBe('OLD_SECRET_VALUE_ZZZ')
    v.store.deleteHistory(lid, 'password', 0)
    expect(code(() => v.store.readHistoryValue(lid, 'password', 0))).toBe('NOT_FOUND')
    expect(v.store.readHistoryValue(lid, 'totp', 0)).toBe('JBSWY3DPEHPK3PXP')

    // Duplicate strips TOTP and all history, keeps password & expiry (AC-61, AC-75).
    v.store.saveLogin({ id: lid, title: 'Bank', expiresAt: '2027-05-01' })
    const dupId = v.store.duplicateEntry(lid)
    const dupMeta = v.store.list().find((m) => m.id === dupId)!
    expect(dupMeta.title).toBe('Bank (copy)')
    expect(dupMeta.hasTotp).toBe(false)
    expect(dupMeta.expiresAt).toBe('2027-05-01')
    expect(dupMeta.historyAt).toBeUndefined()
    expect(v.store.duplicateEntry(lid)).not.toBe(dupId)
    expect(
      v.store.list().filter((m) => m.kind === 'login' && m.title?.startsWith('Bank (copy')).length,
    ).toBe(2)

    // Export keeps history and clear removes it from live vault (secure_delete).
    v.store.saveLogin({ id: lid, title: 'Bank', password: 'NEW_SECRET_VALUE_AAA' })
    const exported = v.store.exportItems()
    v.store.deleteHistory(lid)
    expect(v.store.list().find((m) => m.id === lid)?.historyAt).toBeUndefined()
    expect(readFileSync(v.path).includes('NEW_SECRET_VALUE_AAA')).toBe(false)

    const imported = v.store.importItems(exported)
    expect(imported.imported).toBeGreaterThanOrEqual(2)
    const importedLogin = v.store
      .list()
      .find((m) => m.kind === 'login' && m.title === 'Bank' && m.id !== lid)!
    expect(v.store.readHistoryValue(importedLogin.id, 'password', 0)).toBe('OLD_SECRET_VALUE_ZZZ')
    expect(v.store.readHistoryValue(importedLogin.id, 'totp', 0)).toBe('JBSWY3DPEHPK3PXP')
    closeVault(v.h)
  })

  it('tracks Env KEY rename, Removed KEYs, re-add, restore without touching expiry, and env duplicate (AC-62, AC-75, AC-77, AC-82)', () => {
    const v = opened()
    const pid = v.store.saveProject({ name: 'svc' })
    const dev = v.store
      .list()
      .find((m) => m.kind === 'environment' && m.projectId === pid && m.name === 'dev')!
    v.store.saveEnv({
      id: dev.id,
      projectId: pid,
      name: 'dev',
      rows: [{ key: 'TOKEN', value: 'tok-1', expiresAt: '2027-06-01' }],
    })
    v.store.saveEnv({
      id: dev.id,
      projectId: pid,
      name: 'dev',
      rows: [{ key: 'TOKEN', value: 'tok-2' }],
    })
    // Rename unrevealed KEY preserves unrevealed value, expiry, rotated, and history.
    v.store.saveEnv({
      id: dev.id,
      projectId: pid,
      name: 'dev',
      rows: [{ key: 'API_TOKEN', renamedFrom: 'TOKEN' }],
    })
    expect(v.store.envRows(dev.id)).toEqual([{ key: 'API_TOKEN', value: 'tok-2' }])
    expect(v.store.list().find((m) => m.id === dev.id)?.expires).toEqual({
      API_TOKEN: '2027-06-01',
    })
    expect(v.store.readHistoryValue(dev.id, 'value', 0, 'API_TOKEN')).toBe('tok-1')

    // Delete KEY row keeps last value under Removed KEYs; restore brings KEY back.
    v.store.saveEnv({ id: dev.id, projectId: pid, name: 'dev', rows: [] })
    const afterDel = v.store.list().find((m) => m.id === dev.id)!
    expect(afterDel.keys).toEqual([])
    expect(afterDel.historyAt).toHaveProperty('API_TOKEN')
    expect(v.store.readHistoryValue(dev.id, 'value', 0, 'API_TOKEN')).toBe('tok-2')

    v.store.restoreHistory(dev.id, 'value', 0, 'API_TOKEN')
    expect(v.store.envRows(dev.id)).toEqual([{ key: 'API_TOKEN', value: 'tok-2' }])

    // Duplicate env: copyValues false vs true.
    v.store.saveEnv({
      id: dev.id,
      projectId: pid,
      name: 'dev',
      rows: [{ key: 'API_TOKEN', value: 'tok-2', expiresAt: '2027-06-01' }],
    })
    const emptyCopyId = v.store.duplicateEnv(dev.id, 'dev-empty', false)
    expect(v.store.envRows(emptyCopyId)).toEqual([{ key: 'API_TOKEN', value: '' }])
    expect(v.store.list().find((m) => m.id === emptyCopyId)?.expires).toBeUndefined()

    const fullCopyId = v.store.duplicateEnv(dev.id, 'dev-full', true)
    expect(v.store.envRows(fullCopyId)).toEqual([{ key: 'API_TOKEN', value: 'tok-2' }])
    expect(v.store.list().find((m) => m.id === fullCopyId)?.expires).toEqual({
      API_TOKEN: '2027-06-01',
    })
    expect(v.store.list().find((m) => m.id === fullCopyId)?.historyAt).toBeUndefined()
    expect(code(() => v.store.duplicateEnv(dev.id, 'DEV-FULL', false))).toBe('NAME_TAKEN')
    closeVault(v.h)
  })

  it('preserves history cleanly on simultaneous swap and chained KEY renames', () => {
    const v = opened()
    const pid = v.store.saveProject({ name: 'swap-proj' })
    const dev = v.store
      .list()
      .find((m) => m.kind === 'environment' && m.projectId === pid && m.name === 'dev')!
    v.store.saveEnv({
      id: dev.id,
      projectId: pid,
      name: 'dev',
      rows: [
        { key: 'KEY_A', value: 'a1' },
        { key: 'KEY_B', value: 'b1' },
        { key: 'KEY_C', value: 'c1' },
      ],
    })
    v.store.saveEnv({
      id: dev.id,
      projectId: pid,
      name: 'dev',
      rows: [
        { key: 'KEY_A', value: 'a2' },
        { key: 'KEY_B', value: 'b2' },
        { key: 'KEY_C', value: 'c2' },
      ],
    })

    // Swap KEY_A <-> KEY_B in a single save without touching values.
    v.store.saveEnv({
      id: dev.id,
      projectId: pid,
      name: 'dev',
      rows: [
        { key: 'KEY_B', renamedFrom: 'KEY_A' },
        { key: 'KEY_A', renamedFrom: 'KEY_B' },
        { key: 'KEY_C' },
      ],
    })
    expect(v.store.envRows(dev.id)).toEqual([
      { key: 'KEY_B', value: 'a2' },
      { key: 'KEY_A', value: 'b2' },
      { key: 'KEY_C', value: 'c2' },
    ])
    expect(v.store.readHistoryValue(dev.id, 'value', 0, 'KEY_B')).toBe('a1')
    expect(v.store.readHistoryValue(dev.id, 'value', 0, 'KEY_A')).toBe('b1')
    const hist1 = v.store.list().find((m) => m.id === dev.id)?.historyAt as
      Record<string, string[]> | undefined
    expect(hist1?.KEY_B).toHaveLength(1)
    expect(hist1?.KEY_A).toHaveLength(1)

    // Chained rename KEY_C -> KEY_A while KEY_A -> KEY_D in one save.
    v.store.saveEnv({
      id: dev.id,
      projectId: pid,
      name: 'dev',
      rows: [
        { key: 'KEY_A', renamedFrom: 'KEY_C' },
        { key: 'KEY_D', renamedFrom: 'KEY_A' },
        { key: 'KEY_B' },
      ],
    })
    expect(v.store.envRows(dev.id)).toEqual([
      { key: 'KEY_A', value: 'c2' },
      { key: 'KEY_D', value: 'b2' },
      { key: 'KEY_B', value: 'a2' },
    ])
    expect(v.store.readHistoryValue(dev.id, 'value', 0, 'KEY_A')).toBe('c1')
    expect(v.store.readHistoryValue(dev.id, 'value', 0, 'KEY_D')).toBe('b1')
    expect(v.store.readHistoryValue(dev.id, 'value', 0, 'KEY_B')).toBe('a1')
    const hist2 = v.store.list().find((m) => m.id === dev.id)?.historyAt as
      Record<string, string[]> | undefined
    expect(hist2?.KEY_A).toHaveLength(1)
    expect(hist2?.KEY_D).toHaveLength(1)
    expect(hist2?.KEY_C).toBeUndefined()
    closeVault(v.h)
  })
})
