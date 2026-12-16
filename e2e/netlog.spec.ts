import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error plain ESM script without types
import { checkNetlog } from '../scripts/check-netlog.mjs'
import { launch, MAIN } from './helpers'
import {
  addKeys,
  createVault,
  lockVault,
  newLogin,
  newProject,
  openProject,
  pasteEnv,
  pickOption,
  unlock,
} from './journeys'

// PRD AC-26, empty-window slice. Runs only via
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

// PRD AC-26, full journey (Milestone 8): the P1 and P2 journeys run inside one captured session,
// with the loopback control at the end, and no host but app://stash and 127.0.0.1 appears.
test('the P1 and P2 journeys log no host but app://stash and 127.0.0.1', async () => {
  test.setTimeout(240_000)
  const dir = mkdtempSync(join(tmpdir(), 'stash-netlog-'))
  const log = join(dir, 'net.json')
  const { app } = await launch([`--log-net-log=${log}`], join(dir, 'userData'))
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })

  await createVault(page) // P1-1
  await newProject(page, 'acme-api')
  await pasteEnv(page, 'dev', 'DATABASE_URL=postgres://app@db/acme\nSTRIPE_SECRET_KEY=sk_FAKE\n') // P1-3
  await page.getByRole('button', { name: 'Copy as .env' }).click() // P1-4
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toContain('STRIPE_SECRET_KEY=sk_FAKE')
  await openProject(page, 'acme-api')
  await addKeys(page, 'staging', [['STRIPE_SECRET_KEY', 'sk_FAKE_staging']]) // P1-6
  await newLogin(page, 'GitHub', 'jq@example.dev', 'hunter2-github') // P2-7
  await page.keyboard.press('Control+k') // P1-2, in app
  await page.keyboard.type('github')
  await expect(page.getByRole('option').first()).toContainText('GitHub')
  await page.keyboard.press('Enter')
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toBe('hunter2-github')
  await openProject(page, 'acme-api') // P2-8
  await page.getByRole('banner').getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Note' }).click()
  await page.getByLabel('Title').fill('Runbook')
  await page.getByLabel('Note body').fill('# Deploy\n\n- [ ] tag\n\n```sh\nmake deploy\n```\n')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'Runbook', level: 1 }).waitFor()
  await openProject(page, 'acme-api') // P2-9
  await page.getByRole('option', { name: /Environment: staging\b/ }).click()
  await page.getByRole('button', { name: /^More actions for / }).click()
  await page.getByRole('menuitem', { name: 'Compare…' }).click()
  await pickOption(page, 'Compare with', 'dev')
  await expect(page.getByRole('tabpanel', { name: 'Compare' })).toContainText('DATABASE_URL')
  await lockVault(page) // P1-5
  await unlock(page)
  await expect(page.getByRole('combobox', { name: 'Search vault' })).toBeFocused()

  await app.evaluate(async ({ session }) => {
    try {
      await session.fromPartition('netlog-control').fetch('http://127.0.0.1:9/control')
    } catch {
      // Refused; the attempt is what gets logged.
    }
  })
  await app.close()

  const result = checkNetlog(log) as { controlSeen: boolean; hosts: string[]; outside: string[] }
  console.log('netlog hosts (journey):', result.hosts.join(', '))
  expect(result.controlSeen, 'the loopback control proves the capture is live').toBe(true)
  expect(result.outside).toEqual([])
})
