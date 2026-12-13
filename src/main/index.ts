import {
  app,
  BrowserWindow,
  dialog,
  clipboard,
  ClipboardItem,
  nativeTheme,
  powerMonitor,
  protocol,
  session,
  type Tray,
} from 'electron'
import { join } from 'node:path'
import { CHANNELS, type ChannelName } from '../shared/ipc/channels'
import { ClipboardGuard } from './clipboard/guard'
import { registerHandlers } from './handlers'
import { Hotkey } from './os/hotkey'
import { setLaunchAtLogin } from './os/login-item'
import { platformNotices } from './os/notices'
import { createTray } from './os/tray'
import { AutoLock } from './session/idle'
import { createGateway } from './ipc/gateway'
import { registerChannels, sendEvent, trustedOrigin } from './ipc/register'
import { disableSpellcheck, installNetworkGuard } from './network-guard'
import { APP_SCHEME, registerAppProtocol } from './protocol'
import { VaultService } from './session/vault-service'
import { loadSettings } from './settings/settings-store'
import {
  applyThemeToWindow,
  appSession,
  createMainWindow,
  devRendererUrl,
  hardenSessions,
} from './window'

// Before `ready`: sandbox every renderer, stop WPAD proxy discovery, and register app://.
app.enableSandbox()
app.commandLine.appendSwitch('no-proxy-server')
// Chromium starts the spellcheck dictionary download as soon as a session exists, and
// webRequest never sees it. Redirect and disable it as each session is born.
app.on('session-created', disableSpellcheck)
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: false,
      corsEnabled: false,
      stream: false,
    },
  },
])

// One process owns the vault. A second launch focuses the running window (PRD AC-48).
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let mainWindow: BrowserWindow | null = null
  let tray: Tray | null = null
  let quitting = false
  // Packaged: resources live beside app.asar; dev and tests: the repo's resources folder.
  const resources = app.isPackaged
    ? process.resourcesPath
    : join(import.meta.dirname, '../../resources')
  const showWindow = () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  }
  const userData = app.getPath('userData')
  const settingsPath = join(userData, 'settings.json')
  // Preferences are read before any window exists, so the first frame has the right theme.
  let settings = loadSettings(settingsPath)
  nativeTheme.themeSource = settings.theme

  const clip = new ClipboardGuard(
    {
      write: (value, marker) =>
        clipboard.write([new ClipboardItem({ 'text/plain': value, ...marker })]),
      readText: () => clipboard.readText(),
      clear: () => clipboard.clear(),
    },
    { onCleared: () => sendEvent(mainWindow, 'event:clipboard-cleared', {}) },
  )

  const vault = new VaultService({
    path: join(userData, 'vault.db'),
    onLocked: (reason, wasUnlocked) => {
      void clip.clearNow().catch(() => {})
      // The renderer must not rely on the event; it reads vault:status after the reload.
      sendEvent(mainWindow, 'event:locked', { reason })
      if (reason !== 'quit' && wasUnlocked && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.reload()
      }
    },
    onHealthUpdated: () => sendEvent(mainWindow, 'event:vault-health-updated', {}),
  })

  app.on('second-instance', showWindow)
  // macOS: clicking the dock icon after close-to-tray reopens the window.
  app.on('activate', showWindow)

  // AC-15: the hotkey brings Stash to the front; locked, the unlock field has focus (the lock
  // screen autofocuses it); unlocked, the renderer focuses "Search vault".
  const hotkey = new Hotkey(() => {
    showWindow()
    if (vault.state() === 'UNLOCKED') sendEvent(mainWindow, 'event:focus-search', {})
  })

  const autoLock = new AutoLock({
    now: Date.now,
    systemIdleSeconds: () => powerMonitor.getSystemIdleTime(),
    autoLockMinutes: () => settings.autoLockMinutes,
    unlocked: () => vault.state() === 'UNLOCKED',
    dirty: () => vault.isEditorDirty(),
    onWarn: (secondsLeft, dirty) =>
      sendEvent(mainWindow, 'event:autolock-warning', { secondsLeft, dirty }),
    onLock: (reason) => vault.lock(reason),
  })

  app.whenReady().then(() => {
    const sessions = [session.defaultSession, appSession()]
    const dev = devRendererUrl()
    const devOrigin = dev ? new URL(dev).origin : undefined
    installNetworkGuard(sessions, devOrigin)
    hardenSessions(sessions)
    registerAppProtocol(appSession(), join(import.meta.dirname, '../renderer'), {
      htmlClass: () => (nativeTheme.shouldUseDarkColors ? 'dark' : ''),
    })

    const gateway = createGateway({
      state: () => vault.state(),
      isTrustedOrigin: trustedOrigin(devOrigin),
      log: (event, fields) => {
        if (!app.isPackaged || event !== 'ipc') console.info(event, JSON.stringify(fields))
      },
    })
    registerHandlers(gateway, {
      vault,
      settings: () => settings,
      setSettings: (s) => {
        settings = s
      },
      settingsPath,
      clipboard: clip,
      keepUnlocked: () => autoLock.keepUnlocked(),
      quit: () => {
        quitting = true
        app.quit()
      },
      rebindHotkey: (a) => hotkey.rebind(a),
      notices: () => platformNotices(process.env, process.platform, hotkey.failed),
      setLaunchAtLogin,
      saveDialog: async () => {
        const opts = {
          title: 'Export vault',
          defaultPath: `stash-export-${new Date().toISOString().slice(0, 10)}.stash`,
          filters: [{ name: 'Stash export', extensions: ['stash'] }],
        }
        const r = mainWindow
          ? await dialog.showSaveDialog(mainWindow, opts)
          : await dialog.showSaveDialog(opts)
        return r.canceled || !r.filePath ? null : r.filePath
      },
      openDialog: async () => {
        const opts = {
          title: 'Import a Stash export',
          properties: ['openFile' as const],
          filters: [{ name: 'Stash export', extensions: ['stash'] }],
        }
        const r = mainWindow
          ? await dialog.showOpenDialog(mainWindow, opts)
          : await dialog.showOpenDialog(opts)
        return r.canceled ? null : (r.filePaths[0] ?? null)
      },
      themeChanged: () => {
        if (!mainWindow) return
        applyThemeToWindow(mainWindow)
        sendEvent(mainWindow, 'event:theme-changed', {
          theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
        })
      },
    })
    const missing = (Object.keys(CHANNELS) as ChannelName[]).filter(
      (c) => !gateway.registered().includes(c),
    )
    if (missing.length) throw new Error(`channels without a handler: ${missing.join(', ')}`)
    registerChannels(gateway)

    // Lock triggers first, so nothing later (the tray, the hotkey) can stop them starting.
    setInterval(() => autoLock.tick(), 1000).unref()
    // AC-13: suspend and (macOS, Windows) screen lock lock at once.
    powerMonitor.on('suspend', () => vault.lock('suspend'))
    powerMonitor.on('lock-screen', () => vault.lock('lock-screen'))
    // OS shutdown or logout may skip before-quit (Windows): lock and clear the clipboard now.
    const endSession = () => {
      quitting = true
      clip.clearSync()
      vault.lock('quit')
    }
    powerMonitor.on('shutdown', endSession)

    mainWindow = createMainWindow()
    mainWindow.on('closed', () => {
      mainWindow = null
    })
    // Every load (including the reload after a lock, and dev mode) gets the current theme.
    mainWindow.webContents.on('did-finish-load', () =>
      sendEvent(mainWindow, 'event:theme-changed', {
        theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
      }),
    )
    // AC-17: closing the window keeps Stash running in the tray; Quit runs the full lock.
    mainWindow.on('close', (e) => {
      if (!quitting && tray) {
        e.preventDefault()
        mainWindow?.hide()
        // GNOME without an AppIndicator host shows no tray icon: a hidden window would be
        // unreachable, so it also locks.
        if (platformNotices(process.env, process.platform, false).includes('gnome-tray')) {
          vault.lock('tray')
        }
      }
    })
    mainWindow.on('session-end', endSession)
    mainWindow.webContents.on('before-input-event', () => autoLock.noteInput())
    try {
      tray = createTray(resources, {
        open: showWindow,
        lock: () => vault.lock('tray'),
        quit: () => {
          quitting = true
          app.quit()
        },
      })
    } catch {
      tray = null // Closing the window then quits, which runs the full lock.
    }
    hotkey.start(settings.hotkey)
    nativeTheme.on('updated', () => {
      if (!mainWindow) return
      applyThemeToWindow(mainWindow)
      sendEvent(mainWindow, 'event:theme-changed', {
        theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
      })
    })
  })

  // Quit runs the full lock sequence before exiting.
  app.on('before-quit', () => {
    quitting = true
    hotkey.stop()
    vault.lock('quit')
  })
  // With a tray the window only hides; without one (it failed to start), closing quits.
  app.on('window-all-closed', () => {
    if (!tray) app.quit()
  })
}
