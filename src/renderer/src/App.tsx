import { useEffect } from 'react'
import { FirstRun } from './routes/FirstRun'
import { Shell } from './routes/Shell'
import { Unlock } from './routes/Unlock'
import { Damaged, Newer } from './routes/VaultProblem'
import { useAppStore } from './stores/useAppStore'

export function App() {
  const screen = useAppStore((s) => s.screen)
  const refresh = useAppStore((s) => s.refresh)

  useEffect(() => {
    void refresh()
  }, [refresh])

  switch (screen) {
    case 'loading':
      return null
    case 'first-run':
      return <FirstRun />
    case 'unlock':
      return <Unlock />
    case 'damaged':
      return <Damaged />
    case 'newer':
      return <Newer />
    case 'app':
      return <Shell />
  }
}
