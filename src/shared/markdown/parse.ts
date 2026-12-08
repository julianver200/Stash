// The one Markdown parser, shared by main and the renderer (ipc.md BodyPart). It produces a plain
// tree: no HTML is ever passed through (raw HTML is text), images become their alt text, and links
// keep their URL only so they can be copied (PRD AC-23). Code blocks and links are numbered in
// document order so main can copy exactly one of them.
export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong'; children: Inline[] }
  | { t: 'em'; children: Inline[] }
  | { t: 'link'; children: Inline[]; url: string; index: number }
  | { t: 'image'; alt: string }

export interface ListItem {
  checked: boolean | null
  inline: Inline[]
  /** The nth checklist item in the document, for toggling; null when not a checklist item. */
  taskIndex: number | null
  /** Zero-based source line (after CRLF normalisation). */
  line: number
}

export type Block =
  | { t: 'heading'; level: number; inline: Inline[] }
  | { t: 'paragraph'; inline: Inline[] }
  | { t: 'list'; ordered: boolean; items: ListItem[] }
  | { t: 'code'; lang: string; text: string; index: number }
  | { t: 'quote'; inline: Inline[] }
  | { t: 'hr' }

const FENCE = /^\s{0,3}(```|~~~)\s*([\w+-]*)\s*$/
const LIST = /^\s{0,3}([-*+]|\d+[.)])\s+(.*)$/
const TASK = /^\[( |x|X)\]\s+(.*)$/

interface Counters {
  link: number
  code: number
  task: number
}

function inline(src: string, c: Counters): Inline[] {
  const out: Inline[] = []
  let buf = ''
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf })
    buf = ''
  }
  let i = 0
  while (i < src.length) {
    const ch = src[i]!
    if (ch === '\\' && i + 1 < src.length && /[\\`*_[\]()!#]/.test(src[i + 1]!)) {
      buf += src[i + 1]
      i += 2
      continue
    }
    if (ch === '`') {
      const end = src.indexOf('`', i + 1)
      if (end > i) {
        flush()
        out.push({ t: 'code', v: src.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }
    if (ch === '!' && src[i + 1] === '[') {
      const m = /^!\[([^\]]*)\]\(([^)\s]*)[^)]*\)/.exec(src.slice(i))
      if (m) {
        flush()
        out.push({ t: 'image', alt: m[1]! })
        i += m[0].length
        continue
      }
    }
    if (ch === '[') {
      const m = /^\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(src.slice(i))
      if (m) {
        flush()
        out.push({ t: 'link', children: inline(m[1]!, c), url: m[2]!, index: c.link++ })
        i += m[0].length
        continue
      }
    }
    if ((ch === '*' || ch === '_') && src[i + 1] === ch) {
      const end = src.indexOf(ch + ch, i + 2)
      if (end > i + 2) {
        flush()
        out.push({ t: 'strong', children: inline(src.slice(i + 2, end), c) })
        i = end + 2
        continue
      }
    }
    if (ch === '*' || ch === '_') {
      const end = src.indexOf(ch, i + 1)
      if (end > i + 1 && src[i + 1] !== ' ') {
        flush()
        out.push({ t: 'em', children: inline(src.slice(i + 1, end), c) })
        i = end + 1
        continue
      }
    }
    buf += ch
    i++
  }
  flush()
  return out
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  const c: Counters = { link: 0, code: 0, task: 0 }
  let para: string[] = []
  const endPara = () => {
    if (para.length) blocks.push({ t: 'paragraph', inline: inline(para.join(' '), c) })
    para = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const fence = FENCE.exec(line)
    if (fence) {
      endPara()
      const marker = fence[1]!
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i]!.trimStart().startsWith(marker)) body.push(lines[i++]!)
      while (body.length && body.at(-1) === '' && i >= lines.length) body.pop()
      blocks.push({ t: 'code', lang: fence[2] ?? '', text: body.join('\n'), index: c.code++ })
      continue
    }
    if (line.trim() === '') {
      endPara()
      continue
    }
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (h) {
      endPara()
      blocks.push({ t: 'heading', level: h[1]!.length, inline: inline(h[2]!, c) })
      continue
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      endPara()
      blocks.push({ t: 'hr' })
      continue
    }
    if (/^\s{0,3}>/.test(line)) {
      endPara()
      blocks.push({ t: 'quote', inline: inline(line.replace(/^\s{0,3}>\s?/, ''), c) })
      continue
    }
    const li = LIST.exec(line)
    if (li) {
      endPara()
      const ordered = /\d/.test(li[1]!)
      const last = blocks.at(-1)
      const list =
        last && last.t === 'list' && last.ordered === ordered
          ? last
          : (blocks[blocks.push({ t: 'list', ordered, items: [] }) - 1] as Extract<
              Block,
              { t: 'list' }
            >)
      const task = TASK.exec(li[2]!)
      list.items.push(
        task
          ? { checked: task[1] !== ' ', inline: inline(task[2]!, c), taskIndex: c.task++, line: i }
          : { checked: null, inline: inline(li[2]!, c), taskIndex: null, line: i },
      )
      continue
    }
    para.push(line.trim())
  }
  endPara()
  return blocks
}

function walkInline(xs: Inline[], fn: (x: Inline) => void): void {
  for (const x of xs) {
    fn(x)
    if (x.t === 'strong' || x.t === 'em' || x.t === 'link') walkInline(x.children, fn)
  }
}

export function codeBlock(blocks: Block[], index: number): string | null {
  for (const b of blocks) if (b.t === 'code' && b.index === index) return b.text
  return null
}

export function linkUrl(blocks: Block[], index: number): string | null {
  let found: string | null = null
  const visit = (xs: Inline[]) =>
    walkInline(xs, (x) => {
      if (x.t === 'link' && x.index === index) found = x.url
    })
  for (const b of blocks) {
    if (b.t === 'heading' || b.t === 'paragraph' || b.t === 'quote') visit(b.inline)
    else if (b.t === 'list') for (const it of b.items) visit(it.inline)
  }
  return found
}

/**
 * Flips the nth checklist item (AC-36). The parser finds the item, so code fences are read the
 * same way the note is rendered; line endings are normalised to \n like the parser's.
 */
export function toggleChecklist(src: string, taskIndex: number, to?: boolean): string {
  const text = src.replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  for (const b of parseMarkdown(text)) {
    if (b.t !== 'list') continue
    const item = b.items.find((it) => it.taskIndex === taskIndex)
    if (!item) continue
    const m = /^(\s{0,3}(?:[-*+]|\d+[.)])\s+\[)( |x|X)(\].*)$/.exec(lines[item.line]!)
    if (!m) return text
    const checked = to ?? m[2] === ' '
    lines[item.line] = m[1] + (checked ? 'x' : ' ') + m[3]
    return lines.join('\n')
  }
  return src
}

/** Whether the nth checklist item is ticked; null if there is no such item. */
export function checklistChecked(src: string, taskIndex: number): boolean | null {
  for (const b of parseMarkdown(src)) {
    if (b.t !== 'list') continue
    const item = b.items.find((it) => it.taskIndex === taskIndex)
    if (item) return item.checked
  }
  return null
}
