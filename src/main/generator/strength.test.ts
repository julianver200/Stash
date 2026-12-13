import { describe, expect, it } from 'vitest'
import { generate, generatePassphrase } from './generator'
import { ratePassword } from './strength'

describe('offline password strength estimator (AC-56, AC-57)', () => {
  it('returns null for an empty password', () => {
    expect(ratePassword('')).toBeNull()
  })

  it('rates AC-56 weak examples as weak', () => {
    expect(ratePassword('password123')).toBe('weak')
    expect(ratePassword('qwerty2024')).toBe('weak')
  })

  it('rates fair and moderate-strong passwords accurately', () => {
    expect(ratePassword('sunshine2024!')).toBe('fair')
    expect(ratePassword('RiverStone42!')).toBe('strong')
  })

  it('rates a 20-character all-sets generated password as strong', () => {
    const password = generate({
      length: 20,
      sets: { upper: true, lower: true, digits: true, symbols: true },
      format: 'chars',
    })
    expect(ratePassword(password)).toBe('strong')
  })

  it('rates a 7-word BIP-39 passphrase as strong', () => {
    const passphrase = generatePassphrase(7, '-', false)
    expect(ratePassword(passphrase)).toBe('strong')
  })

  it('handles very long passwords and non-ASCII characters safely and quickly', () => {
    const start = performance.now()
    const repeated = ratePassword('a'.repeat(10_000))
    const longRandom = ratePassword(
      generate({
        length: 128,
        sets: { upper: true, lower: true, digits: true, symbols: true },
        format: 'chars',
      }).repeat(100),
    )
    const unicode = ratePassword('🔒🔑🛡️🌊🏔️🌲🔥⚡')
    const elapsedMs = performance.now() - start

    expect(repeated).toBe('weak')
    expect(longRandom).toBe('strong')
    expect(['weak', 'fair', 'strong']).toContain(unicode)
    expect(elapsedMs).toBeLessThan(1000)
  })
})
