import { expect, test } from '@playwright/test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { PASSWORD, createVault, lockVault, unlock } from './journeys'

// PRD P1-5 (manual Lock), AC-3, AC-13: lock reloads the renderer to the unlock screen.
test('Lock returns to the unlock screen; wrong password, backoff, then unlock', async () => {
  const { app } = await launch()
  const page = await app.firstWindow()
  await createVault(page)
  await page.evaluate(() => ((window as unknown as { __marker: number }).__marker = 1))

  await lockVault(page)
  await page.getByRole('heading', { name: 'Unlock Stash' }).waitFor()
  // The renderer was reloaded: the old heap, and anything in it, is gone.
  expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(
    undefined,
  )
  await expectAccessible(page, 'unlock')

  // Empty field: Unlock disabled, nothing derived.
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeDisabled()

  await unlock(page, 'wrong password')
  await expect(page.getByText("That password didn't unlock this vault.")).toBeVisible()
  await expectAccessible(page, 'unlock: wrong password')

  // The next attempt waits out the backoff: Unlock stays disabled, then comes back.
  await page.getByPlaceholder('Master password').fill(PASSWORD)
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeEnabled({ timeout: 5000 })
  await page.getByRole('button', { name: 'Unlock' }).click()
  await page.getByRole('heading', { name: 'Overview' }).waitFor()
  await app.close()
})

test('Chromium profile folders hold no vault data (ARCHITECTURE.md section 10, amended)', async () => {
  const { app, userData } = await launch()
  const page = await app.firstWindow()
  const groups = await createVault(page)
  await app.close()
  const marker = Buffer.from(groups.join(''))
  const skip = new Set(['vault.db', 'vault.db-journal', 'settings.json'])
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n)
      const st = statSync(p, { throwIfNoEntry: false })
      if (!st) return []
      return st.isDirectory() ? walk(p) : [p]
    })
  for (const f of walk(userData)) {
    if (skip.has(f.slice(userData.length + 1))) continue
    const bytes = readFileSync(f)
    expect(bytes.includes(marker), f).toBe(false)
    expect(bytes.includes(Buffer.from(PASSWORD)), f).toBe(false)
  }
})
