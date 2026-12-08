// The app://stash origin (docs/technical/ipc.md, Origin). Serves files only from the packaged
// renderer directory; anything else is a 404.
import type { Session } from 'electron'
import { readFile, realpath } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { CSP } from './csp'

export const APP_SCHEME = 'app'
export const APP_HOST = 'stash'
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

/**
 * Maps an app:// URL to a real file inside root, or null. Rejects other hosts, traversal,
 * encoded traversal, absolute paths, and symlinks that resolve outside root.
 */
export async function resolveAppPath(root: string, rawUrl: string): Promise<string | null> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return null
  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return null
  }
  if (pathname.includes('\0') || pathname.includes('\\')) return null
  if (pathname === '/' || pathname === '') pathname = '/index.html'
  const realRoot = await realpath(root)
  const candidate = resolve(realRoot, '.' + pathname)
  if (!candidate.startsWith(realRoot + sep)) return null
  let real: string
  try {
    real = await realpath(candidate)
  } catch {
    return null
  }
  if (!real.startsWith(realRoot + sep)) return null
  return real
}

/** Optional page tweak: main stamps the resolved theme onto <html> (AC-27, first frame right). */
export interface AppPageOptions {
  htmlClass?: () => string
}

export async function appResponse(
  root: string,
  rawUrl: string,
  opts: AppPageOptions = {},
): Promise<Response> {
  const file = await resolveAppPath(root, rawUrl)
  if (!file) return new Response('Not found', { status: 404 })
  let body: Buffer
  try {
    body = await readFile(file)
  } catch {
    return new Response('Not found', { status: 404 })
  }
  if (opts.htmlClass && extname(file) === '.html') {
    const cls = opts.htmlClass()
    if (cls)
      body = Buffer.from(
        body.toString('utf8').replace('<html lang="en">', `<html lang="en" class="${cls}">`),
      )
  }
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

/** Registers the handler on the app partition. Call after `ready`. */
export function registerAppProtocol(ses: Session, root: string, opts: AppPageOptions = {}): void {
  ses.protocol.handle(APP_SCHEME, (req) => appResponse(root, req.url, opts))
}
