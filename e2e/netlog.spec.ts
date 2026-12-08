import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error plain ESM script without types
import { checkNetlog } from '../scripts/check-netlog.mjs'
import { MAIN } from './helpers'

// PRD AC-26 (empty-window slice; the full journey joins in Milestone 8). Runs only via
// `pnpm test:e2e:netlog`.
test('a launch with the loopback control logs no host but app://stash and 127.0.0.1', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stash-netlog-'))
  const log = join(dir, 'net.json')
  const app = await electron.launch({
    args: [MAIN, `--user-data-dir=${join(dir, 'userData')}`, `--log-net-log=${log}`],
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('load')
  await page.waitForTimeout(3000) // give spellcheck, WPAD, or any other background fetch time to start
  // The guard cancels requests before they reach Chromium's network stack, so the control runs
  // through a test-only session with no blocker. It only has to appear in the log.
  await app.evaluate(async ({ session }) => {
    try {
      await session.fromPartition('netlog-control').fetch('http://127.0.0.1:9/control')
    } catch {
      // Port 9 (discard) refuses the connection; the attempt is what gets logged.
    }
  })
  await app.close()

  const result = checkNetlog(log) as { controlSeen: boolean; hosts: string[]; outside: string[] }
  console.log('netlog hosts:', result.hosts.join(', '))
  expect(result.controlSeen, 'the loopback control proves the capture is live').toBe(true)
  expect(result.outside).toEqual([])
})
