// Rendered Secure Note (DESIGN.md markdown; PRD AC-23, AC-36). Built from the shared parser's
// tree as React elements: no HTML from the note is ever injected. Links are buttons that copy
// their URL and never navigate; images show their alt text. Code is highlighted by highlight.js,
// whose output escapes the source and adds only span tags with classes.
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import ini from 'highlight.js/lib/languages/ini'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import python from 'highlight.js/lib/languages/python'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import yaml from 'highlight.js/lib/languages/yaml'
import { Check, Copy } from 'lucide-react'
import { useMemo } from 'react'
import { parseMarkdown, type Block, type Inline } from '../../../shared/markdown/parse'
import { useVaultStore } from '../stores/useVaultStore'

for (const [n, l] of Object.entries({
  bash,
  ini,
  javascript,
  json,
  python,
  sql,
  typescript,
  yaml,
})) {
  hljs.registerLanguage(n, l)
}
hljs.registerAliases(['sh', 'shell', 'zsh'], { languageName: 'bash' })
hljs.registerAliases(['env', 'dotenv', 'toml'], { languageName: 'ini' })
hljs.registerAliases(['js', 'jsx'], { languageName: 'javascript' })
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' })
hljs.registerAliases(['yml'], { languageName: 'yaml' })
hljs.registerAliases(['py'], { languageName: 'python' })

interface Props {
  noteId: string
  body: string
  onToggle?: (taskIndex: number) => void
}

export function Markdown({ noteId, body, onToggle }: Props) {
  const blocks = useMemo(() => parseMarkdown(body), [body])
  const top = Math.min(
    7,
    ...blocks.filter((b) => b.t === 'heading').map((b) => (b as { level: number }).level),
  )
  return (
    <div className="prose">
      {blocks.map((b, i) => (
        <BlockView key={i} b={b} noteId={noteId} top={top} onToggle={onToggle} />
      ))}
    </div>
  )
}

function BlockView({
  b,
  noteId,
  top,
  onToggle,
}: {
  b: Block
  noteId: string
  top: number
  onToggle?: (taskIndex: number) => void
}) {
  switch (b.t) {
    case 'heading': {
      // The shallowest level in the note becomes h2, each deeper level the next rank.
      const rank = Math.min(6, 2 + (b.level - top))
      const H = `h${rank}` as 'h2'
      return (
        <H className={`md-h${Math.min(3, b.level)}`}>
          <InlineView xs={b.inline} noteId={noteId} />
        </H>
      )
    }
    case 'paragraph':
      return (
        <p>
          <InlineView xs={b.inline} noteId={noteId} />
        </p>
      )
    case 'quote':
      return (
        <blockquote>
          <InlineView xs={b.inline} noteId={noteId} />
        </blockquote>
      )
    case 'hr':
      return <hr />
    case 'code':
      return <CodeBlock noteId={noteId} index={b.index} lang={b.lang} text={b.text} />
    case 'list': {
      const L = b.ordered ? 'ol' : 'ul'
      return (
        <L className={b.items.some((it) => it.checked !== null) ? 'tasks' : undefined}>
          {b.items.map((it, j) => (
            <li key={j} className={it.checked ? 'done' : undefined}>
              {it.checked !== null && it.taskIndex !== null ? (
                <label className="task">
                  <input
                    type="checkbox"
                    checked={it.checked}
                    disabled={!onToggle}
                    onChange={() => onToggle?.(it.taskIndex!)}
                  />
                  <span>
                    <InlineView xs={it.inline} noteId={noteId} />
                  </span>
                </label>
              ) : (
                <InlineView xs={it.inline} noteId={noteId} />
              )}
            </li>
          ))}
        </L>
      )
    }
  }
}

function InlineView({ xs, noteId }: { xs: Inline[]; noteId: string }) {
  const copy = useVaultStore((s) => s.copy)
  return (
    <>
      {xs.map((x, i) => {
        switch (x.t) {
          case 'text':
            return <span key={i}>{x.v}</span>
          case 'code':
            return <code key={i}>{x.v}</code>
          case 'strong':
            return (
              <strong key={i}>
                <InlineView xs={x.children} noteId={noteId} />
              </strong>
            )
          case 'em':
            return (
              <em key={i}>
                <InlineView xs={x.children} noteId={noteId} />
              </em>
            )
          case 'image':
            return (
              <span key={i} className="imgalt">
                {x.alt || 'Image'}
              </span>
            )
          case 'link':
            return (
              <button
                key={i}
                type="button"
                className="mdlink"
                title="Copy URL"
                onClick={() => void copyPart(copy, noteId, 'link', x.index, 'URL copied')}
              >
                <InlineView xs={x.children} noteId={noteId} />
                <span className="sr">, copy URL</span>
              </button>
            )
        }
      })}
    </>
  )
}

type CopyFn = ReturnType<typeof useVaultStore.getState>['copy']

function copyPart(
  copy: CopyFn,
  noteId: string,
  kind: 'code' | 'link',
  index: number,
  what: string,
) {
  return copy(noteId, 'body', undefined, `part:${noteId}:${kind}:${index}`, what, { kind, index })
}

function CodeBlock({
  noteId,
  index,
  lang,
  text,
}: {
  noteId: string
  index: number
  lang: string
  text: string
}) {
  const copy = useVaultStore((s) => s.copy)
  const copied = useVaultStore((s) => s.copied === `part:${noteId}:code:${index}`)
  const html = useMemo(
    () =>
      lang && hljs.getLanguage(lang)
        ? hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
        : null,
    [text, lang],
  )
  return (
    <div className="codeb">
      <div className="codebar">
        <span className="meta">{lang}</span>
        <button
          type="button"
          className={`codecopy${copied ? ' on' : ''}`}
          onClick={() => void copyPart(copy, noteId, 'code', index, 'Code block copied')}
        >
          {copied ? (
            <Check className="i s14" aria-hidden="true" />
          ) : (
            <Copy className="i s14" aria-hidden="true" />
          )}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {html !== null ? (
        // highlight.js escapes the code and wraps tokens in <span class="hljs-…"> only.
        <pre className="mono">
          <code dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
      ) : (
        <pre className="mono">
          <code>{text}</code>
        </pre>
      )}
    </div>
  )
}
