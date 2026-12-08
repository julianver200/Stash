import { beforeAll, describe, expect, it, vi } from 'vitest'
import { methodName } from '../shared/ipc/api'
import { CHANNELS, EVENTS } from '../shared/ipc/channels'

const exposed: Record<string, Record<string, unknown>> = {}
const invoked: [string, unknown][] = []

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: Record<string, unknown>) => {
      exposed[key] = value
    },
  },
  ipcRenderer: {
    invoke: (channel: string, input: unknown) => {
      invoked.push([channel, input])
      return Promise.resolve({ ok: true, data: {} })
    },
    on: () => {},
    removeListener: () => {},
  },
}))

beforeAll(async () => {
  await import('./index')
})

describe('preload (docs/technical/ipc.md, Proof: ipc/preload.test.ts)', () => {
  it('exposes exactly the request channels and events, no more and no fewer', () => {
    const expected = [...Object.keys(CHANNELS), ...EVENTS].map(methodName).sort()
    expect(Object.keys(exposed['stashApi']!).sort()).toEqual(expected)
    expect(Object.keys(exposed)).toEqual(['stashApi'])
  })

  it('never exposes ipcRenderer or anything that sends', () => {
    const api = exposed['stashApi']!
    for (const k of ['ipcRenderer', 'send', 'sendSync', 'invoke', 'on'])
      expect(api[k]).toBeUndefined()
    expect(Object.isFrozen(api)).toBe(true)
  })

  it('maps each method to its own channel', async () => {
    const api = exposed['stashApi'] as Record<string, (i: unknown) => Promise<unknown>>
    await api['vaultConfirmRecovery']!({ groups: [] })
    expect(invoked.at(-1)).toEqual(['vault:confirm-recovery', { groups: [] }])
  })

  it('names follow domain:action -> domainAction and event:x-y -> onXY', () => {
    expect(methodName('vault:status')).toBe('vaultStatus')
    expect(methodName('event:theme-changed')).toBe('onThemeChanged')
  })
})
