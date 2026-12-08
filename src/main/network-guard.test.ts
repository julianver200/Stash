import { describe, expect, it } from 'vitest'
import { isAllowedRequest } from './network-guard'

describe('isAllowedRequest', () => {
  it.each([
    'app://stash/index.html',
    'app://stash/assets/index-abc.js',
    'data:image/png;base64,AAAA',
  ])('allows %s', (url) => {
    expect(isAllowedRequest(url)).toBe(true)
  })

  it.each([
    'https://example.com/',
    'http://127.0.0.1:9/control',
    'https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-2.bdic',
    'http://wpad/wpad.dat',
    'file:///etc/passwd',
    'app://stashx/index.html',
    'app://evil/index.html',
    'ws://localhost:5173/',
    'chrome-extension://abc/x.js',
  ])('blocks %s', (url) => {
    expect(isAllowedRequest(url)).toBe(false)
  })

  it('allows the Vite dev origin only when one is given', () => {
    expect(isAllowedRequest('http://localhost:5173/src/main.tsx')).toBe(false)
    expect(isAllowedRequest('http://localhost:5173/src/main.tsx', 'http://localhost:5173')).toBe(
      true,
    )
    expect(isAllowedRequest('http://localhost:51730/x', 'http://localhost:5173')).toBe(false)
  })
})
