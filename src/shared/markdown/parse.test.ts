import { describe, expect, it } from 'vitest'
import {
  codeBlock,
  linkUrl,
  parseMarkdown,
  toggleChecklist,
  checklistChecked,
  type Block,
  type Inline,
} from './parse'

const text = (xs: Inline[]): string =>
  xs
    .map((x) =>
      x.t === 'text' || x.t === 'code'
        ? x.v
        : x.t === 'link'
          ? text(x.children)
          : x.t === 'image'
            ? x.alt
            : text(x.children),
    )
    .join('')

describe('parseMarkdown', () => {
  it('parses headings, paragraphs, lists, checklists, and fenced code', () => {
    const b = parseMarkdown(
      '# Runbook\n\nPromote the **replica**.\n\n- one\n- [x] done\n- [ ] todo\n\n```bash\npsql -c "select 1"\n```\n',
    )
    expect(b.map((x) => x.t)).toEqual(['heading', 'paragraph', 'list', 'code'])
    const list = b[2] as Extract<Block, { t: 'list' }>
    expect(list.items.map((i) => i.checked)).toEqual([null, true, false])
    const code = b[3] as Extract<Block, { t: 'code' }>
    expect(code).toMatchObject({ lang: 'bash', text: 'psql -c "select 1"', index: 0 })
  })

  it('raw HTML and <script> are plain text, never markup (AC-23)', () => {
    const b = parseMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>')
    expect(b.every((x) => x.t === 'paragraph')).toBe(true)
    expect(text((b[0] as Extract<Block, { t: 'paragraph' }>).inline)).toBe(
      '<script>alert(1)</script>',
    )
  })

  it('an image becomes its alt text; it is never loaded (AC-23)', () => {
    const b = parseMarkdown('![diagram](https://example.com/x.png)')
    const p = b[0] as Extract<Block, { t: 'paragraph' }>
    expect(p.inline).toEqual([{ t: 'image', alt: 'diagram' }])
    expect(JSON.stringify(b)).not.toContain('example.com')
  })

  it('links keep their URL for copying and are numbered in document order', () => {
    const b = parseMarkdown(
      'See [docs](https://a.example) and [api](https://b.example).\n\n```\nx\n```\n\n[c](https://c.example)',
    )
    expect(linkUrl(b, 0)).toBe('https://a.example')
    expect(linkUrl(b, 2)).toBe('https://c.example')
    expect(linkUrl(b, 3)).toBeNull()
    expect(codeBlock(b, 0)).toBe('x')
    expect(codeBlock(b, 1)).toBeNull()
  })

  it('inline code, bold, and italics', () => {
    const p = parseMarkdown('Use `KEY=1`, **bold**, and *it*.')[0] as Extract<
      Block,
      { t: 'paragraph' }
    >
    expect(p.inline.map((x) => x.t)).toEqual([
      'text',
      'code',
      'text',
      'strong',
      'text',
      'em',
      'text',
    ])
  })

  it('an unterminated fence runs to the end without losing text', () => {
    const b = parseMarkdown('```js\nconst a = 1\n')
    expect(b).toEqual([{ t: 'code', lang: 'js', text: 'const a = 1', index: 0 }])
  })
})

describe('toggleChecklist (AC-36)', () => {
  it('flips exactly the nth checklist item in the source', () => {
    const src = '- [ ] a\n- plain\n- [x] b\n* [ ] c'
    expect(toggleChecklist(src, 0)).toBe('- [x] a\n- plain\n- [x] b\n* [ ] c')
    expect(toggleChecklist(src, 1)).toBe('- [ ] a\n- plain\n- [ ] b\n* [ ] c')
    expect(toggleChecklist(src, 2)).toBe('- [ ] a\n- plain\n- [x] b\n* [x] c')
    expect(toggleChecklist(src, 3)).toBe(src)
  })
  it('sets the nth item to a given state, and reads it back', () => {
    const src = '- [ ] a\n- [x] b'
    expect(toggleChecklist(src, 0, false)).toBe(src)
    expect(toggleChecklist(src, 1, false)).toBe('- [ ] a\n- [ ] b')
    expect(checklistChecked(src, 0)).toBe(false)
    expect(checklistChecked(src, 1)).toBe(true)
    expect(checklistChecked(src, 2)).toBeNull()
  })
  it('ignores checkbox-looking lines inside a code fence', () => {
    const src = '```\n- [ ] not a task\n```\n- [ ] task'
    expect(toggleChecklist(src, 0)).toBe('```\n- [ ] not a task\n```\n- [x] task')
  })
})

describe('toggleChecklist agrees with the parser (Stage 5 review)', () => {
  it('a closing fence with trailing text closes the fence for both', () => {
    const src = '```\ncode\n``` # end\n- [ ] after the fence'
    const items = parseMarkdown(src).flatMap((b) => (b.t === 'list' ? b.items : []))
    expect(items).toHaveLength(1)
    expect(toggleChecklist(src, 0)).toBe('```\ncode\n``` # end\n- [x] after the fence')
  })
  it('works on CRLF bodies', () => {
    expect(toggleChecklist('- [ ] a\r\n- [ ] b', 1)).toBe('- [ ] a\n- [x] b')
  })
})
