import { describe, expect, it, vi } from 'vitest'
import { createSubmitter, errorCopy } from './useSubmit'

describe('createSubmitter', () => {
  it('ignores a second run while the first is in flight (no double submit)', async () => {
    const states: boolean[] = []
    const s = createSubmitter(
      (b) => states.push(b),
      () => {},
    )
    let release!: (v: string) => void
    const task = vi.fn(() => new Promise<string>((r) => (release = r)))
    const first = s.run(task)
    const second = await s.run(task)
    expect(second).toBeUndefined()
    expect(task).toHaveBeenCalledTimes(1)
    expect(s.pending()).toBe(true)
    release('saved')
    expect(await first).toBe('saved')
    expect(s.pending()).toBe(false)
    expect(states).toEqual([true, false])
  })

  it('releases the guard when the task throws', async () => {
    const s = createSubmitter(
      () => {},
      () => {},
    )
    await expect(s.run(() => Promise.reject(new Error('ipc')))).rejects.toThrow('ipc')
    expect(s.pending()).toBe(false)
    expect(await s.run(() => Promise.resolve(1))).toBe(1)
  })

  it('on a slow call releases the UI but never starts a second run, and finishes the first', async () => {
    vi.useFakeTimers()
    const states: boolean[] = []
    const onTimeout = vi.fn()
    const s = createSubmitter((b) => states.push(b), onTimeout, 1000)
    let release!: (v: string) => void
    const task = vi.fn(() => new Promise<string>((r) => (release = r)))
    const slow = s.run(task)
    await vi.advanceTimersByTimeAsync(1000)
    expect(onTimeout).toHaveBeenCalledOnce()
    expect(states).toEqual([true, false]) // the dialog can close; it is not trapped
    expect(await s.run(task)).toBeUndefined() // a retry cannot duplicate the pending save
    expect(task).toHaveBeenCalledTimes(1)
    expect(s.pending()).toBe(true)
    release('saved')
    expect(await slow).toBe('saved') // the late result completes the original flow
    expect(s.pending()).toBe(false)
    expect(states).toEqual([true, false]) // no second release
    vi.useRealTimers()
  })
})

describe('errorCopy', () => {
  it('maps known codes, prefers overrides, and falls back to a safe sentence', () => {
    expect(errorCopy('BUSY')).toMatch(/still finishing/)
    expect(errorCopy('NAME_TAKEN', { NAME_TAKEN: 'A project named x already exists.' })).toBe(
      'A project named x already exists.',
    )
    expect(errorCopy('WRONG_STATE')).toBe("That didn't work. Nothing was changed. Try again.")
  })
})
