// Tray icon (PRD AC-17): Open, Lock, Quit. Closing the window keeps Stash running here.
import { app, Menu, nativeImage, nativeTheme, Tray } from 'electron'
import { join } from 'node:path'

export function trayIconPath(resources: string): string {
  if (process.platform === 'darwin') return join(resources, 'trayTemplate.png')
  // A light glyph on dark panels, a dark glyph on light ones.
  const tone = nativeTheme.shouldUseDarkColors ? 'light' : 'dark'
  const size = process.platform === 'win32' ? 16 : 24
  return join(resources, `tray-${tone}-${size}.png`)
}

export function createTray(
  resources: string,
  actions: { open: () => void; lock: () => void; quit: () => void },
): Tray {
  const image = nativeImage.createFromPath(trayIconPath(resources))
  if (process.platform === 'darwin') image.setTemplateImage(true)
  const tray = new Tray(image)
  tray.setToolTip(app.getName())
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open', click: actions.open },
      { label: 'Lock', click: actions.lock },
      { type: 'separator' },
      { label: 'Quit', click: actions.quit },
    ]),
  )
  tray.on('click', actions.open)
  return tray
}
