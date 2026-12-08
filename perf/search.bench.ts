import { describe, expect, it } from 'vitest'
import type { Meta } from '../src/shared/ipc/meta'
import { search } from '../src/shared/search/search'

// PRD AC-4: a 3-character query over 5,000 entries within 16 ms.
describe('search budget', () => {
  it('stays under 16 ms per keystroke at 5,000 entries', () => {
    const items: Meta[] = []
    const projects = Array.from({ length: 50 }, (_, i) => ({
      id: `p${i}`,
      kind: 'project' as const,
      name: `project-${i}`,
      pinned: false,
    }))
    items.push(...projects)
    for (let i = 0; i < 5000; i++) {
      const p = projects[i % 50]!
      items.push(
        i % 2
          ? {
              id: `e${i}`,
              kind: 'environment',
              projectId: p.id,
              name: ['dev', 'staging', 'prod'][i % 3]!,
              keys: Array.from({ length: 12 }, (_, k) => `SERVICE_${k}_TOKEN_${i}`),
              rotated: {},
              updatedAt: new Date().toISOString(),
            }
          : {
              id: `l${i}`,
              kind: 'login',
              title: `Account ${i}`,
              username: `user${i}@example.dev`,
              url: '',
              hasTotp: false,
              updatedAt: new Date().toISOString(),
            },
      )
    }
    for (const q of ['acc', 'ser', 'TOK', 'pro']) search(items, q) // warm up
    const times: number[] = []
    for (const q of ['acc', 'ser', 'TOK', 'pro', 'use', 'sta', 'SER', 'oun', 'ken', 'dev']) {
      const s = performance.now()
      search(items, q)
      times.push(performance.now() - s)
    }
    times.sort((a, b) => a - b)
    const median = times[Math.floor(times.length / 2)]!
    console.info(times.map((x) => x.toFixed(1)).join(' '))
    console.info(`search median ${median.toFixed(2)} ms, max ${times.at(-1)!.toFixed(2)} ms`)
    expect(median).toBeLessThan(16)
  })
})
