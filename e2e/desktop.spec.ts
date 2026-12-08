import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { createVault, PASSWORD, pickOption, shot, unlock } from './journeys'

// PRD P3-15 (AC-27, AC-44, AC-16): theme, auto-lock, rebind the hotkey, launch at login.
test('Settings: theme applies at once, auto-lock bounds, rebind the hotkey, launch at login', async () => {
  test.setTimeout(90_000)
  const { app, userData } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor()
  await expectAccessible(page, 'settings')

  // A fresh install has launch at login off and no cipher, KDF, network, or clipboard options.
  await expect(page.getByRole('switch', { name: 'Launch at login' })).not.toBeChecked()
  for (const word of [/cipher/i, /KDF/i, /network/i, /clipboard/i]) {
    await expect(page.getByRole('main')).not.toContainText(word)
  }

  await pickOption(page, 'Theme', 'Light')
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
    .toBe('rgb(247, 249, 251)') // DESIGN.md light ground
  await pickOption(page, 'Theme', 'Dark')
  await expect
    .poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors))
    .toBe(true)
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
    .toBe('rgb(14, 16, 19)') // DESIGN.md dark ground
  await shot(page, 's6-settings-dark')

  await page.getByLabel('Auto-lock').fill('0')
  await page.getByLabel('Auto-lock').press('Enter')
  await expect(page.getByText('Choose a whole number from 1 to 60.')).toBeVisible()
  await page.getByLabel('Auto-lock').fill('15')
  await page.getByLabel('Auto-lock').press('Enter')
  await expect
    .poll(() => JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).autoLockMinutes)
    .toBe(15)

  // The channel itself refuses out-of-range values (ipc.md Proof, settings test).
  const bad = await page.evaluate(async () => {
    const api = (
      window as unknown as {
        stashApi: Record<string, (i: unknown) => Promise<{ ok: boolean; code?: string }>>
      }
    ).stashApi
    return Promise.all(
      [0, 61, null].map((v) => api['settingsSet']!({ autoLockMinutes: v }).then((r) => r.code)),
    )
  })
  expect(bad).toEqual(['INVALID_INPUT', 'INVALID_INPUT', 'INVALID_INPUT'])

  // Rebind: the new shortcut is registered and the old one released (AC-16).
  expect(
    await app.evaluate(({ globalShortcut }) =>
      globalShortcut.isRegistered('CommandOrControl+Shift+Space'),
    ),
  ).toBe(true)
  await page.getByRole('button', { name: /Global shortcut/ }).click()
  await page.keyboard.press('Control+Shift+J')
  await expect(page.getByRole('button', { name: /Ctrl \+ Shift \+ J/ })).toBeVisible()
  expect(
    await app.evaluate(({ globalShortcut }) =>
      globalShortcut.isRegistered('CommandOrControl+Shift+J'),
    ),
  ).toBe(true)
  expect(
    await app.evaluate(({ globalShortcut }) =>
      globalShortcut.isRegistered('CommandOrControl+Shift+Space'),
    ),
  ).toBe(false)

  await page.getByRole('switch', { name: 'Launch at login' }).check()
  await expect
    .poll(() => JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')).launchAtLogin)
    .toBe(true)
  // A test build never writes the user's real autostart entry.
  expect(existsSync(join(process.env['HOME'] ?? '', '.config/autostart/stash.desktop'))).toBe(false)
  await app.close()
})

// AC-17: closing the window keeps Stash running in the tray; AC-15: the hotkey's focus event
// returns to the list and focuses the search.
test('close to the tray, and the hotkey focus event lands in Search vault', async () => {
  test.setTimeout(60_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await createVault(page)
  await page.getByRole('button', { name: 'Settings' }).click()

  await app.evaluate(({ BrowserWindow, webContents }) => {
    webContents.getAllWebContents()[0]?.send('event:focus-search', {})
    void BrowserWindow
  })
  await expect(page.getByRole('combobox', { name: 'Search vault' })).toBeFocused()

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())),
    )
    .toEqual([false])
  // Still unlocked and running in the tray.
  const state = await page.evaluate(async () => {
    const api = (
      window as unknown as {
        stashApi: Record<string, (i: unknown) => Promise<{ data: { state: string } }>>
      }
    ).stashApi
    return (await api['vaultStatus']!({})).data.state
  })
  expect(state).toBe('UNLOCKED')
  await app.close()
})

// AC-13, AC-14: idle auto-lock with the warning first. Needs a real idle desktop for 60 s.
test('auto-lock warns 30 s before, then locks, and says an unsaved edit was discarded', async () => {
  // Idle is the OS idle time (AC-13), so this needs a desktop nobody is using for 60 s: CI's
  // virtual display (CI_IDLE=1), or STASH_IDLE_TEST=1 on an idle machine. idle.test.ts covers the logic.
  test.skip(!process.env['CI_IDLE'] && !process.env['STASH_IDLE_TEST'], 'needs an idle desktop')
  test.setTimeout(150_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await page.evaluate(async () => {
    const api = (
      window as unknown as { stashApi: Record<string, (i: unknown) => Promise<unknown>> }
    ).stashApi
    await api['settingsSet']!({ autoLockMinutes: 1 })
  })
  // Start an unsaved edit.
  await page.getByRole('button', { name: 'Logins' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New login' }).click()
  await page.getByLabel('Title').fill('Half-written')
  const bar = page.getByRole('status').filter({ hasText: 'Unsaved changes will be lost.' })
  await expect(bar).toBeVisible({ timeout: 70_000 })
  await shot(page, 's6-autolock')
  await expect(page.getByRole('heading', { name: 'Unlock Stash' })).toBeVisible({ timeout: 40_000 })
  await expect(
    page.getByText('Stash locked while you were editing. Unsaved changes were discarded.'),
  ).toBeVisible()
  await unlock(page, PASSWORD)
  await page.getByRole('button', { name: 'Logins' }).click()
  await expect(page.getByText('Half-written')).toHaveCount(0)
  await app.close()
})
