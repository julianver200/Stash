import { describe, expect, it } from 'vitest'
import {
  envHistoryAt,
  loginHistoryAt,
  MAX_ENTRY_HISTORY_BYTES,
  MAX_FIELD_HISTORY,
  pruneEnvHistory,
  pruneLoginHistory,
  pushHistory,
} from './history'
import type { EnvSecret, LoginSecret } from './items'

describe('value history retention and pruning (ADR 0006, AC-75)', () => {
  it('prepends newest first and caps a single field at 10 entries', () => {
    let list = pushHistory(undefined, 'v0', '2026-12-01T00:00:00.000Z')
    for (let i = 1; i <= 11; i++) {
      list = pushHistory(list, `v${i}`, `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`)
    }
    expect(list).toHaveLength(MAX_FIELD_HISTORY)
    expect(list[0]!.value).toBe('v11')
    expect(list.at(-1)!.value).toBe('v2')
  })

  it('prunes globally oldest entries across multiple env KEYs when total history exceeds 256 KiB', () => {
    const big = 'x'.repeat(64 * 1024)
    const secret: EnvSecret = {
      values: { A: 'live-a', B: 'live-b', C: 'live-c' },
      history: {
        A: [
          { value: big, replacedAt: '2026-12-05T00:00:00.000Z' },
          { value: big, replacedAt: '2026-12-01T00:00:00.000Z' }, // oldest overall
        ],
        B: [
          { value: big, replacedAt: '2026-12-06T00:00:00.000Z' },
          { value: big, replacedAt: '2026-12-02T00:00:00.000Z' }, // 2nd oldest overall
        ],
        C: [{ value: big, replacedAt: '2026-12-07T00:00:00.000Z' }],
      },
    }
    const pruned = pruneEnvHistory(secret)
    expect(pruned.values).toEqual({ A: 'live-a', B: 'live-b', C: 'live-c' })
    const bytes = Buffer.byteLength(JSON.stringify(pruned.history ?? {}), 'utf8')
    expect(bytes).toBeLessThanOrEqual(MAX_ENTRY_HISTORY_BYTES)
    expect(pruned.history?.['A']).toHaveLength(1)
    expect(pruned.history?.['B']).toHaveLength(1)
    expect(pruned.history?.['C']).toHaveLength(1)
    expect(envHistoryAt(pruned)).toEqual({
      A: ['2026-12-05T00:00:00.000Z'],
      B: ['2026-12-06T00:00:00.000Z'],
      C: ['2026-12-07T00:00:00.000Z'],
    })
  })

  it('prunes Login password and totp history by oldest timestamp under 256 KiB and derives dates only', () => {
    const big = 'p'.repeat(64 * 1024)
    const secret: LoginSecret = {
      password: 'current-password',
      notes: '',
      passwordHistory: [
        { value: big, replacedAt: '2026-12-04T00:00:00.000Z' },
        { value: big, replacedAt: '2026-12-03T00:00:00.000Z' },
        { value: big, replacedAt: '2026-12-02T00:00:00.000Z' },
        { value: big, replacedAt: '2026-12-01T00:00:00.000Z' },
      ],
      totpHistory: [
        {
          value: { secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA1' },
          replacedAt: '2026-12-05T00:00:00.000Z',
        },
      ],
    }
    const pruned = pruneLoginHistory(secret)
    expect(pruned.password).toBe('current-password')
    expect(pruned.passwordHistory).toHaveLength(3)
    expect(pruned.totpHistory).toHaveLength(1)
    expect(loginHistoryAt(pruned)).toEqual({
      password: [
        '2026-12-04T00:00:00.000Z',
        '2026-12-03T00:00:00.000Z',
        '2026-12-02T00:00:00.000Z',
      ],
      totp: ['2026-12-05T00:00:00.000Z'],
    })
  })
})
