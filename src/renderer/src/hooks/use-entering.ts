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
