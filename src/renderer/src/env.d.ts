/// <reference types="vite/client" />
import type { StashApi } from '../../shared/ipc/api'

declare global {
  interface Window {
    stashApi: StashApi
  }
}
