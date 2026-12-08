// Table-driven over the channel map (docs/technical/ipc.md, Proof: ipc/catalog.test.ts).
import { describe, expect, it } from 'vitest'
import { ANY, CHANNELS, type ChannelName, type State } from '../../shared/ipc/channels'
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
  'note:save': { title: 'Runbook' },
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
}

it('every channel has a valid sample payload that passes its schema', () => {
  for (const n of names) expect(CHANNELS[n].input.safeParse(VALID[n]).success, n).toBe(true)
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
