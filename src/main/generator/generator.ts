// Password, key, and passphrase generator (PRD AC-19, AC-54; rules.md: crypto.randomBytes with
// rejection sampling, never a remainder on a random byte). Values are masked to the smallest
// power of two covering the alphabet/wordlist, and out-of-range draws are discarded and redrawn.
import { randomBytes } from 'node:crypto'
import { AppError } from '../ipc/gateway'
import { BIP39_ENGLISH } from './bip39-english'

export const CHARSETS = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digits: '0123456789',
  symbols: '!#$%&*+-.:;=?@^_~',
} as const
const HEX = '0123456789abcdef'
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const PASSPHRASE_SEPARATORS = new Set<string>(['-', ' ', '.', '_'])

export type PassphraseSeparator = '-' | ' ' | '.' | '_'

export type GenerateInput =
  | {
      length: number
      sets: { upper: boolean; lower: boolean; digits: boolean; symbols: boolean }
      format: 'chars' | 'hex' | 'base64'
    }
  | {
      format: 'passphrase'
      words: number
      separator: PassphraseSeparator
      capitalize: boolean
    }

function bitMask(size: number): number {
  let mask = 1
  while (mask < size) mask *= 2
  return mask - 1
}

function pick(alphabet: string, length: number): string {
  const size = alphabet.length
  const mask = bitMask(size)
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

export function generatePassphrase(
  words: number,
  separator: PassphraseSeparator,
  capitalize: boolean,
): string {
  if (
    !Number.isInteger(words) ||
    words < 4 ||
    words > 12 ||
    !PASSPHRASE_SEPARATORS.has(separator)
  ) {
    throw new AppError('INVALID_INPUT')
  }
  const size = BIP39_ENGLISH.length
  const mask = bitMask(size)
  const picked: string[] = []
  while (picked.length < words) {
    const buf = randomBytes((words - picked.length) * 2)
    for (let offset = 0; offset + 1 < buf.length && picked.length < words; offset += 2) {
      const idx = buf.readUInt16BE(offset) & mask
      if (idx < size) {
        const word = BIP39_ENGLISH[idx]
        if (word !== undefined) {
          picked.push(capitalize ? word.slice(0, 1).toUpperCase() + word.slice(1) : word)
        }
      }
    }
  }
  return picked.join(separator)
}

export function generate(input: GenerateInput): string {
  if (input.format === 'passphrase') {
    return generatePassphrase(input.words, input.separator, input.capitalize)
  }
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
