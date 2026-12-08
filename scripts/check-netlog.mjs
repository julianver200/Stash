// Checks a Chromium --log-net-log capture (ARCHITECTURE.md section 8.2, PRD AC-26):
// the loopback control must appear (proving the capture is live), and no host other than
// app://stash and 127.0.0.1 may appear in any request URL, DNS lookup, or resolver job.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const ALLOWED_HOSTS = new Set(['stash', '127.0.0.1'])
export const CONTROL_URL = 'http://127.0.0.1:9/control'

const URL_KEYS = new Set(['url', 'location', 'destination', 'logical_destination', 'origin'])
const HOST_KEYS = new Set(['host', 'hostname', 'qname', 'server_host'])

/** Lower-cased host of a URL or a bare host[:port]; null for non-network schemes. */
export function normalizeHost(value) {
  if (typeof value !== 'string' || value === '') return null
  if (/^\[?(data|blob|chrome|devtools|about|direct):/i.test(value)) return null
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      const u = new URL(value)
      return u.hostname.replace(/^\[|\]$/g, '').toLowerCase() || null
    } catch {
      return value.toLowerCase()
    }
  }
  return value
    .replace(/:\d+$/, '')
    .replace(/^\[|\]$/g, '')
    .toLowerCase()
}

function parse(text) {
  try {
    return JSON.parse(text)
  } catch {
    // A capture cut off mid-write ends with a trailing comma inside "events".
    return JSON.parse(text.trimEnd().replace(/,$/, '') + ']}')
  }
}

export function checkNetlogText(text) {
  const log = parse(text)
  const hosts = new Set()
  let controlSeen = false
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit)
    if (!node || typeof node !== 'object') return
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === 'string') {
        if (v.startsWith(CONTROL_URL)) controlSeen = true
        if (URL_KEYS.has(k) || HOST_KEYS.has(k)) {
          const h = normalizeHost(v)
          if (h) hosts.add(h)
        }
      } else visit(v)
    }
  }
  for (const e of log.events ?? []) visit(e.params)
  const outside = [...hosts].filter((h) => !ALLOWED_HOSTS.has(h)).sort()
  return { controlSeen, hosts: [...hosts].sort(), outside }
}

export function checkNetlog(path) {
  return checkNetlogText(readFileSync(path, 'utf8'))
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2]) {
  const r = checkNetlog(process.argv[2])
  console.log(JSON.stringify(r, null, 2))
  if (!r.controlSeen || r.outside.length) process.exit(1)
}
