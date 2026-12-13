import { expect, test } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

// DESIGN.md, Voice & Content Strategy: no UI string uses a word from "Words avoided", and none
// has an exclamation mark or emoji. Reads every string and JSX text in the renderer with the
// TypeScript parser, so code such as `a!.b` or `!ok` is never mistaken for copy.
// The renderer, plus main's own copy (tray menu, native dialogs, damaged-entry title).
const ROOTS = [join('src', 'renderer', 'src'), join('src', 'main')]
const AVOIDED =
  /\b(frozen|freeze|thaw\w*|samples?|specimens?|cryo\w*)\b|military[- ]grade|unhackable|bank[- ]level/i
const EMOJI = /\p{Extended_Pictographic}/u

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name)
    if (d.isDirectory()) return files(p)
    return /\.tsx?$/.test(d.name) && !/\.test\.tsx?$/.test(d.name) && d.name !== 'bip39-english.ts'
      ? [p]
      : []
  })
}

/** True inside className="…", or inside cn(), cva(), or clsx(): Tailwind classes, not copy. */
function inClassNames(n: ts.Node): boolean {
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) return p.name.getText() === 'className'
    if (ts.isCallExpression(p) && /^(cn|cva|clsx)$/.test(p.expression.getText())) return true
  }
  return false
}

/** Text a person could read: JSX text and string literals. */
function copy(path: string): { text: string; line: number }[] {
  const src = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const out: { text: string; line: number }[] = []
  const visit = (n: ts.Node) => {
    let text: string | null = null
    if (ts.isJsxText(n)) text = n.text.trim()
    else if (
      ts.isStringLiteral(n) ||
      ts.isNoSubstitutionTemplateLiteral(n) ||
      ts.isTemplateHead(n) ||
      ts.isTemplateMiddle(n) ||
      ts.isTemplateTail(n)
    ) {
      // Every string but imports and class names; one-word labels count too.
      if (!ts.isImportDeclaration(n.parent) && !inClassNames(n)) text = n.text
    }
    if (text) out.push({ text, line: src.getLineAndCharacterOfPosition(n.getStart()).line + 1 })
    n.forEachChild(visit)
  }
  visit(src)
  return out
}

test('no UI string uses an avoided word, an exclamation mark, or emoji', () => {
  const hits: string[] = []
  for (const f of ROOTS.flatMap(files)) {
    for (const { text, line } of copy(f)) {
      const where = `${relative('.', f)}:${line}`
      if (AVOIDED.test(text)) hits.push(`${where} avoided word: ${text}`)
      // An exclamation mark only counts in prose (two words), never in code-like strings.
      if (/[A-Za-z] [A-Za-z]/.test(text) && /[A-Za-z]!(\s|$)/.test(text))
        hits.push(`${where} exclamation mark: ${text}`)
      if (EMOJI.test(text)) hits.push(`${where} emoji: ${text}`)
    }
  }
  expect(hits).toEqual([])
})
