// TOTP (RFC 6238 over RFC 4226 HOTP), computed in main only (PRD AC-18). The secret never
// reaches the renderer; it gets the current code and its timing.
import { createHmac } from 'node:crypto'

export type TotpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512'
export interface TotpConfig {
  secret: string // base32, upper case, no padding
  digits: 6 | 7 | 8
  period: number
  algorithm: TotpAlgorithm
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(b: Buffer): string {
  let bits = 0
  let acc = 0
  let out = ''
  for (const byte of b) {
    acc = (acc << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(acc >> (bits - 5)) & 31]
      bits -= 5
    }
    acc &= (1 << bits) - 1
  }
  if (bits > 0) out += B32[(acc << (5 - bits)) & 31]
  return out
}

export function base32Decode(s: string): Buffer | null {
  const clean = s.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase()
  if (!/^[A-Z2-7]*$/.test(clean)) return null
  const out: number[] = []
  let bits = 0
  let acc = 0
  for (const ch of clean) {
    acc = (acc << 5) | B32.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      out.push((acc >> (bits - 8)) & 0xff)
      bits -= 8
      acc &= (1 << bits) - 1
    }
  }
  return Buffer.from(out)
}

/** A bare base32 secret or an otpauth://totp/ URI; null when it is not a usable 2FA secret. */
export function parseTotp(input: string): TotpConfig | null {
  const raw = input.trim()
  let secret = raw
  let digits = 6
  let period = 30
  let algorithm: string = 'SHA1'
  if (/^otpauth:/i.test(raw)) {
    let u: URL
    try {
      u = new URL(raw)
    } catch {
      return null
    }
    if (u.host.toLowerCase() !== 'totp') return null
    secret = u.searchParams.get('secret') ?? ''
    if (u.searchParams.has('digits')) digits = Number(u.searchParams.get('digits'))
    if (u.searchParams.has('period')) period = Number(u.searchParams.get('period'))
    if (u.searchParams.has('algorithm'))
      algorithm = (u.searchParams.get('algorithm') ?? '').toUpperCase()
  }
  const bytes = base32Decode(secret)
  if (!bytes || bytes.length < 10) return null
  if (digits !== 6 && digits !== 7 && digits !== 8) return null
  if (!Number.isInteger(period) || period < 1 || period > 300) return null
  if (algorithm !== 'SHA1' && algorithm !== 'SHA256' && algorithm !== 'SHA512') return null
  return { secret: base32Encode(bytes), digits, period, algorithm }
}

export function totpAt(
  cfg: TotpConfig,
  nowMs: number,
): { code: string; secondsLeft: number; period: number } {
  const key = base32Decode(cfg.secret)!
  const counter = Math.floor(nowMs / 1000 / cfg.period)
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(counter))
  const mac = createHmac(cfg.algorithm.toLowerCase(), key).update(msg).digest()
  key.fill(0)
  const off = mac[mac.length - 1]! & 0x0f
  const bin =
    ((mac[off]! & 0x7f) << 24) | (mac[off + 1]! << 16) | (mac[off + 2]! << 8) | mac[off + 3]!
  const code = String(bin % 10 ** cfg.digits).padStart(cfg.digits, '0')
  const elapsed = Math.floor(nowMs / 1000) % cfg.period
  return { code, secondsLeft: cfg.period - elapsed, period: cfg.period }
}
