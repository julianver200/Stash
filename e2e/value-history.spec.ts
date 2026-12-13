import { expect, test, type ElectronApplication } from '@playwright/test'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { addKeys, createVault, editEnv, newProject, shot } from './journeys'

const clip = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText())

// PRD AC-74 to AC-78, AC-82: Per-entry value history, single past item reveal, past TOTP secret,
// restore password & KEY values, KEY rename preserving secret, Removed KEYs restore, and Clear history.
test('login and environment value history: reveal/copy, TOTP recover, KEY rename, Removed KEYs, clear history', async () => {
  test.setTimeout(150_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)

  // Login password + 2FA history.
  await page.getByRole('button', { name: 'Logins' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New login' }).click()
  await page.getByLabel('Title').fill('GitHub')
  await page.getByLabel('Username').fill('alice')
  await page.getByLabel('Password', { exact: true }).fill('pw-version-1')
  await page.getByLabel('2FA secret').fill('JBSWY3DPEHPK3PXP')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'GitHub', level: 1 }).waitFor()

  // Update both password and 2FA secret so History holds 1 old password + 1 old 2FA secret.
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByLabel('Password', { exact: true }).fill('pw-version-2')
  await page.getByLabel('2FA secret').fill('KRSXG5CTMVRXEZLU')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('tab', { name: 'History' }).click()

  await expect(page.getByText('Previous passwords')).toBeVisible()
  await expect(page.getByText('Previous 2FA secrets')).toBeVisible()

  // Revealing one past item hides the previous one (AC-76).
  const revealButtons = page.getByRole('button', { name: 'Reveal' })
  await expect(revealButtons).toHaveCount(2)
  await revealButtons.nth(0).click()
  await expect(page.getByText('pw-version-1', { exact: true })).toBeVisible()
  await expect(page.getByText(/hides in \d+ s/)).toHaveCount(1)

  await page.getByRole('button', { name: 'Reveal' }).first().click()
  await expect(page.getByText('pw-version-1', { exact: true })).toHaveCount(0)
  await expect(page.getByText('JBSWY3DPEHPK3PXP', { exact: true })).toBeVisible()
  await expect(page.getByText(/hides in \d+ s/)).toHaveCount(1)
  await shot(page, 'v12-login-history-revealed')
  await expectAccessible(page, 'login value history')

  // Copy past TOTP base32 secret cleanly (AC-76).
  await page.getByRole('button', { name: 'Copy', exact: true }).nth(1).click()
  expect(await clip(app)).toBe('JBSWY3DPEHPK3PXP')

  // Restore past password -> active password reverts to pw-version-1 (AC-77).
  await page.getByRole('button', { name: 'Restore', exact: true }).nth(0).click()
  await page.getByRole('tab', { name: 'Details' }).click()
  await page.getByRole('button', { name: 'Copy password', exact: true }).first().click()
  await expect.poll(() => clip(app)).toBe('pw-version-1')

  // Delete single row + Clear history dialogs both state backups retain old values (AC-78).
  await page.getByRole('tab', { name: 'History' }).click()
  const singleDelBtns = page.getByRole('button', { name: /^Delete archived / })
  const countBeforeSingleDel = await singleDelBtns.count()
  await singleDelBtns.first().click()
  await expect(page.getByRole('alertdialog')).toContainText(
    'Backups keep old values until they age out.',
  )
  await expectAccessible(page, 'delete history item confirm')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(singleDelBtns).toHaveCount(countBeforeSingleDel)
  await singleDelBtns.first().click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(singleDelBtns).toHaveCount(countBeforeSingleDel - 1)
  await page.getByRole('button', { name: 'Clear history' }).click()
  await expect(page.getByText('Backups keep old values until they age out.')).toBeVisible()
  await expectAccessible(page, 'clear history confirm')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear history' }).click()
  await expect(page.getByText('No previous values saved yet.')).toBeVisible()

  // Environment: KEY rename without retyping value (AC-75), KEY rollback (AC-77), Removed KEYs (AC-82).
  await page
    .getByRole('navigation', { name: 'Vault' })
    .getByRole('button', { name: 'All entries' })
    .click()
  await newProject(page, 'api-core')
  await addKeys(page, 'dev', [
    ['OLD_KEY', 'kept-without-retype'],
    ['DROP_KEY', 'dropped-secret-val'],
  ])
  // Update OLD_KEY once to build value history.
  await editEnv(page)
  await page.getByLabel('Value of OLD_KEY').fill('updated-secret')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'Save' }).waitFor({ state: 'detached' })

  // Rename OLD_KEY -> NEW_KEY without touching its value + remove DROP_KEY (AC-75, AC-82).
  await editEnv(page)
  await page.getByPlaceholder('KEY_NAME').first().fill('NEW_KEY')
  await page.getByRole('button', { name: 'Remove DROP_KEY' }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'Save' }).waitFor({ state: 'detached' })

  await expect(page.getByTitle('NEW_KEY', { exact: true })).toBeVisible()
  await expect(page.getByText('DROP_KEY')).toHaveCount(0)
  await page.getByRole('button', { name: 'Copy NEW_KEY', exact: true }).first().click()
  expect(await clip(app)).toBe('updated-secret')

  // Open History tab -> see active NEW_KEY history and Removed KEYs DROP_KEY -> restore both!
  await page.getByRole('tab', { name: 'History' }).click()
  await expect(page.getByRole('heading', { name: 'Removed KEYs' })).toBeVisible()
  await expect(page.getByText('kept-without-retype')).toHaveCount(0)
  await shot(page, 'v12-env-history-removed-keys')

  // Restore NEW_KEY previous value (`kept-without-retype`).
  await page.getByRole('button', { name: 'Restore', exact: true }).first().click()
  await page.getByRole('tab', { name: /^Keys/ }).click()
  await page.getByRole('button', { name: 'Copy NEW_KEY', exact: true }).first().click()
  await expect.poll(() => clip(app)).toBe('kept-without-retype')

  // Restore DROP_KEY from Removed KEYs (AC-82).
  await page.getByRole('tab', { name: 'History' }).click()
  const removedSec = page.getByRole('region', { name: 'Removed KEYs' })
  await removedSec.getByRole('button', { name: 'Restore', exact: true }).first().click()
  await expect(page.getByRole('heading', { name: 'Removed KEYs' })).toHaveCount(0)
  await page.getByRole('tab', { name: /^Keys/ }).click()
  await page.getByRole('button', { name: 'Copy DROP_KEY', exact: true }).first().click()
  await expect.poll(() => clip(app)).toBe('dropped-secret-val')
  await expectAccessible(page, 'environment keys after history restore')
  await app.close()
})
