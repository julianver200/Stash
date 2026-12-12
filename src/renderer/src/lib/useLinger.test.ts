import { describe, expect, it } from 'vitest'
import { lingerView, mustHold, type Held } from './useLinger'

const held = (key: string, value: string): Held<string> => ({ key, value })

describe('lingerView', () => {
  it('shows the live value, not leaving', () => {
    expect(lingerView('b', 'k', held('k', 'a'))).toEqual({ value: 'b', leaving: false })
  })

  it('shows the held value while it exits, for the same key', () => {
    expect(lingerView(null, 'k', held('k', 'secret'))).toEqual({ value: 'secret', leaving: true })
  })

  it('never shows a value held for another key (a cell reused for login B after login A)', () => {
    expect(lingerView(undefined, 'login-b', held('login-a', 'a-password'))).toEqual({
      value: null,
      leaving: false,
    })
  })

  it('shows nothing once the held value is dropped', () => {
    expect(lingerView(null, 'k', null)).toEqual({ value: null, leaving: false })
  })
})

describe('mustHold', () => {
  const tick = { value: 'v', left: 12 }
  it('holds a new value, a changed value, and a value under a new key', () => {
    expect(mustHold('a', 'k', null)).toBe(true)
    expect(mustHold('b', 'k', held('k', 'a'))).toBe(true)
    expect(mustHold('a', 'k2', held('k', 'a'))).toBe(true)
  })
  it('settles once held, so a render never loops', () => {
    expect(mustHold(tick, 'k', { key: 'k', value: tick })).toBe(false)
    expect(mustHold(null, 'k', held('k', 'a'))).toBe(false)
  })
})
