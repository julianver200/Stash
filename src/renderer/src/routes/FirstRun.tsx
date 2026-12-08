// First run (DESIGN.md components.first-run; PRD AC-1, AC-2): Password, Tuning, Recovery code,
// Confirm. Nothing is written until the two groups are confirmed.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BrandMark } from '../components/BrandMark'
import { Button } from '../components/ui/button'
import { TextField } from '@/components/TextField'
import { Progress } from '../components/ui/progress'
import { CodeSteps, confirmError } from '../components/CodeSteps'
import { Figure } from '../components/Figure'
import { announce, api } from '../lib/api'
import { useAppStore } from '../stores/useAppStore'

type Step = 1 | 2 | 3 | 4

export function FirstRun() {
  const refresh = useAppStore((s) => s.refresh)
  const [step, setStep] = useState<Step>(1)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [pwErr, setPwErr] = useState<string | null>(null)
  const [groups, setGroups] = useState<string[]>([])
  const [confirm, setConfirm] = useState<[number, number]>([1, 2])
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    heading.current?.focus()
  }, [step])

  async function create(e: FormEvent) {
    e.preventDefault()
    if (pw !== pw2) {
      setPwErr("Those passwords don't match.")
      return
    }
    setPwErr(null)
    setStep(2)
    const r = await api.vaultCreate({ password: pw })
    setPw('')
    setPw2('')
    if (!r.ok) {
      setStep(1)
      setPwErr("Couldn't create the vault. Try again.")
      return
    }
    setGroups(r.data.groups)
    setConfirm(r.data.confirm)
    setStep(3)
  }

  async function startOver() {
    await api.vaultCancelPending({})
    setGroups([])
    setStep(1)
  }

  return (
    <div className="lock">
      <div className={step >= 3 ? 'lockcard wide' : 'lockcard'}>
        <BrandMark />
        <p className="meta stepl">
          Step <Figure value={step} /> of <Figure value={4} />
        </p>
        {step === 1 && (
          <form className="cardform" onSubmit={create}>
            <h1 ref={heading} tabIndex={-1}>
              Create your vault
            </h1>
            <p>Choose a master password. Stash can't reset it for you.</p>
            <TextField
              label="Master password"
              type="password"
              value={pw}
              autoFocus
              onChange={(e) => setPw(e.target.value)}
            />
            <TextField
              label="Confirm master password"
              type="password"
              value={pw2}
              error={pwErr}
              onChange={(e) => setPw2(e.target.value)}
            />
            <Button
              type="submit"
              variant="default"
              size="lg"
              className="w-full"
              disabled={!pw || !pw2}
            >
              Continue
            </Button>
          </form>
        )}
        {step === 2 && (
          <div className="cardform">
            <h1 ref={heading} tabIndex={-1}>
              Create your vault
            </h1>
            <p>Tuning encryption for this computer…</p>
            <Progress label="Tuning encryption" />
          </div>
        )}
        {step >= 3 && (
          <CodeSteps
            groups={groups}
            confirm={confirm}
            title="Save your recovery code"
            level={1}
            cancelLabel="Start over"
            onStepChange={(s) => setStep(s === 'show' ? 3 : 4)}
            onCancel={() => void startOver()}
            onConfirm={async (g) => {
              const r = await api.vaultConfirmRecovery({ groups: g })
              if (!r.ok) return confirmError(r.code)
              setGroups([])
              announce('Vault created.')
              await refresh()
              return null
            }}
          />
        )}
      </div>
    </div>
  )
}
