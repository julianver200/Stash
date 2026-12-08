// The rolling 2FA code (PRD AC-18; DESIGN.md totp): main computes it; the secret never arrives.
import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { Figure } from './Figure'
import { useVaultStore } from '../stores/useVaultStore'

export function TotpCell({ id, title }: { id: string; title: string }) {
  const [code, setCode] = useState<string | null>(null)
  const [left, setLeft] = useState(0)
  const [period, setPeriod] = useState(30)
  const copy = useVaultStore((s) => s.copy)
  const copied = useVaultStore((s) => s.copied === `cell:${id}:totp`)

  useEffect(() => {
    let live = true
    let timer = 0
    const refresh = async () => {
      const r = await api.entryTotp({ id })
      if (!live) return
      if (r.ok) {
        setCode(r.data.code)
        setLeft(r.data.secondsLeft)
        setPeriod(r.data.period)
        timer = window.setTimeout(() => void refresh(), r.data.secondsLeft * 1000 + 50)
      }
    }
    void refresh()
    const tick = window.setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000)
    return () => {
      live = false
      window.clearTimeout(timer)
      window.clearInterval(tick)
    }
  }, [id])

  const urgent = left <= 5
  return (
    <div className="vgrp">
      <div className="vcw">
        <span className="totp mono">
          {code
            ? `${code.slice(0, Math.ceil(code.length / 2))} ${code.slice(Math.ceil(code.length / 2))}`
            : '—'}
          <span
            className={`ring${urgent ? ' urgent' : ''}`}
            style={{ ['--p' as string]: `${(left / period) * 100}%` }}
            aria-hidden="true"
          />
          <span className={`tleft${urgent ? ' urgent' : ''}`} aria-hidden="true">
            <Figure value={left} tone={urgent ? 'danger' : 'ink'} /> s
          </span>
        </span>
        <button
          type="button"
          className="vc"
          aria-label={copied ? 'Copied. Copy 2FA code' : 'Copy 2FA code'}
          onClick={() =>
            void copy(id, 'totp', undefined, `cell:${id}:totp`, `2FA code for ${title} copied`)
          }
        />
      </div>
      <span className="nob" />
      <button
        type="button"
        className={`cpi${copied ? ' on' : ''}`}
        tabIndex={-1}
        aria-label="Copy 2FA code"
        onClick={() =>
          void copy(id, 'totp', undefined, `cell:${id}:totp`, `2FA code for ${title} copied`)
        }
      >
        {copied ? (
          <Check className="i" aria-hidden="true" />
        ) : (
          <Copy className="i" aria-hidden="true" />
        )}
      </button>
    </div>
  )
}
