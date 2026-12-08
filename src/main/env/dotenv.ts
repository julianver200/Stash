// .env parsing in main (PRD AC-10; rules.md: parsing a paste happens entirely in main). The
// renderer only ever receives KEY names and warnings, never values.
import { AppError } from '../ipc/gateway'

export const MAX_PASTE_BYTES = 1_048_576
export const MAX_LINES = 5000
const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,255}$/

export interface DotenvRow {
  key: string
  value: string
  line: number
}
export type WarningCode = 'DUPLICATE' | 'UNPARSABLE' | 'INVALID_KEY' | 'VALUE_TOO_LARGE'
export interface DotenvWarning {
  line: number
  code: WarningCode
  otherLine?: number
}
export interface DotenvResult {
  rows: DotenvRow[]
  warnings: DotenvWarning[]
}

/** The same cap as one stored value (ipc.md Value). */
export const MAX_VALUE_CHARS = 65_536

const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' }

/** What may follow a closing quote: nothing, or whitespace then a # comment. */
const restIsComment = (rest: string) => /^\s*(#.*)?$/.test(rest)

/**
 * One pass over the text by index. A double-quoted value may span lines; the scan continues
 * from the opening quote in the full text, so an unterminated quote costs one linear scan.
 */
export function parseDotenv(text: string): DotenvResult {
  if (Buffer.byteLength(text, 'utf8') > MAX_PASTE_BYTES) throw new AppError('FILE_TOO_LARGE')
  let lineCount = 1
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineCount++
  if (text.endsWith('\n')) lineCount--
  if (lineCount > MAX_LINES) throw new AppError('FILE_TOO_LARGE')

  const byKey = new Map<string, DotenvRow>()
  const warnings: DotenvWarning[] = []
  let pos = 0
  let lineNo = 0

  /** End of the line starting at `from` (index of its newline, or text.length). */
  const eol = (from: number) => {
    const n = text.indexOf('\n', from)
    return n < 0 ? text.length : n
  }
  const stripCr = (l: string) => (l.endsWith('\r') ? l.slice(0, -1) : l)

  while (pos <= text.length) {
    if (pos === text.length && (text.length === 0 || text.endsWith('\n'))) break
    lineNo++
    const end = eol(pos)
    const line = stripCr(text.slice(pos, end)).trimStart()
    const startLine = lineNo
    let next = end + 1

    if (line === '' || line.startsWith('#')) {
      pos = next
      continue
    }
    const body = line.replace(/^export\s+(?=[^=\s]+\s*=)/, '')
    const m = /^([^=\s]+)\s*=(.*)$/s.exec(body)
    if (!m) {
      warnings.push({ line: startLine, code: 'UNPARSABLE' })
      pos = next
      continue
    }
    const key = m[1]!
    const raw = m[2]!.trimStart()
    let value: string | null = null

    if (raw.startsWith("'")) {
      const close = raw.indexOf("'", 1)
      if (close > 0 && restIsComment(raw.slice(close + 1))) value = raw.slice(1, close)
    } else if (raw.startsWith('"')) {
      // Find this quote's absolute index in the text, then scan forward once.
      const lineStart = pos + (stripCr(text.slice(pos, end)).length - line.length)
      const qStart = lineStart + (line.length - raw.length) + 1
      let out = ''
      let j = qStart
      let closed = false
      while (j < text.length) {
        const c = text[j]!
        if (c === '\\' && j + 1 < text.length && text[j + 1]! in ESCAPES) {
          out += ESCAPES[text[j + 1]!]
          j += 2
          continue
        }
        if (c === '"') {
          const restEnd = eol(j)
          closed = restIsComment(stripCr(text.slice(j + 1, restEnd)))
          if (closed) {
            // Count the lines the value spanned, then continue after its closing line.
            for (let k = qStart; k < j; k++) if (text.charCodeAt(k) === 10) lineNo++
            next = restEnd + 1
          }
          break
        }
        if (c === '\r' && text[j + 1] === '\n') {
          j++
          continue
        }
        out += c
        j++
      }
      if (closed) value = out
    } else {
      // Unquoted: a # preceded by whitespace (including the space right after =) starts a
      // comment, so `KEY= # note` is empty while `KEY=#c` keeps "#c".
      value = m[2]!.replace(/\s#.*$/s, '').trim()
    }

    pos = next
    if (value === null) {
      warnings.push({ line: startLine, code: 'UNPARSABLE' })
      continue
    }
    if (!KEY_NAME.test(key) || key === '__proto__') {
      warnings.push({ line: startLine, code: 'INVALID_KEY' })
      continue
    }
    if (value.length > MAX_VALUE_CHARS) {
      warnings.push({ line: startLine, code: 'VALUE_TOO_LARGE' })
      continue
    }
    const prev = byKey.get(key)
    if (prev) {
      warnings.push({ line: startLine, code: 'DUPLICATE', otherLine: prev.line })
      prev.value = value
      prev.line = startLine
    } else byKey.set(key, { key, value, line: startLine })
  }
  return { rows: [...byKey.values()], warnings }
}
