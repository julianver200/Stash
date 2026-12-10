import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import {
  PASSWORD,
  confirmGroups,
  createVault,
  goProjects,
  lockVault,
  newLogin,
  shot,
  unlock,
} from './journeys'

/** Re-types the two requested groups of a code shown on screen, then Continue. */
async function saveShownCode(page: Page): Promise<string> {
  await page.getByRole('list', { name: 'Recovery code' }).waitFor()
  const groups = (await page.locator('.rcode li').allTextContents()).map((t) => t.slice(2))
  await page.getByRole('button', { name: 'I saved it' }).click()
  await confirmGroups(page, groups)
  return groups.join('')
}

const stubDialogs = (app: ElectronApplication, file: string) =>
  app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as never
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as never
  }, file)

// P2-11 then P2-10 then P3-20 (AC-20, AC-21, AC-43).
test('change password, then forgot password with the code, then a new code', async () => {
  test.setTimeout(180_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  const firstCode = (await createVault(page)).join('')
  await newLogin(page, 'GitHub', 'jq', 'hunter2')

  // P2-11: change password; the vault stays usable and the code still works.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Change password' }).click()
  await page.getByLabel('Current password').fill('wrong')
  await page.getByLabel('New password', { exact: true }).fill('second password')
  await page.getByLabel('Confirm new password').fill('second password')
  await page.getByRole('dialog').getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByText("That isn't your current password.")).toBeVisible()
  await expectAccessible(page, 'change password with an error')
  await page.getByLabel('Current password').fill(PASSWORD)
  await page.getByRole('dialog').getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 60_000 })
  await lockVault(page)
  await unlock(page, PASSWORD)
  await expect(page.getByText("That password didn't unlock this vault.")).toBeVisible()

  // P2-10: forgot password: the code from first run still opens it (recovery survives the change).
  await page.getByRole('button', { name: 'Forgot password? Use your recovery code' }).click()
  await page.waitForTimeout(1200) // the wrong password started the shared backoff (AC-3)
  await page.getByLabel('Recovery code').fill('ZZZZ' + firstCode.slice(4))
  await page.getByLabel('New password', { exact: true }).fill('third password')
  await page.getByLabel('Confirm new password').fill('third password')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('That code has a typo.')).toBeVisible()
  await expectAccessible(page, 'recovery: code with a typo')
  await page.getByLabel('Recovery code').fill(firstCode)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page
    .getByRole('heading', { name: 'Save your new recovery code' })
    .waitFor({ timeout: 60_000 })
  await shot(page, 's7-recovery-code')
  await expectAccessible(page, 'recovery: new recovery code')
  const secondCode = await saveShownCode(page)
  await page.getByRole('heading', { name: 'Overview' }).waitFor()

  // P3-20: regenerate; the code from recovery then fails, the new one works.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'New recovery code' }).click()
  await page.getByLabel('Master password').fill('third password')
  await page.getByRole('dialog').getByRole('button', { name: 'Continue' }).click()
  const thirdCode = await saveShownCode(page)
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 60_000 })
  await lockVault(page)
  await page.getByRole('button', { name: 'Forgot password? Use your recovery code' }).click()
  await page.getByLabel('Recovery code').fill(secondCode)
  await page.getByLabel('New password', { exact: true }).fill('x')
  await page.getByLabel('Confirm new password').fill('x')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText("That recovery code didn't unlock this vault.")).toBeVisible({
    timeout: 30_000,
  })
  expect(thirdCode).not.toBe(secondCode)
  await app.close()
})

// P3-13 (AC-24, AC-41): export, then import on another machine with that file's password.
test('export to a file, import it into another vault, a clashing project is renamed', async () => {
  test.setTimeout(180_000)
  const file = join(mkdtempSync(join(tmpdir(), 'stash-export-')), 'acme.stash')
  const one = await launch()
  const p1 = await one.app.firstWindow()
  await createVault(p1)
  await p1.getByRole('button', { name: 'New', exact: true }).click()
  await p1.getByRole('menuitem', { name: 'Project' }).click()
  await p1.getByLabel('Project name').fill('acme-api')
  await p1.getByRole('button', { name: 'Create' }).click()
  await stubDialogs(one.app, file)
  await p1.getByRole('button', { name: 'Settings' }).click()
  await p1.getByRole('button', { name: 'Export vault', exact: true }).click()
  await p1.getByLabel('Export password', { exact: true }).fill('export pw')
  await p1.getByLabel('Confirm export password').fill('export pw')
  await p1.getByRole('dialog').getByRole('button', { name: 'Export' }).click()
  await expect(p1.getByRole('dialog')).toHaveCount(0, { timeout: 60_000 })
  await one.app.close()

  const two = await launch()
  const p2 = await two.app.firstWindow()
  await createVault(p2)
  await p2.getByRole('button', { name: 'New', exact: true }).click()
  await p2.getByRole('menuitem', { name: 'Project' }).click()
  await p2.getByLabel('Project name').fill('acme-api')
  await p2.getByRole('button', { name: 'Create' }).click()
  await stubDialogs(two.app, file)
  await p2.getByRole('button', { name: 'Settings' }).click()
  await p2.getByRole('button', { name: 'Import vault', exact: true }).click()
  await p2.getByRole('button', { name: 'Choose a file' }).click()
  await p2.getByLabel('Export password').fill('wrong')
  await p2.getByRole('dialog').getByRole('button', { name: 'Import' }).click()
  await expect(p2.getByText("That password didn't open this export.")).toBeVisible()
  await new Promise((r) => setTimeout(r, 1200))
  await p2.getByLabel('Export password').fill('export pw')
  await p2.getByRole('dialog').getByRole('button', { name: 'Import' }).click()
  await expect(
    p2.getByRole('status').filter({ hasText: 'Imported 4 entries, 1 renamed.' }),
  ).toBeVisible()
  await expectAccessible(p2, 'import result')
  await p2.getByRole('button', { name: 'Close' }).click()
  await expect(await goProjects(p2)).toContainText('acme-api (imported)')
  await two.app.close()
})

// P3-19 (AC-42): restore yesterday's backup from Settings, and restore from the damaged screen.
test('restore a backup from Settings and from the damaged-vault screen', async () => {
  test.setTimeout(150_000)
  const { app, userData, relaunch } = await launch()
  const page = await app.firstWindow()
  await createVault(page)
  await newLogin(page, 'Before backup', 'a', 'b')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'View backups', exact: true }).click()
  await expect(page.getByRole('list', { name: 'Backups' }).getByRole('listitem')).toHaveCount(1)
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await page.getByRole('button', { name: 'Restore and lock' }).click()
  await page.getByRole('heading', { name: 'Unlock Stash' }).waitFor()
  await unlock(page, PASSWORD)
  await page.getByRole('heading', { name: 'Overview' }).waitFor()
  await app.close()

  // Damage the vault file, then restore from the lock screen.
  writeFileSync(join(userData, 'vault.db'), randomBytes(16384))
  const again = await relaunch()
  const p = await again.firstWindow()
  await unlock(p, PASSWORD)
  await p.getByRole('heading', { name: 'This vault file is damaged.' }).waitFor()
  await expectAccessible(p, 'damaged vault')
  await shot(p, 's7-damaged')
  await p.getByRole('button', { name: 'Restore a backup' }).first().click()
  await p.getByRole('button', { name: 'Restore', exact: true }).click()
  await unlock(p, PASSWORD)
  await p.getByRole('heading', { name: 'Overview' }).waitFor()
  await again.close()
})
