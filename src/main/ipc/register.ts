// Electron wiring for the gateway: ipcMain.handle only, never ipcMain.on (rules.md IPC).
import { ipcMain, type BrowserWindow } from 'electron'
import {
  CHANNELS,
  type ChannelName,
  type EventName,
  type EventPayloads,
} from '../../shared/ipc/channels'
import { DROP, type Gateway } from './gateway'

export function registerChannels(gateway: Gateway): void {
  for (const channel of Object.keys(CHANNELS) as ChannelName[]) {
    ipcMain.handle(channel, (event, input: unknown) => {
      const url = event.senderFrame?.url
      return gateway.dispatch(channel, url, input).then((reply) =>
        // A foreign frame gets no reply at all: the promise never settles for it.
        reply === DROP ? new Promise<never>(() => {}) : reply,
      )
    })
  }
}

export function sendEvent<E extends EventName>(
  win: BrowserWindow | null,
  name: E,
  payload: EventPayloads[E],
): void {
  if (win && !win.isDestroyed()) win.webContents.send(name, payload)
}

/** app://stash in production; the exact Vite origin in development (docs/technical/ipc.md, Origin). */
export function trustedOrigin(devOrigin?: string) {
  return (url: string | undefined): boolean => {
    if (!url) return false
    if (url.startsWith('app://stash/')) return true
    return Boolean(devOrigin && (url === devOrigin || url.startsWith(`${devOrigin}/`)))
  }
}
