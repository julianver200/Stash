import { describe, expect, it } from 'vitest'
import { MAX_LINES, MAX_PASTE_BYTES, parseDotenv } from './dotenv'

const rows = (text: string) => parseDotenv(text).rows.map((r) => [r.key, r.value])

describe('parseDotenv (PRD AC-10)', () => {
  it('skips # comment lines and blank lines', () => {
    expect(rows('# top\n\nA=1\n   # indented comment\n\nB=2\n')).toEqual([
      ['A', '1'],
      ['B', '2'],
    ])
  })

  it('strips a leading "export "', () => {
    expect(rows('export API_KEY=abc\nexport   B=2')).toEqual([
      ['API_KEY', 'abc'],
      ['B', '2'],
    ])
  })

  it('single-quoted values are literal', () => {
    expect(rows(`A='a\\nb # not a comment $X'`)).toEqual([['A', 'a\\nb # not a comment $X']])
  })

  it('double-quoted values expand \\n and may span lines', () => {
    expect(rows('A="line1\\nline2"\nB="multi\nline\nvalue"\nC=3')).toEqual([
      ['A', 'line1\nline2'],
      ['B', 'multi\nline\nvalue'],
      ['C', '3'],
    ])
  })

  it('double-quoted values unescape \\" and \\\\', () => {
    expect(rows('A="say \\"hi\\" \\\\ ok"')).toEqual([['A', 'say "hi" \\ ok']])
  })

  it('drops an inline " #" comment on an unquoted value, and keeps a # without a space', () => {
    expect(rows('A=value # comment\nB=abc#def\nC=x\t# tab comment')).toEqual([
      ['A', 'value'],
      ['B', 'abc#def'],
      ['C', 'x'],
    ])
  })

  it('keeps everything after the first = and trims unquoted values; allows empty values', () => {
    expect(rows('URL=postgres://u:p@h/db?a=b\nE=\nS =  spaced  ')).toEqual([
      ['URL', 'postgres://u:p@h/db?a=b'],
      ['E', ''],
      ['S', 'spaced'],
    ])
  })

  it('a duplicate key keeps its last value and warns with both line numbers', () => {
    const r = parseDotenv('A=1\nB=2\nA=3')
    expect(r.rows.map((x) => [x.key, x.value])).toEqual([
      ['A', '3'],
      ['B', '2'],
    ])
    expect(r.warnings).toEqual([{ line: 3, code: 'DUPLICATE', otherLine: 1 }])
  })

  it('flags any other unparsable line with its line number and does not save it', () => {
    const r = parseDotenv('A=1\nthis is not a pair\nB="unterminated\nC=2')
    // The unterminated quote is flagged; the valid line after it is still saved.
    expect(r.rows.map((x) => x.key)).toEqual(['A', 'C'])
    expect(r.warnings).toEqual([
      { line: 2, code: 'UNPARSABLE' },
      { line: 3, code: 'UNPARSABLE' },
    ])
  })

  it('flags an invalid KEY name', () => {
    const r = parseDotenv('1BAD=x\nGOOD=y\nwith space=z')
    expect(r.rows.map((x) => x.key)).toEqual(['GOOD'])
    expect(r.warnings.map((w) => [w.line, w.code])).toEqual([
      [1, 'INVALID_KEY'],
      [3, 'UNPARSABLE'],
    ])
  })

  it('handles CRLF line endings', () => {
    expect(rows('A=1\r\nB="x"\r\n')).toEqual([
      ['A', '1'],
      ['B', 'x'],
    ])
  })

  it('text after a closing quote other than a comment is unparsable', () => {
    expect(parseDotenv(`A='x' junk`).warnings).toEqual([{ line: 1, code: 'UNPARSABLE' }])
    expect(rows(`A='x' # ok`)).toEqual([['A', 'x']])
  })

  it('caps pastes at 1 MiB and 5,000 lines (edge case "Very large paste")', () => {
    expect(() => parseDotenv('A=1\n'.repeat(MAX_LINES + 1))).toThrow(
      expect.objectContaining({ code: 'FILE_TOO_LARGE' }),
    )
    expect(() => parseDotenv('A=' + 'x'.repeat(MAX_PASTE_BYTES))).toThrow(
      expect.objectContaining({ code: 'FILE_TOO_LARGE' }),
    )
  })
})

describe('reserved KEY names', () => {
  it('__proto__ is an invalid KEY name', () => {
    expect(parseDotenv('__proto__=x').warnings).toEqual([{ line: 1, code: 'INVALID_KEY' }])
  })
})

describe('Stage 4 review', () => {
  it('a value that is only a comment is empty; a # with no space before it is the value', () => {
    expect(rows('API_KEY= # fill me in\nB=   #x\nC=#c')).toEqual([
      ['API_KEY', ''],
      ['B', ''],
      ['C', '#c'],
    ])
  })

  it('"export" is stripped only when a KEY follows it', () => {
    expect(rows('export=1')).toEqual([['export', '1']])
    // With no KEY after it, "export" is the key itself rather than a stripped prefix.
    expect(rows('export  =1')).toEqual([['export', '1']])
  })

  it('a value over 64 KiB is flagged and not saved', () => {
    const r = parseDotenv(`BIG=${'x'.repeat(65_537)}\nOK=1`)
    expect(r.rows.map((x) => x.key)).toEqual(['OK'])
    expect(r.warnings).toEqual([{ line: 1, code: 'VALUE_TOO_LARGE' }])
  })

  it('an unterminated quote over a 1 MiB paste stays fast', () => {
    const text = 'A="' + 'x'.repeat(200) + ('\n' + 'y'.repeat(200)).repeat(4900)
    const s = performance.now()
    parseDotenv(text)
    // It took 2.8 s before the single-pass scan; 1 s leaves room for a loaded CI machine.
    expect(performance.now() - s).toBeLessThan(1000)
  })

  it('a multi-line double-quoted value still reports the right line numbers after it', () => {
    const r = parseDotenv('A="x\ny\nz"\nbad line\nB=2')
    expect(r.rows.map((x) => [x.key, x.value])).toEqual([
      ['A', 'x\ny\nz'],
      ['B', '2'],
    ])
    expect(r.warnings).toEqual([{ line: 4, code: 'UNPARSABLE' }])
  })
})
