import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { CHANNELS, type ChannelName, type State } from '../../shared/ipc/channels'
import { AppError, createGateway, DROP } from './gateway'

const trusted = (u?: string) => u === 'app://stash/index.html'
const URL = 'app://stash/index.html'

function gw(state: State = 'UNLOCKED', now = () => 0) {
  return createGateway({ state: () => state, isTrustedOrigin: trusted, now })
}

describe('gateway order: origin, schema, state, rate limit, handler, reply', () => {
  it('drops a foreign origin with no reply, before anything else runs', async () => {
    const g = gw()
    let ran = false
    g.register('vault:status', () => {
      ran = true
      return { state: 'UNLOCKED', hasRecovery: true, backoffSeconds: 0, lastLock: null }
    })
    expect(await g.dispatch('vault:status', 'https://evil.example/', {})).toBe(DROP)
    expect(await g.dispatch('vault:status', undefined, {})).toBe(DROP)
    expect(ran).toBe(false)
  })

  it('checks the schema before the state', async () => {
    const g = gw('LOCKED')
    g.register('vault:lock', () => ({}))
    g.register('settings:set', () => ({}))
    expect(await g.dispatch('settings:set', URL, { theme: 'neon' })).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    })
  })

  it('maps a thrown AppError to its code and detail, and any other throw to IO', async () => {
    const g = gw('LOCKED')
    g.register('vault:unlock', () => {
      throw new AppError('BACKOFF', { seconds: 4 })
    })
    expect(await g.dispatch('vault:unlock', URL, { password: 'x' })).toEqual({
      ok: false,
      code: 'BACKOFF',
      detail: { seconds: 4 },
    })
    const g2 = gw('LOCKED')
    g2.register('vault:unlock', () => {
      throw new Error('secret message must never leave main')
    })
    expect(await g2.dispatch('vault:unlock', URL, { password: 'x' })).toEqual({
      ok: false,
      code: 'IO',
    })
  })

  it('rate-limits flagged channels at 20 per burst, refilling 10 per second', async () => {
    let t = 0
    const g = gw('UNLOCKED', () => t)
    // A synthetic flagged channel, so the bucket is proven before the real ones exist.
    ;(CHANNELS as Record<string, unknown>)['test:limited'] = {
      input: z.strictObject({}),
      states: ['UNLOCKED'],
      rateLimited: true,
    }
    g.register('test:limited' as ChannelName, (() => ({})) as never)
    const codes: string[] = []
    for (let i = 0; i < 21; i++) {
      const r = (await g.dispatch('test:limited' as ChannelName, URL, {})) as {
        ok: boolean
        code?: string
      }
      codes.push(r.ok ? 'ok' : r.code!)
    }
    expect(codes.slice(0, 20).every((c) => c === 'ok')).toBe(true)
    expect(codes[20]).toBe('RATE_LIMITED')
    t = 100 // 0.1 s refills one token
    expect(await g.dispatch('test:limited' as ChannelName, URL, {})).toEqual({ ok: true, data: {} })
    delete (CHANNELS as Record<string, unknown>)['test:limited']
  })
})
