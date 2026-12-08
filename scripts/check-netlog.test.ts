import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM script without types
import { checkNetlogText, normalizeHost } from './check-netlog.mjs'

const log = (events: object[]) => JSON.stringify({ constants: {}, events })
const control = { params: { url: 'http://127.0.0.1:9/control' } }

describe('normalizeHost', () => {
  it.each([
    ['https://redirector.gvt1.com', 'redirector.gvt1.com'],
    ['https://redirector.gvt1.com/edgedl/x.bdic', 'redirector.gvt1.com'],
    ['redirector.gvt1.com:443', 'redirector.gvt1.com'],
    ['http://127.0.0.1:9/control', '127.0.0.1'],
    ['app://stash/index.html', 'stash'],
    ['[::1]:80', '::1'],
  ])('%s -> %s', (input, out) => {
    expect(normalizeHost(input)).toBe(out)
  })
  it.each(['[direct://]', 'direct://', 'data:text/html,x', ''])('skips %s', (input) => {
    expect(normalizeHost(input)).toBeNull()
  })
})

describe('checkNetlogText', () => {
  it('passes a log with only app://stash and the control', () => {
    const r = checkNetlogText(
      log([
        control,
        { params: { url: 'app://stash/index.html' } },
        { params: { proxy_chain: '[direct://]', address: '127.0.0.1:8708' } },
      ]),
    )
    expect(r).toMatchObject({ controlSeen: true, outside: [] })
  })

  it('fails a log with a foreign DNS hostname', () => {
    const r = checkNetlogText(log([control, { params: { hostname: 'redirector.gvt1.com' } }]))
    expect(r.outside).toEqual(['redirector.gvt1.com'])
  })

  it('fails a log with a foreign resolver host that carries a scheme', () => {
    const r = checkNetlogText(log([control, { params: { host: 'https://wpad' } }]))
    expect(r.outside).toEqual(['wpad'])
  })

  it('reports a missing control', () => {
    expect(checkNetlogText(log([])).controlSeen).toBe(false)
  })

  it('parses a capture cut off after an event', () => {
    const text = log([control]).replace(/\]\}$/, ',')
    expect(checkNetlogText(text).controlSeen).toBe(true)
  })
})
