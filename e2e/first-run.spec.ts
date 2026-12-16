import { expect, test } from '@playwright/test'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { confirmGroups, createVault, PASSWORD } from './journeys'

// PRD P1-1 (AC-1, AC-2, AC-28): first run lands in an empty vault; no file until confirmed.
test('first run: password, tuning, code, confirm, empty vault', async () => {
  const { app, userData } = await launch()
  const page = await app.firstWindow()
  await page.getByRole('heading', { name: 'Create your vault' }).waitFor()
  await expectAccessible(page, 'first run: password')

  // Failure state: mismatched passwords never start a vault.
  await page.getByLabel('Master password', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Confirm master password').fill('something else')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText("Those passwords don't match.")).toBeVisible()

  await page.getByLabel('Confirm master password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('heading', { name: 'Save your recovery code' }).waitFor({ timeout: 60_000 })
  await expectAccessible(page, 'first run: recovery code')
  expect(existsSync(join(userData, 'vault.db'))).toBe(false)
  const groups = (await page.locator('.rcode li').allTextContents()).map((t) => t.slice(2))
  expect(groups).toHaveLength(14)

  // Failure state: wrong groups keep the code pending and write nothing.
  await page.getByRole('button', { name: 'I saved it' }).click()
  // The step says what to type: the 4 characters of each group, numbered as the code list shows.
  await expect(
    page.getByText(/Type the 4 characters you saved as groups \d\d and \d\d\./),
  ).toBeVisible()
  await expect(page.locator('.flabel').first()).toHaveText(/^Group \d\d$/)
  await expect(page.getByPlaceholder('4 characters')).toHaveCount(2)
  await confirmGroups(page, groups, true)
  await expect(page.getByText("Those groups don't match. Check the code you saved.")).toBeVisible()
  await expectAccessible(page, 'first run: confirm with an error')
  expect(existsSync(join(userData, 'vault.db'))).toBe(false)

  await confirmGroups(page, groups)
  await page.getByRole('heading', { name: 'Overview' }).waitFor()
  await expect(page.getByText('Your vault is empty.')).toBeVisible()
  for (const a of ['New login', 'Paste .env']) {
    await expect(page.getByRole('button', { name: a })).toBeVisible()
  }
  await expect(page.getByRole('button', { name: 'New note' })).toHaveCount(0)
  await expectAccessible(page, 'empty vault')
  expect(existsSync(join(userData, 'vault.db'))).toBe(true)
  await app.close()
})

test('leaving setup before confirming writes no vault file (AC-2)', async () => {
  const { app, userData } = await launch()
  const page = await app.firstWindow()
  await page.getByLabel('Master password', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Confirm master password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('heading', { name: 'Save your recovery code' }).waitFor({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Start over' }).click()
  await page.getByRole('heading', { name: 'Create your vault' }).waitFor()
  expect(existsSync(join(userData, 'vault.db'))).toBe(false)
  await app.close()
  expect(readdirSync(userData)).not.toContain('vault.db')
})

test('the created vault unlocks after a restart', async () => {
  const { app, userData, relaunch } = await launch()
  await createVault(await app.firstWindow())
  await app.close()
  const again = await relaunch()
  const page = await again.firstWindow()
  await page.getByRole('heading', { name: 'Unlock Stash' }).waitFor()
  expect(existsSync(join(userData, 'vault.db'))).toBe(true)
  await again.close()
})
