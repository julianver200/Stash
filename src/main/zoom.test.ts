import { describe, expect, it } from 'vitest'
import { MAX_ZOOM_LEVEL, MIN_ZOOM_LEVEL, nextZoomLevel } from './zoom'

const key = (k: string, code: string, mods: Partial<Electron.Input> = {}) =>
  ({
    type: 'keyDown',
    key: k,
    code,
    control: true,
    meta: false,
    alt: false,
    ...mods,
  }) as Electron.Input

describe('nextZoomLevel', () => {
  it.each([
    ['=', 'Equal'],
    ['+', 'Equal'],
    ['+', 'NumpadAdd'],
  ])('zooms in on Ctrl+%s (%s)', (k, code) => {
    expect(nextZoomLevel(key(k, code), 0)).toBe(0.5)
  })

  it.each([
    ['-', 'Minus'],
    ['-', 'NumpadSubtract'],
  ])('zooms out on Ctrl+%s (%s)', (k, code) => {
    expect(nextZoomLevel(key(k, code), 0)).toBe(-0.5)
  })

  it('resets on Ctrl+0', () => {
    expect(nextZoomLevel(key('0', 'Digit0'), 2.5)).toBe(0)
    expect(nextZoomLevel(key('0', 'Numpad0'), -1)).toBe(0)
  })

  it('reaches 200% (WCAG 1.4.4) and stops at the bounds', () => {
    expect(1.2 ** MAX_ZOOM_LEVEL).toBeGreaterThanOrEqual(2)
    expect(nextZoomLevel(key('=', 'Equal'), MAX_ZOOM_LEVEL)).toBe(MAX_ZOOM_LEVEL)
    expect(nextZoomLevel(key('-', 'Minus'), MIN_ZOOM_LEVEL)).toBe(MIN_ZOOM_LEVEL)
  })

  it('ignores other keys, key-up, Alt chords, and no modifier', () => {
    expect(nextZoomLevel(key('k', 'KeyK'), 0)).toBeNull()
    expect(nextZoomLevel(key('=', 'Equal', { type: 'keyUp' }), 0)).toBeNull()
    expect(nextZoomLevel(key('=', 'Equal', { alt: true }), 0)).toBeNull()
    expect(nextZoomLevel(key('=', 'Equal', { control: false }), 0)).toBeNull()
    expect(nextZoomLevel(key('=', 'Equal', { control: false, meta: true }), 0)).toBeNull()
    expect(nextZoomLevel(key(')', 'Digit0', { shift: true }), 2)).toBeNull()
  })
})
