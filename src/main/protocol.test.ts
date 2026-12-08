import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { CSP } from './csp'
import { appResponse, resolveAppPath } from './protocol'

let root = ''
let outside = ''

beforeAll(() => {
  const base = mkdtempSync(join(tmpdir(), 'stash-proto-'))
  root = join(base, 'renderer')
  mkdirSync(join(root, 'assets'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<!doctype html>')
  writeFileSync(join(root, 'assets', 'app.js'), 'console.log(1)')
  outside = join(base, 'secret.txt')
  writeFileSync(outside, 'outside')
  symlinkSync(outside, join(root, 'link.txt'))
})

describe('resolveAppPath', () => {
  it('serves index.html for / and files inside root', async () => {
    expect(await resolveAppPath(root, 'app://stash/')).toMatch(/index\.html$/)
    expect(await resolveAppPath(root, 'app://stash/assets/app.js')).toMatch(/app\.js$/)
  })
  it.each([
    ['another host', 'app://evil/index.html'],
    ['another scheme', 'file:///etc/passwd'],
    ['dot-dot traversal', 'app://stash/../secret.txt'],
    ['encoded traversal', 'app://stash/%2e%2e/secret.txt'],
    ['encoded slash traversal', 'app://stash/assets%2f..%2f..%2fsecret.txt'],
    ['backslash traversal', 'app://stash/..%5csecret.txt'],
    ['absolute path', 'app://stash//etc/passwd'],
    ['null byte', 'app://stash/index.html%00.js'],
    ['symlink outside root', 'app://stash/link.txt'],
    ['missing file', 'app://stash/nope.js'],
    ['malformed encoding', 'app://stash/%E0%A4%A'],
  ])('rejects %s', async (_n, url) => {
    expect(await resolveAppPath(root, url)).toBeNull()
  })
})

describe('appResponse', () => {
  it('returns 200 with the exact CSP header and a content type', async () => {
    const r = await appResponse(root, 'app://stash/index.html')
    expect(r.status).toBe(200)
    expect(r.headers.get('content-security-policy')).toBe(CSP)
    expect(r.headers.get('content-type')).toMatch(/text\/html/)
  })
  it('returns 404 for anything rejected', async () => {
    expect((await appResponse(root, 'app://stash/../secret.txt')).status).toBe(404)
  })
  it('stamps the resolved theme class on the page and nowhere else', async () => {
    writeFileSync(join(root, 'index.html'), '<!doctype html><html lang="en"><head></head></html>')
    const page = await appResponse(root, 'app://stash/index.html', { htmlClass: () => 'dark' })
    expect(await page.text()).toContain('<html lang="en" class="dark">')
    const js = await appResponse(root, 'app://stash/assets/app.js', { htmlClass: () => 'dark' })
    expect(await js.text()).toBe('console.log(1)')
    const light = await appResponse(root, 'app://stash/index.html', { htmlClass: () => '' })
    expect(await light.text()).toContain('<html lang="en">')
  })
})
