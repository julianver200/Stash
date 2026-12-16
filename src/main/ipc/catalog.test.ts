// Table-driven over the channel map (docs/technical/ipc.md, Proof: ipc/catalog.test.ts).
import { describe, expect, it } from 'vitest'
import { ANY, CHANNELS, EVENTS, type ChannelName, type State } from '../../shared/ipc/channels'
import { createGateway } from './gateway'

const URL = 'app://stash/index.html'
const U = '3f8a1c2e-4b5d-4e6f-8a9b-0c1d2e3f4a5b'
const names = Object.keys(CHANNELS) as ChannelName[]
const CODE: Record<State, string> = {
  UNINIT: 'UNINITIALIZED',
  LOCKED: 'LOCKED',
  UNLOCKING: 'BUSY',
  UNLOCKED: 'WRONG_STATE',
}

function gateway(state: State) {
  const g = createGateway({ state: () => state, isTrustedOrigin: (u) => u === URL })
  for (const n of names) g.register(n, (() => ({})) as never)
  return g
}

describe.each(names)('%s', (name) => {
  const def = CHANNELS[name]
  const okState = def.states[0]!

  it('rejects a non-object payload with INVALID_INPUT', async () => {
    expect(await gateway(okState).dispatch(name, URL, 'not an object')).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })
  })

  it('rejects an unknown extra key with INVALID_INPUT', async () => {
    expect(await gateway(okState).dispatch(name, URL, { __extra: 1 })).toMatchObject({
      ok: false,
      code: 'INVALID_INPUT',
    })
  })

  const disallowed = ANY.filter((s) => !def.states.includes(s))
  if (disallowed.length) {
    it.each(disallowed)('in state %s answers with its state code', async (s) => {
      // A schema-valid payload is needed to reach the state check; build one per channel.
      const valid = VALID[name]
      const r = await gateway(s).dispatch(name, URL, valid)
      expect(r).toEqual({ ok: false, code: CODE[s] })
    })
  }
})

/** One schema-valid payload per channel. Adding a channel without one fails this suite. */
const VALID: Record<ChannelName, unknown> = {
  'vault:status': {},
  'vault:create': { password: 'pw' },
  'vault:confirm-recovery': {
    groups: [
      { index: 1, value: 'ABCD' },
      { index: 2, value: '0123' },
    ],
  },
  'vault:cancel-pending': {},
  'vault:unlock': { password: 'pw' },
  'vault:lock': {},
  'settings:get': {},
  'settings:set': { theme: 'dark' },
  'entry:list': {},
  'entry:reveal': { id: U, field: 'password' },
  'entry:copy': { id: U, field: 'value', key: 'API_KEY' },
  'login:save': { title: 'GitHub' },
  'note:save': { title: 'Runbook', projectId: U },
  'project:save': { name: 'acme-api' },
  'env:save': { projectId: U, name: 'qa', rows: [{ key: 'A', value: '1' }] },
  'env:paste-preview': { text: 'A=1' },
  'env:import-paste': { id: U, text: 'A=1' },
  'env:copy-as-dotenv': { id: U },
  'env:diff': { left: U, right: U },
  'env:move-key': { from: U, to: U, key: 'A' },
  'entry:totp': { id: U },
  'generator:generate': {
    length: 16,
    sets: { upper: true, lower: true, digits: true, symbols: false },
    format: 'chars',
  },
  'entry:delete': { ids: [U] },
  'env:delete': { id: U },
  'project:delete': { id: U },
  'entry:undo-delete': { ids: [U] },
  'app:editor-dirty': { dirty: true },
  'app:keep-unlocked': {},
  'app:quit': {},
  'hotkey:set': { accelerator: 'CommandOrControl+Shift+Space' },
  'app:platform-notices': {},
  'vault:change-password': { current: 'a', next: 'b' },
  'vault:unlock-recovery': { code: 'ABCD', newPassword: 'b' },
  'vault:regenerate-recovery': { password: 'a' },
  'backup:list': {},
  'backup:restore': { index: 1 },
  'vault:set-aside-damaged': {},
  'vault:export': { exportPassword: 'x' },
  'vault:import': {},
  'vault:import-unlock': { importId: U, password: 'x' },
  'password:strength': { password: 'pw' },
  'entry:duplicate': { id: U },
  'env:duplicate': { id: U, name: 'qa', copyValues: false },
  'entry:restore-history': { id: U, field: 'password', index: 0 },
  'entry:delete-history': { id: U },
}

it('every channel has a valid sample payload that passes its schema', () => {
  for (const n of names) expect(CHANNELS[n].input.safeParse(VALID[n]).success, n).toBe(true)
})

describe('v1.1 and v1.2 schema extensions', () => {
  it('allows historyIndex 0..9 on entry:reveal and entry:copy and rejects out-of-range', () => {
    expect(
      CHANNELS['entry:reveal'].input.safeParse({ id: U, field: 'password', historyIndex: 0 })
        .success,
    ).toBe(true)
    expect(
      CHANNELS['entry:reveal'].input.safeParse({ id: U, field: 'totp', historyIndex: 9 }).success,
    ).toBe(true)
    expect(
      CHANNELS['entry:reveal'].input.safeParse({ id: U, field: 'password', historyIndex: -1 })
        .success,
    ).toBe(false)
    expect(
      CHANNELS['entry:reveal'].input.safeParse({ id: U, field: 'password', historyIndex: 10 })
        .success,
    ).toBe(false)
    expect(
      CHANNELS['entry:copy'].input.safeParse({ id: U, field: 'value', key: 'K', historyIndex: 2 })
        .success,
    ).toBe(true)
    expect(
      CHANNELS['entry:copy'].input.safeParse({ id: U, field: 'value', key: 'K', historyIndex: 10 })
        .success,
    ).toBe(false)
  })

  it('validates ISO calendar dates on login:save and env:save (with renamedFrom)', () => {
    expect(
      CHANNELS['login:save'].input.safeParse({ title: 'GitHub', expiresAt: '2026-12-31' }).success,
    ).toBe(true)
    expect(
      CHANNELS['login:save'].input.safeParse({ title: 'GitHub', expiresAt: null }).success,
    ).toBe(true)
    expect(
      CHANNELS['login:save'].input.safeParse({ title: 'GitHub', expiresAt: '2026-02-30' }).success,
    ).toBe(false)
    expect(
      CHANNELS['login:save'].input.safeParse({ title: 'GitHub', expiresAt: 'not-a-date' }).success,
    ).toBe(false)
    expect(
      CHANNELS['env:save'].input.safeParse({
        projectId: U,
        name: 'prod',
        rows: [{ key: 'NEW_KEY', renamedFrom: 'OLD_KEY', expiresAt: '2027-01-15' }],
      }).success,
    ).toBe(true)
    expect(
      CHANNELS['env:save'].input.safeParse({
        projectId: U,
        name: 'prod',
        rows: [{ key: 'NEW_KEY', renamedFrom: '__proto__' }],
      }).success,
    ).toBe(false)
  })

  it('validates passphrase mode on generator:generate', () => {
    expect(
      CHANNELS['generator:generate'].input.safeParse({
        format: 'passphrase',
        words: 7,
        separator: '-',
        capitalize: false,
      }).success,
    ).toBe(true)
    for (const sep of ['-', ' ', '.', '_']) {
      expect(
        CHANNELS['generator:generate'].input.safeParse({
          format: 'passphrase',
          words: 4,
          separator: sep,
          capitalize: true,
        }).success,
      ).toBe(true)
    }
    expect(
      CHANNELS['generator:generate'].input.safeParse({
        format: 'passphrase',
        words: 3,
        separator: '-',
        capitalize: false,
      }).success,
    ).toBe(false)
    expect(
      CHANNELS['generator:generate'].input.safeParse({
        format: 'passphrase',
        words: 13,
        separator: '-',
        capitalize: false,
      }).success,
    ).toBe(false)
    expect(
      CHANNELS['generator:generate'].input.safeParse({
        format: 'passphrase',
        words: 7,
        separator: '/',
        capitalize: false,
      }).success,
    ).toBe(false)
    expect(
      CHANNELS['generator:generate'].input.safeParse({
        format: 'passphrase',
        words: 7,
        separator: '-',
        capitalize: false,
        __extra: 1,
      }).success,
    ).toBe(false)
  })

  it('requires exactly one of index or preUpgrade on backup:restore', () => {
    expect(CHANNELS['backup:restore'].input.safeParse({ index: 1 }).success).toBe(true)
    expect(CHANNELS['backup:restore'].input.safeParse({ preUpgrade: true }).success).toBe(true)
    expect(CHANNELS['backup:restore'].input.safeParse({}).success).toBe(false)
    expect(CHANNELS['backup:restore'].input.safeParse({ index: 1, preUpgrade: true }).success).toBe(
      false,
    )
    expect(CHANNELS['backup:restore'].input.safeParse({ preUpgrade: false }).success).toBe(false)
    expect(CHANNELS['backup:restore'].input.safeParse({ index: 8 }).success).toBe(false)
    expect(
      CHANNELS['backup:restore'].input.safeParse({ preUpgrade: true, __extra: 1 }).success,
    ).toBe(false)
  })

  it('allows app:quit in every state (AC-81) and includes event:vault-health-updated', () => {
    expect(CHANNELS['app:quit'].states).toEqual(ANY)
    expect(EVENTS).toContain('event:vault-health-updated')
  })

  it('requires projectId on note:save create, forbids null, and allows checklist updates by id', () => {
    expect(CHANNELS['note:save'].input.safeParse({ title: 'Runbook', projectId: U }).success).toBe(
      true,
    )
    expect(CHANNELS['note:save'].input.safeParse({ title: 'Runbook' }).success).toBe(false)
    expect(
      CHANNELS['note:save'].input.safeParse({ title: 'Runbook', projectId: null }).success,
    ).toBe(false)
    expect(
      CHANNELS['note:save'].input.safeParse({ id: U, title: 'Runbook', body: 'x' }).success,
    ).toBe(true)
  })

  it('validates history restore and delete fields and indices', () => {
    expect(
      CHANNELS['entry:restore-history'].input.safeParse({
        id: U,
        field: 'value',
        key: 'API_KEY',
        index: 9,
      }).success,
    ).toBe(true)
    expect(
      CHANNELS['entry:restore-history'].input.safeParse({ id: U, field: 'notes', index: 0 })
        .success,
    ).toBe(false)
    expect(
      CHANNELS['entry:restore-history'].input.safeParse({ id: U, field: 'password', index: 10 })
        .success,
    ).toBe(false)
    expect(
      CHANNELS['entry:delete-history'].input.safeParse({ id: U, field: 'totp', index: 0 }).success,
    ).toBe(true)
    expect(CHANNELS['entry:delete-history'].input.safeParse({ id: U, field: 'url' }).success).toBe(
      false,
    )
  })
})

describe('rate-limited channels (AC-31)', () => {
  const limited = names.filter((n) => (CHANNELS[n] as { rateLimited?: boolean }).rateLimited)
  it('are exactly the ones ipc.md flags so far', () => {
    expect(limited.sort()).toEqual([
      'entry:copy',
      'entry:reveal',
      'entry:totp',
      'env:copy-as-dotenv',
    ])
  })
  it.each(limited)('%s refuses call 21 within one second with RATE_LIMITED', async (name) => {
    const g = createGateway({
      state: () => 'UNLOCKED',
      isTrustedOrigin: (u) => u === URL,
      now: () => 0,
    })
    g.register(name, (() => ({})) as never)
    const codes: string[] = []
    for (let i = 0; i < 21; i++) {
      const r = (await g.dispatch(name, URL, VALID[name])) as { ok: boolean; code?: string }
      codes.push(r.ok ? 'ok' : r.code!)
    }
    expect(codes.filter((c) => c === 'ok')).toHaveLength(20)
    expect(codes[20]).toBe('RATE_LIMITED')
  })
})
