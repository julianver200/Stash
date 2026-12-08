import { describe, expect, it } from 'vitest'
import { CSP, cspMetaTag, devCsp } from './csp'

describe('CSP', () => {
  it('is exactly the ARCHITECTURE.md 8.1 policy', () => {
    expect(CSP).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    )
  })
  it('the meta tag carries the policy unchanged', () => {
    expect(cspMetaTag(CSP)).toBe(`<meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
  })
  it('the dev policy only loosens what the dev server needs, and only for its own origin', () => {
    const dev = devCsp('http://localhost:5173')
    expect(dev).toContain('connect-src http://localhost:5173 ws://localhost:5173')
    expect(dev).toContain("frame-ancestors 'none'")
    expect(dev).not.toContain('connect-src *')
  })
})
