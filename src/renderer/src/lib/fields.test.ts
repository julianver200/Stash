import { describe, expect, it, vi } from 'vitest'
import { describedBy, escCancels, GEN_LENGTH_ERROR, parseGenLength } from './fields'

describe('parseGenLength', () => {
  it.each([
    ['8', 8],
    ['24', 24],
    [' 32 ', 32],
    ['128', 128],
  ])('accepts %s', (raw, n) => {
    expect(parseGenLength(raw)).toEqual({ length: n })
  })

  it.each(['', '7', '129', '0', '-8', '12.5', 'abc', '1e2'])('rejects %j', (raw) => {
    expect(parseGenLength(raw)).toEqual({ error: GEN_LENGTH_ERROR })
  })
})

describe('describedBy', () => {
  it('joins only the ids that are present', () => {
    expect(describedBy('a', false, null, undefined, 'b')).toBe('a b')
  })
  it('is undefined when no id is present', () => {
    expect(describedBy(false, null)).toBeUndefined()
  })
})

describe('escCancels', () => {
  const ev = (key: string, defaultPrevented = false) => ({
    key,
    defaultPrevented,
    preventDefault: vi.fn(),
  })
  it('cancels on an Esc nothing handled, and marks it handled', () => {
    const cancel = vi.fn()
    const e = ev('Escape')
    escCancels(cancel)(e)
    expect(cancel).toHaveBeenCalledOnce()
    expect(e.preventDefault).toHaveBeenCalledOnce()
  })
  it('leaves an Esc an inner control already handled', () => {
    const cancel = vi.fn()
    escCancels(cancel)(ev('Escape', true))
    expect(cancel).not.toHaveBeenCalled()
  })
  it('ignores other keys', () => {
    const cancel = vi.fn()
    const e = ev('Enter')
    escCancels(cancel)(e)
    expect(cancel).not.toHaveBeenCalled()
    expect(e.preventDefault).not.toHaveBeenCalled()
  })
})
