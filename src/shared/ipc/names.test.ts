import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CHANNELS, EVENTS } from './channels'
import { CHANNEL_NAMES, EVENT_NAMES } from './names'

describe('preload name list', () => {
  it('matches the channel map exactly', () => {
    expect([...CHANNEL_NAMES].sort()).toEqual(Object.keys(CHANNELS).sort())
    expect([...EVENT_NAMES]).toEqual([...EVENTS])
  })
  it('imports nothing, so the sandboxed preload can load it', () => {
    expect(readFileSync('src/shared/ipc/names.ts', 'utf8')).not.toMatch(/^import /m)
  })
})
