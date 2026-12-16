import { useEffect, useState } from 'react'

/** True on mount for `ms` ms so initial list stagger plays once and never replays on later inserts. */
export function useEntering(ms = 400): boolean {
  const [entering, setEntering] = useState(true)
  useEffect(() => {
    const t = window.setTimeout(() => setEntering(false), ms)
    return () => window.clearTimeout(t)
  }, [ms])
  return entering
}

/**
 * Returns an alternating `'nav-a'` / `'nav-b'` class for `ms` ms on mount and whenever `trigger`
 * changes, then clears to `''`. Alternating class names restart CSS animations on reused DOM nodes
 * (e.g. switching between ListPane views or DetailPane entries) without remounting or losing state.
 */
export function useNavClass(trigger: string, ms = 400): '' | 'nav-a' | 'nav-b' {
  const [state, setState] = useState<{
    trigger: string
    phase: 'nav-a' | 'nav-b'
    active: boolean
  }>({ trigger, phase: 'nav-a', active: true })

  if (state.trigger !== trigger) {
    setState({
      trigger,
      phase: state.phase === 'nav-a' ? 'nav-b' : 'nav-a',
      active: true,
    })
  }

  useEffect(() => {
    const t = window.setTimeout(
      () => setState((cur) => (cur.active ? { ...cur, active: false } : cur)),
      ms,
    )
    return () => window.clearTimeout(t)
  }, [trigger, ms])

  return state.active ? state.phase : ''
}
