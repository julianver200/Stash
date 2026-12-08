// Password and key generator (PRD AC-19; rules.md: crypto.randomBytes with rejection sampling,
// never a remainder on a random byte). Each byte is masked to the smallest power of two that
// covers the alphabet, and values past the alphabet are discarded and redrawn.
import { randomBytes } from 'node:crypto'
import { AppError } from '../ipc/gateway'

export const CHARSETS = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digits: '0123456789',
  symbols: '!#$%&*+-.:;=?@^_~',
} as const
const HEX = '0123456789abcdef'
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export interface GenerateInput {
  length: number
  sets: { upper: boolean; lower: boolean; digits: boolean; symbols: boolean }
  format: 'chars' | 'hex' | 'base64'
}

function pick(alphabet: string, length: number): string {
  const size = alphabet.length
  let mask = 1
  while (mask < size) mask = mask * 2
  mask -= 1
  let out = ''
  while (out.length < length) {
    for (const b of randomBytes(length * 2)) {
      const i = b & mask
      if (i < size) out += alphabet[i]
      if (out.length === length) break
    }
  }
  return out
}

export function generate(input: GenerateInput): string {
  if (input.length < 8 || input.length > 128) throw new AppError('INVALID_INPUT')
  if (input.format === 'hex') return pick(HEX, input.length)
  if (input.format === 'base64') return pick(BASE64, input.length)
  const alphabet = (Object.keys(CHARSETS) as (keyof typeof CHARSETS)[])
    .filter((k) => input.sets[k])
    .map((k) => CHARSETS[k])
    .join('')
  if (!alphabet) throw new AppError('INVALID_INPUT')
  return pick(alphabet, input.length)
}
