import { argon2Sync, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CryptoError } from './errors'
import { calibrateKdf, checkKdfParams, deriveKek, KDF_FLOOR, type KdfParams } from './kdf'

const valid = (): KdfParams => ({ ...KDF_FLOOR, salt: randomBytes(32) })

function code(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    return (e as CryptoError).code
  }
  return undefined
}

describe('checkKdfParams (ADR 0001 / ADR 0003 CHECK bounds, never clamped)', () => {
  it('accepts the floor and the ceiling', () => {
    expect(code(() => checkKdfParams(valid()))).toBeUndefined()
    expect(code(() => checkKdfParams({ ...valid(), mKib: 262144, t: 10 }))).toBeUndefined()
  })
  it.each([
    ['alg 2', { alg: 2 }],
    ['m one below floor', { mKib: 65535 }],
    ['m one above ceiling', { mKib: 262145 }],
    ['m of 4 GiB', { mKib: 4 * 1024 * 1024 }],
    ['t of 2', { t: 2 }],
    ['t of 11', { t: 11 }],
    ['p of 3', { p: 3 }],
    ['p of 5', { p: 5 }],
    ['fractional m', { mKib: 65536.5 }],
    ['salt of 31 bytes', { salt: randomBytes(31) }],
    ['salt of 33 bytes', { salt: randomBytes(33) }],
  ])('rejects %s with CORRUPT_VAULT', (_name, patch) => {
    expect(code(() => checkKdfParams({ ...valid(), ...patch } as KdfParams))).toBe('CORRUPT_VAULT')
  })
})

describe('deriveKek', () => {
  it('matches node:crypto Argon2id for fixed inputs (ADR 0001 Confirmation)', async () => {
    const p = valid()
    const kek = await deriveKek('correct horse battery staple', p)
    const reference = argon2Sync('argon2id', {
      message: 'correct horse battery staple',
      nonce: p.salt,
      parallelism: 4,
      tagLength: 32,
      memory: p.mKib,
      passes: p.t,
    })
    expect(kek.length).toBe(32)
    expect(kek.equals(Buffer.from(reference))).toBe(true)
  })

  it('checks parameters before deriving', async () => {
    await expect(deriveKek('pw', { ...valid(), mKib: 4 * 1024 * 1024 })).rejects.toMatchObject({
      code: 'CORRUPT_VAULT',
    })
  })
})

describe('calibrateKdf (ADR 0001: memory first to 256 MiB, then passes to 10, until >= 400 ms)', () => {
  const fakeTimer = (msFor: (m: number, t: number) => number) => async (m: number, t: number) =>
    msFor(m, t)

  it('stops at the floor when the floor already takes 400 ms', async () => {
    const r = await calibrateKdf({ measure: fakeTimer(() => 450) })
    expect([r.mKib, r.t]).toEqual([65536, 3])
  })

  it('raises memory first, then passes', async () => {
    const seen: [number, number][] = []
    const r = await calibrateKdf({
      measure: fakeTimer((m, t) => {
        seen.push([m, t])
        return (m / 65536) * t * 30 // 64 MiB x 3 = 90 ms
      }),
    })
    expect(seen.slice(0, 3)).toEqual([
      [65536, 3],
      [131072, 3],
      [262144, 3],
    ])
    expect(r.mKib).toBe(262144)
    expect(r.t).toBe(4) // 256 MiB x 4 = 480 ms
    expect(r.p).toBe(4)
    expect(r.salt.length).toBe(32)
  })

  it('stops at the ceiling on a very slow target', async () => {
    const r = await calibrateKdf({ measure: fakeTimer(() => 10) })
    expect([r.mKib, r.t]).toEqual([262144, 10])
  })

  it('reports progress for each step', async () => {
    const steps: number[] = []
    await calibrateKdf({ measure: fakeTimer(() => 450), onProgress: (s) => steps.push(s.step) })
    expect(steps).toEqual([1])
  })
})
