// Argon2id key derivation (ADR 0001). Async hashRaw only; bounds are checked, never clamped.
import { hashRaw, type Algorithm, type Version } from '@node-rs/argon2'
import { randomBytes } from 'node:crypto'
import { CryptoError } from './errors'

export interface KdfParams {
  alg: number // 1 = Argon2id v1.3
  mKib: number
  t: number
  p: number
  salt: Buffer
}

export const KDF_BOUNDS = {
  alg: 1,
  mMin: 65536,
  mMax: 262144,
  tMin: 3,
  tMax: 10,
  p: 4,
  saltLen: 32,
} as const

export const KDF_FLOOR = { alg: 1, mKib: 65536, t: 3, p: 4 } as const

const TARGET_MS = 400

// @node-rs/argon2 exports ambient const enums, which isolatedModules cannot read.
const ARGON2ID = 2 as Algorithm // Algorithm.Argon2id
const V0X13 = 1 as Version // Version.V0x13

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n)

/** Runs before every derivation on parameters read from any file. Out of bounds is CORRUPT_VAULT. */
export function checkKdfParams(p: KdfParams): void {
  const ok =
    p.alg === KDF_BOUNDS.alg &&
    isInt(p.mKib) &&
    p.mKib >= KDF_BOUNDS.mMin &&
    p.mKib <= KDF_BOUNDS.mMax &&
    isInt(p.t) &&
    p.t >= KDF_BOUNDS.tMin &&
    p.t <= KDF_BOUNDS.tMax &&
    p.p === KDF_BOUNDS.p &&
    Buffer.isBuffer(p.salt) &&
    p.salt.length === KDF_BOUNDS.saltLen
  if (!ok) throw new CryptoError('CORRUPT_VAULT')
}

/** Derives the 32-byte KEK into Buffer.alloc memory. The caller zeroes it after wrap or unwrap. */
export async function deriveKek(password: string, p: KdfParams): Promise<Buffer> {
  checkKdfParams(p)
  const raw = await hashRaw(password, {
    algorithm: ARGON2ID,
    version: V0X13,
    memoryCost: p.mKib,
    timeCost: p.t,
    parallelism: p.p,
    outputLen: 32,
    salt: p.salt,
  })
  const kek = Buffer.alloc(32)
  raw.copy(kek)
  raw.fill(0)
  return kek
}

export interface CalibrationProgress {
  step: number
  mKib: number
  t: number
  ms: number
}

export interface CalibrateOptions {
  /** Measures one derivation in ms. Injected by tests; defaults to a real timed deriveKek. */
  measure?: (mKib: number, t: number) => Promise<number>
  onProgress?: (p: CalibrationProgress) => void
}

async function timedDerive(mKib: number, t: number): Promise<number> {
  const start = performance.now()
  const kek = await deriveKek('stash-calibration', {
    ...KDF_FLOOR,
    mKib,
    t,
    salt: randomBytes(32),
  })
  kek.fill(0)
  return performance.now() - start
}

/**
 * ADR 0001 calibration: start at the floor; raise memory (doubling) up to 256 MiB, then passes
 * up to 10, until one derivation takes at least 400 ms. Lanes stay at 4.
 */
export async function calibrateKdf(opts: CalibrateOptions = {}): Promise<KdfParams> {
  const measure = opts.measure ?? timedDerive
  let mKib: number = KDF_BOUNDS.mMin
  let t: number = KDF_BOUNDS.tMin
  for (let step = 1; ; step++) {
    const ms = await measure(mKib, t)
    opts.onProgress?.({ step, mKib, t, ms })
    if (ms >= TARGET_MS) break
    if (mKib < KDF_BOUNDS.mMax) mKib = Math.min(mKib * 2, KDF_BOUNDS.mMax)
    else if (t < KDF_BOUNDS.tMax) t++
    else break
  }
  return { alg: KDF_BOUNDS.alg, mKib, t, p: KDF_BOUNDS.p, salt: randomBytes(32) }
}
