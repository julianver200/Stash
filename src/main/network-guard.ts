// Network guard (ARCHITECTURE.md section 8.2). The no-proxy-server switch is appended in index.ts
// before `ready`; this installs the spellcheck shutdown and the request blocker on each session.
import type { Session } from 'electron'
import { APP_ORIGIN } from './protocol'

/** True only for the app origin, inert data: URLs, and (development only) the Vite dev origin. */
export function isAllowedRequest(url: string, devOrigin?: string): boolean {
  if (url.startsWith(`${APP_ORIGIN}/`) || url === APP_ORIGIN) return true
  if (url.startsWith('data:')) return true
  if (devOrigin && (url === devOrigin || url.startsWith(`${devOrigin}/`))) return true
  return false
}

/**
 * Where Chromium looks for spellcheck dictionaries. setSpellCheckerEnabled(false) does not stop
 * the first-launch .bdic download (measured 2026-12-01, Electron 45.5, Linux X11: 138 gvt1.com
 * log entries with it, 0 with this URL). Pointing it inside the app origin makes the download fail
 * locally with no DNS lookup and no connection.
 */
export const NO_DICTIONARIES_URL = `${APP_ORIGIN}/no-dictionaries/`

/** Call from app.on('session-created'), which runs before the session starts the download. */
export function disableSpellcheck(ses: Session): void {
  ses.setSpellCheckerDictionaryDownloadURL(NO_DICTIONARIES_URL)
  ses.setSpellCheckerEnabled(false)
}

export function installNetworkGuard(sessions: Session[], devOrigin?: string): void {
  for (const ses of sessions) {
    disableSpellcheck(ses)
    ses.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !isAllowedRequest(details.url, devOrigin) })
    })
  }
}
