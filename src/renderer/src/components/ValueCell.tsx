// A detail value cell (DESIGN.md value-cell, frost-strip): the whole cell copies; Space reveals a
// secret and never copies; the eye reveals; "hides in N s" counts down. The strip never reflects
// the value's length (AC-9, AC-29).
import { Check, Copy, Eye, EyeOff } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { useLinger } from '../lib/useLinger'
import { revealKey, useVaultStore } from '../stores/useVaultStore'
import { Figure } from './Figure'

/** DESIGN.md motion.hide: the unwipe keyframe's length. */
export const HIDE_MS = 140

interface Props {
  id: string
  field: 'username' | 'password' | 'url' | 'value'
  keyName?: string
  name: string
  secret?: boolean
  plain?: string
  copiedWhat: string
}

export function ValueCell({ id, field, keyName, name, secret, plain, copiedWhat }: Props) {
  const rk = revealKey(id, field, keyName)
  const shown = useVaultStore((s) => s.revealed[rk])
  // On hide the value stays (aria-hidden, like the whole strip) while the frost wipes back over it.
  const wipe = useLinger(shown, HIDE_MS, rk)
  const copiedTag = useVaultStore((s) => s.copied)
  const reveal = useVaultStore((s) => s.reveal)
  const copy = useVaultStore((s) => s.copy)
  const tag = `cell:${rk}`
  const copied = copiedTag === tag
  const domKey = `${field}-${keyName ?? ''}`
  const descId = `hd-${domKey}`

  function onKey(e: KeyboardEvent) {
    if (secret && e.key === ' ') {
      e.preventDefault()
      void reveal(id, field, keyName)
    }
  }

  return (
    <div className="vgrp">
      <div className="vcw">
        {secret ? (
          <>
            <span className={`frost${shown ? ' open' : ''}`} aria-hidden="true">
              <span className={`wipe${wipe.leaving ? ' closing' : ''}`}>
                {wipe.value ? <span>{wipe.value.value}</span> : null}
              </span>
            </span>
            <span className="sr" id={descId}>
              {shown ? `Value shown: ${shown.value}` : 'Hidden value. Press Space to reveal.'}
            </span>
          </>
        ) : (
          <span className="fv" title={plain}>
            {plain}
          </span>
        )}
        <button
          type="button"
          className="vc"
          id={`cv-${domKey}`}
          aria-label={copied ? `Copied. ${name}` : name}
          aria-describedby={secret ? descId : undefined}
          onKeyDown={onKey}
          onClick={() => void copy(id, field, keyName, tag, copiedWhat)}
        />
      </div>
      {secret ? (
        <button
          type="button"
          className="eye"
          aria-label={`Reveal ${keyName ?? field}`}
          aria-pressed={Boolean(shown)}
          title={shown ? 'Hide (Space)' : 'Reveal (Space)'}
          onClick={() => void reveal(id, field, keyName)}
        >
          {shown ? (
            <EyeOff className="i" aria-hidden="true" />
          ) : (
            <Eye className="i" aria-hidden="true" />
          )}
        </button>
      ) : (
        <span className="nob" />
      )}
      <button
        type="button"
        className={`cpi${copied ? ' on' : ''}`}
        tabIndex={-1}
        aria-label={name}
        title={name}
        onClick={() => void copy(id, field, keyName, tag, copiedWhat)}
      >
        {copied ? (
          <Check className="i" aria-hidden="true" />
        ) : (
          <Copy className="i" aria-hidden="true" />
        )}
      </button>
      {copied ? (
        <span className="cpl" aria-hidden="true">
          Copied
        </span>
      ) : null}
      {shown ? (
        <span className="cdn" aria-hidden="true">
          hides in <Figure value={shown.left} /> s
        </span>
      ) : null}
    </div>
  )
}
