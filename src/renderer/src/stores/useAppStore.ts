// Top-level screen state. Only metadata and UI state live here; nothing persists (rules.md).
import { create } from 'zustand'
import type { VaultStatus } from '../../../shared/ipc/channels'
import { api } from '../lib/api'

export type Screen = 'loading' | 'first-run' | 'unlock' | 'damaged' | 'newer' | 'app'

interface AppState {
  screen: Screen
  status: VaultStatus | null
  refresh: () => Promise<void>
  show: (screen: Screen) => void
}

export const useAppStore = create<AppState>((set) => ({
  screen: 'loading',
  status: null,
  show: (screen) => set({ screen }),
  refresh: async () => {
    const r = await api.vaultStatus({})
    if (!r.ok) return
    const s = r.data
    const screen: Screen =
      s.state === 'UNINIT' ? 'first-run' : s.state === 'UNLOCKED' ? 'app' : 'unlock'
    set({ status: s, screen })
  },
}))
