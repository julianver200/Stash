import { describe, expect, it } from 'vitest'
import type { Meta } from '../src/shared/ipc/meta'
import { search } from '../src/shared/search/search'

// PRD AC-4, AC-73: a 3-character query and v1.2 qualifiers over 5,000 entries within 16 ms.
function buildItems(): Meta[] {
  const items: Meta[] = []
  const projects = Array.from({ length: 50 }, (_, i) => ({
    id: `p${i}`,
    kind: 'project' as const,
    name: `project-${i}`,
    pinned: false,
  }))
  items.push(...projects)
  const now = new Date().toISOString()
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
            expires:
              i % 10 === 1
                ? { [`SERVICE_0_TOKEN_${i}`]: '2020-01-01', [`SERVICE_1_TOKEN_${i}`]: '2030-01-01' }
                : undefined,
            updatedAt: now,
          }
        : {
            id: `l${i}`,
            kind: 'login',
            title: `Account ${i}`,
            username: `user${i}@example.dev`,
            url: '',
            hasTotp: i % 4 === 0,
            weak: i % 10 === 0,
            expiresAt: i % 20 === 0 ? '2020-01-01' : undefined,
            updatedAt: now,
          },
    )
  }
  return items
}

describe('search budget', () => {
  const items = buildItems()

  it('stays under 16 ms per keystroke at 5,000 entries', () => {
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

  it('stays under 16 ms for is: and key: qualifiers at 5,000 entries (AC-73)', () => {
    const queries = ['is:expired', 'is:weak', 'is:totp', 'key:*_TOKEN_*']
    for (const q of queries) search(items, q) // warm up
    for (const q of queries) {
      const times: number[] = []
      let resultCount = 0
      for (let run = 0; run < 9; run++) {
        const s = performance.now()
        resultCount = search(items, q).length
        times.push(performance.now() - s)
      }
      times.sort((a, b) => a - b)
      const median = times[Math.floor(times.length / 2)]!
      console.info(
        `${q} (${resultCount} hits) median ${median.toFixed(2)} ms, max ${times.at(-1)!.toFixed(2)} ms`,
      )
      expect(resultCount).toBeGreaterThan(0)
      expect(median).toBeLessThan(16)
    }
  })
})
