// window.stashApi: exactly one function per channel and one subscription per event. ipcRenderer
// itself is never exposed (rules.md IPC). The preload validates nothing; main is the boundary.
import { contextBridge, ipcRenderer } from 'electron'
import { methodName } from '../shared/ipc/api'
import { CHANNEL_NAMES, EVENT_NAMES } from '../shared/ipc/names'

const api: Record<string, unknown> = {}
for (const channel of CHANNEL_NAMES) {
  api[methodName(channel)] = (input: unknown) => ipcRenderer.invoke(channel, input ?? {})
}
for (const event of EVENT_NAMES) {
  api[methodName(event)] = (cb: (payload: unknown) => void) => {
    const listener = (_e: unknown, payload: unknown) => cb(payload)
    ipcRenderer.on(event, listener)
    return () => ipcRenderer.removeListener(event, listener)
  }
}

contextBridge.exposeInMainWorld('stashApi', Object.freeze(api))
