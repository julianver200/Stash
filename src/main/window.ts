// The hardened main window (ARCHITECTURE.md section 8.1, rules.md Process isolation).
import { app, BrowserWindow, nativeTheme, session, type Session } from 'electron'
import { join } from 'node:path'
import { APP_ORIGIN } from './protocol'
import { bindZoomKeys } from './zoom'

/** In-memory partition: no `persist:` prefix, so Chromium writes no cache or storage to disk. */
export const APP_PARTITION = 'stash'

export const appSession = (): Session => session.fromPartition(APP_PARTITION)

export function devRendererUrl(): string | undefined {
  return app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
}

/** DESIGN.md ground and surface, light and dark; the window paints these before the renderer loads. */
const GROUND = { light: '#F7F9FB', dark: '#0E1013' } as const
const SURFACE = { light: '#FFFFFF', dark: '#171A1F' } as const
const INK = { light: '#0F172A', dark: '#E2E8F0' } as const

const scheme = () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light')

/** Window chrome per platform (DESIGN.md, Window chrome). */
function chrome(): Electron.BrowserWindowConstructorOptions {
  if (process.platform === 'darwin') {
    return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 20, y: 21 } }
  }
  if (process.platform === 'win32') {
    const s = scheme()
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: { height: 56, color: SURFACE[s], symbolColor: INK[s] },
    }
  }
  return {}
}

/** Keeps the window background and the Windows overlay in step with the resolved theme. */
export function applyThemeToWindow(win: BrowserWindow): void {
  const s = scheme()
  win.setBackgroundColor(GROUND[s])
  if (process.platform === 'win32') {
    win.setTitleBarOverlay({ color: SURFACE[s], symbolColor: INK[s] })
  }
}

export function createMainWindow(): BrowserWindow {
  const dev = devRendererUrl()
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: GROUND[scheme()],
    ...chrome(),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      partition: APP_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: Boolean(dev),
    },
  })
  win.setContentProtection(true)
  // No native menu bar on Windows and Linux (owner decision 2026-12-01): every command is in the app,
  // and Chromium handles text-editing keys without it. macOS keeps its app menu for Cmd+C/V/Q.
  // The menu also carried the zoom shortcuts, so main binds them itself (WCAG 1.4.4).
  if (process.platform !== 'darwin') {
    win.removeMenu()
    bindZoomKeys(win.webContents)
  }
  win.once('ready-to-show', () => win.show())
  void win.loadURL(dev ?? `${APP_ORIGIN}/index.html`)
  return win
}

/** Denies permissions, webviews, new windows, and navigation for every web contents. */
export function hardenSessions(sessions: Session[]): void {
  for (const ses of sessions) {
    ses.setPermissionRequestHandler((_wc, _perm, callback) => callback(false))
    ses.setPermissionCheckHandler(() => false)
  }
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (e) => e.preventDefault())
    contents.on('will-navigate', (e) => e.preventDefault())
    contents.on('will-redirect', (e) => e.preventDefault())
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  })
}
