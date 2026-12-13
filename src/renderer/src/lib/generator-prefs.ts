// Session-only generator preferences (AC-55): held in module memory only so lock reloads clear them.
import { GEN_MAX, GEN_MIN } from './fields'

export type GeneratorMode = 'characters' | 'passphrase'
export type GeneratorFormat = 'chars' | 'hex' | 'base64'
export type PassphraseSeparator = '-' | ' ' | '.' | '_'

export interface GeneratorSets {
  upper: boolean
  lower: boolean
  digits: boolean
  symbols: boolean
}

export interface GeneratorPrefs {
  mode: GeneratorMode
  length: number
  sets: GeneratorSets
  format: GeneratorFormat
  words: number
  separator: PassphraseSeparator
  capitalize: boolean
}

export const WORDS_MIN = 4
export const WORDS_MAX = 12
export const WORDS_COUNT_ERROR = `Choose from ${WORDS_MIN} to ${WORDS_MAX} words.`

const VALID_MODES = new Set<GeneratorMode>(['characters', 'passphrase'])
const VALID_FORMATS = new Set<GeneratorFormat>(['chars', 'hex', 'base64'])
const VALID_SEPARATORS = new Set<PassphraseSeparator>(['-', ' ', '.', '_'])

const DEFAULT_PREFS: GeneratorPrefs = {
  mode: 'characters',
  length: 24,
  sets: { upper: true, lower: true, digits: true, symbols: true },
  format: 'chars',
  words: 7,
  separator: '-',
  capitalize: false,
}

let prefs: GeneratorPrefs = clonePrefs(DEFAULT_PREFS)

function clonePrefs(source: GeneratorPrefs): GeneratorPrefs {
  return {
    ...source,
    sets: { ...source.sets },
  }
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

/** Validates typed passphrase word count (`4..12`) on blur and before generating. */
export function parseWordsCount(raw: string): { words: number } | { error: string } {
  const t = raw.trim()
  if (!/^\d+$/.test(t)) return { error: WORDS_COUNT_ERROR }
  const n = Number(t)
  return n >= WORDS_MIN && n <= WORDS_MAX ? { words: n } : { error: WORDS_COUNT_ERROR }
}

/** Returns a copy of the current unlocked-session generator options. */
export function getGeneratorPrefs(): GeneratorPrefs {
  return clonePrefs(prefs)
}

/** Merges updated generator options into session memory, clamping numeric bounds. */
export function setGeneratorPrefs(
  patch: Partial<Omit<GeneratorPrefs, 'sets'>> & { sets?: Partial<GeneratorSets> },
): GeneratorPrefs {
  prefs = {
    mode: patch.mode && VALID_MODES.has(patch.mode) ? patch.mode : prefs.mode,
    length:
      patch.length !== undefined
        ? clampInt(patch.length, GEN_MIN, GEN_MAX, prefs.length)
        : prefs.length,
    sets: patch.sets ? { ...prefs.sets, ...patch.sets } : { ...prefs.sets },
    format: patch.format && VALID_FORMATS.has(patch.format) ? patch.format : prefs.format,
    words:
      patch.words !== undefined
        ? clampInt(patch.words, WORDS_MIN, WORDS_MAX, prefs.words)
        : prefs.words,
    separator:
      patch.separator && VALID_SEPARATORS.has(patch.separator) ? patch.separator : prefs.separator,
    capitalize: patch.capitalize !== undefined ? Boolean(patch.capitalize) : prefs.capitalize,
  }
  return clonePrefs(prefs)
}

/** Resets generator preferences back to the v1 + v1.1 defaults. */
export function resetGeneratorPrefs(): GeneratorPrefs {
  prefs = clonePrefs(DEFAULT_PREFS)
  return clonePrefs(prefs)
}
