import { lazy, Suspense, useEffect } from 'react'
import { Unlock } from './routes/Unlock'
import { useAppStore } from './stores/useAppStore'

const Shell = lazy(() => import('./routes/Shell').then((m) => ({ default: m.Shell })))
const FirstRun = lazy(() => import('./routes/FirstRun').then((m) => ({ default: m.FirstRun })))
const Damaged = lazy(() => import('./routes/VaultProblem').then((m) => ({ default: m.Damaged })))
const Newer = lazy(() => import('./routes/VaultProblem').then((m) => ({ default: m.Newer })))

export function App() {
  const screen = useAppStore((s) => s.screen)
  const refresh = useAppStore((s) => s.refresh)

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Preload the unlocked shell while idle on the lock screen so unlock lands without a chunk wait.
  useEffect(() => {
    if (screen !== 'unlock') return
    const preload = () => {
      void import('./routes/Shell')
    }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(preload)
      return () => window.cancelIdleCallback(id)
    }
    const t = window.setTimeout(preload, 150)
    return () => window.clearTimeout(t)
  }, [screen])

  switch (screen) {
    case 'loading':
      return null
    case 'first-run':
      return (
        <Suspense fallback={null}>
          <FirstRun />
        </Suspense>
      )
    case 'unlock':
      return <Unlock />
    case 'damaged':
      return (
        <Suspense fallback={null}>
          <Damaged />
        </Suspense>
      )
    case 'newer':
      return (
        <Suspense fallback={null}>
          <Newer />
        </Suspense>
      )
    case 'app':
      return (
        <Suspense fallback={null}>
          <Shell />
        </Suspense>
      )
  }
}
