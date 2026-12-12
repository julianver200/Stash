import { expect, test, type ElectronApplication } from '@playwright/test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { addKeys, createVault, lockVault, newLogin, newProject, shot } from './journeys'

const clipboardText = (app: ElectronApplication) =>
  app.evaluate(({ clipboard }) => clipboard.readText())

// PRD P1-2 in-app (AC-4 to AC-9, AC-29, AC-35, AC-46, AC-47): Ctrl+K, type, Enter, clipboard, clear.
test('search a KEY, copy it with Enter, and the clipboard clears after 30 s', async () => {
  test.setTimeout(120_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await newProject(page, 'acme-api')
  await shot(page, 's3-project')
  await addKeys(page, 'prod', [
    ['STRIPE_SECRET_KEY', 'sk_live_FAKE_prod_value'],
    ['DATABASE_URL', 'postgres://app@db/acme'],
  ])
  await shot(page, 's3-env-detail')
  await expectAccessible(page, 'environment detail')
  // Hidden values never show their content or length (AC-9, AC-29).
  await expect(page.getByText('sk_live_FAKE_prod_value')).toHaveCount(0)
  await expect(page.getByText('Hidden value. Press Space to reveal.').first()).toBeAttached()

  await newLogin(page, 'GitHub', 'jq@example.dev', 'hunter2-github')

  // Search from anywhere: Ctrl+K, then the KEY ranks first (AC-4, AC-5).
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('combobox', { name: 'Search vault' })).toBeFocused()
  await page.keyboard.type('stripe prod')
  const first = page.getByRole('option').first()
  await expect(first).toContainText('STRIPE_SECRET_KEY')
  await expect(page.getByText(/1 match across the vault/)).toBeVisible()
  await shot(page, 's3-search')
  await expectAccessible(page, 'search results')

  await page.keyboard.press('Enter')
  await expect.poll(() => clipboardText(app)).toBe('sk_live_FAKE_prod_value')
  await expect(page.getByText(/Clipboard clears in/)).toBeVisible()

  // The concealment marker is on the clipboard (AC-46), checked from outside the app.
  if (process.platform === 'linux' && process.env['DISPLAY']) {
    const { stdout } = await promisify(execFile)('xclip', [
      '-o',
      '-selection',
      'clipboard',
      '-t',
      'TARGETS',
    ])
    expect(stdout).toContain('x-kde-passwordManagerHint')
  }
  // macOS and Windows run in CI (Milestone 8): the pasteboard types and clipboard formats.
  if (process.platform === 'darwin') {
    const { stdout } = await promisify(execFile)('osascript', [
      '-l',
      'JavaScript',
      '-e',
      "ObjC.import('AppKit'); $.NSPasteboard.generalPasteboard.types.js.map((t) => t.js).join('\\n')",
    ])
    expect(stdout).toContain('org.nspasteboard.ConcealedType')
  }
  if (process.platform === 'win32') {
    const { stdout } = await promisify(execFile)('powershell', [
      '-STA',
      '-NoProfile',
      '-Command',
      'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::GetDataObject().GetFormats() -join "`n"',
    ])
    // All three: Electron once dropped one of them without an error (CI, 2026-12-13).
    for (const format of [
      'ExcludeClipboardContentFromMonitorProcessing',
      'CanIncludeInClipboardHistory',
      'CanUploadToCloudClipboard',
    ]) {
      expect(stdout).toContain(format)
    }
  }

  // The value is cleared after 30 s (AC-7).
  await expect.poll(() => clipboardText(app), { timeout: 35_000, intervals: [1000] }).toBe('')

  // Enter on a Login copies its password (AC-6); Recent lists it (AC-47).
  await page.keyboard.press('Control+k')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('github')
  await page.keyboard.press('Enter')
  await expect.poll(() => clipboardText(app)).toBe('hunter2-github')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Recent' }).click()
  await expect(page.getByRole('option').first()).toContainText('GitHub')
  await shot(page, 's3-recent')

  // A user copy is never cleared by Stash.
  await app.evaluate(({ clipboard }) => clipboard.writeText('my own text'))
  await lockVault(page)
  await page.getByRole('heading', { name: 'Unlock Stash' }).waitFor()
  expect(await clipboardText(app)).toBe('my own text')
  await app.close()
})

test('reveal shows a value with a countdown and hides it again (AC-8)', async () => {
  test.setTimeout(60_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await createVault(page)
  await newLogin(page, 'Mailgun', 'api', 'mg-secret-value')
  await page.getByRole('button', { name: 'Reveal password' }).click()
  await expect(page.getByText('mg-secret-value').first()).toBeVisible()
  await expect(page.getByText(/hides in/)).toBeVisible()
  await shot(page, 's3-login-revealed')
  await expect(page.getByText('mg-secret-value')).toHaveCount(0, { timeout: 15_000 })
  await app.close()
})

test('no matches offers to create the entry (copy deck)', async () => {
  const { app } = await launch()
  const page = await app.firstWindow()
  await createVault(page)
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('combobox', { name: 'Search vault' })).toBeFocused()
  await page.keyboard.type('nothing here at all')
  await expect(page.getByText('No entries match “nothing here at all”.')).toBeVisible()
  await expect(page.getByText(/Every word has to match/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create “nothing here at all”' })).toBeVisible()
  await expectAccessible(page, 'no matches')
  await app.close()
})
