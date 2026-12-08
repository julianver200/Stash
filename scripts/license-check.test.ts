import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM script without types
import { checkLicenses, spdxAllowed } from './license-check.mjs'

describe('spdxAllowed', () => {
  it.each([
    'MIT',
    'MIT AND ISC AND BSD-3-Clause',
    '(MIT OR GPL-2.0-only)',
    'GPL-2.0-only OR Apache-2.0',
    '(MIT AND ISC) OR LGPL-3.0-only',
    'Apache-2.0+',
  ])('allows %s', (expr) => {
    expect(spdxAllowed(expr)).toBe(true)
  })

  it.each([
    'GPL-2.0-only',
    'MIT AND GPL-2.0-only',
    'MIT AND (ISC OR GPL-2.0-only) AND LGPL-3.0-only',
    'Unknown',
    'MIT WITH Classpath-exception-2.0',
    'MIT AND',
    '(MIT',
    '',
  ])('rejects %s', (expr) => {
    expect(spdxAllowed(expr)).toBe(false)
  })
})

describe('checkLicenses', () => {
  it('lists only the packages whose license cannot be satisfied', () => {
    const r = checkLicenses({
      MIT: [{ name: 'a', versions: ['1.0.0'] }],
      'MIT AND ISC AND BSD-3-Clause': [{ name: 'victory-vendor', versions: ['37.4.1'] }],
      'GPL-2.0-only': [{ name: 'b', versions: ['2.0.0'] }],
    })
    expect(r.count).toBe(3)
    expect(r.bad).toEqual(['b@2.0.0: GPL-2.0-only'])
  })
})
