import { expect, test } from '@playwright/test'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { PASSWORD, createVault, lockVault, newLogin, newProject, shot, unlock } from './journeys'

// PRD P3-14 (AC-22): delete an entry, see the VOID stamp, undo within 8 s; a lock inside the
// window completes the delete.
test('delete with VOID undo, and a lock inside the window completes the delete', async () => {
  test.setTimeout(90_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await newLogin(page, 'Old Mailgun key', 'api', 'pw')

  // Delete always confirms first (owner, 2026-12-01); Cancel keeps the entry.
  await page.getByRole('button', { name: 'More actions for Old Mailgun key' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Delete Old Mailgun key?' })
  await expect(confirm).toContainText('You can undo for 8 s.')
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('heading', { name: 'Old Mailgun key', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'More actions for Old Mailgun key' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await confirm.getByRole('button', { name: 'Delete' }).click()
  const row = page.getByRole('option', { name: /Deleted: Old Mailgun key/ })
  await expect(row).toBeVisible()
  await expect(row).toContainText('Void')
  await page.getByRole('listbox').focus()
  await page.keyboard.press('Enter') // Enter undoes on a VOID row, inside the 8 s window
  await expect(page.getByRole('option', { name: /Login: Old Mailgun key/ })).toBeVisible()

  // Delete again, then lock inside the window: the delete completes at lock.
  await page.getByRole('option', { name: /Login: Old Mailgun key/ }).click()
  await page.getByRole('button', { name: 'More actions for Old Mailgun key' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('option', { name: /Deleted: Old Mailgun key/ })).toBeVisible()
  await shot(page, 's5-void')
  await expectAccessible(page, 'VOID row')
  await lockVault(page)
  await unlock(page, PASSWORD)
  await page.getByRole('button', { name: 'Logins' }).click()
  await expect(page.getByText('No logins yet.')).toBeVisible()
  await app.close()
})

// AC-33 and AC-34: one exit, Cancel; unsaved changes ask first; Keep editing keeps them.
test('Discard changes? guards Cancel, Esc, and Ctrl+K; ? opens the shortcuts', async () => {
  test.setTimeout(90_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await newLogin(page, 'GitHub', 'jq', 'pw')
  await page.getByRole('button', { name: 'Edit' }).click()
  await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0)

  // No changes: Cancel leaves with no prompt.
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await page.getByRole('heading', { name: 'GitHub', level: 1 }).waitFor()

  // With a change: Esc asks, Keep editing is focused and keeps the change.
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByLabel('Title').fill('GitHub (work)')
  await page.keyboard.press('Escape')
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Discard changes?')
  await expect(dialog.getByRole('button', { name: 'Keep editing' })).toBeFocused()
  await shot(page, 's5-discard')
  await expectAccessible(page, 'discard dialog')
  await dialog.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page.getByLabel('Title')).toHaveValue('GitHub (work)')
  // Wait out the closing animation, or the next check finds this dialog as it leaves.
  await expect(page.getByRole('alertdialog')).toHaveCount(0)

  // The header stays over editors: clicking its search asks once, and Keep editing does not ask again (review fix).
  // The login editor is a modal sheet, so the click lands on its overlay over the header, as a person's would.
  const clickAt = async (box: { x: number; y: number; width: number; height: number } | null) =>
    page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
  // (the sheet hides the page from the accessibility tree, so these two are found by CSS)
  await clickAt(await page.locator('#q').boundingBox())
  await expect(page.getByRole('alertdialog')).toContainText('Discard changes?')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep editing' }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByLabel('Title')).toHaveValue('GitHub (work)')

  // Ctrl+K asks the same question; Discard leaves without saving.
  await page.keyboard.press('Control+k')
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click()
  await expect(page.getByRole('combobox', { name: 'Search vault' })).toBeFocused()
  // From a sheet opened by the list's New button, Ctrl+K still lands in the search (review fix).
  await page.getByRole('button', { name: 'Logins' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New login' }).click()
  await expect(page.getByRole('dialog', { name: 'New login' })).toBeVisible()
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Search vault' })).toBeFocused()
  await page.keyboard.press('Control+k')
  await page.keyboard.type('github')
  await expect(page.getByRole('option').first()).toContainText('GitHub')
  await expect(page.getByRole('option').first()).not.toContainText('(work)')

  // ? opens the shortcuts outside a text field; Esc closes and returns focus.
  await page.getByRole('listbox').focus()
  await page.keyboard.press('?')
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(help).toContainText('Ctrl')
  await expect(help).toContainText('Edit the open note')
  await expectAccessible(page, 'shortcuts dialog')
  await page.keyboard.press('Escape')
  await expect(help).toHaveCount(0)
  await expect(page.getByRole('listbox')).toBeFocused()
  await app.close()
})

// The header's New stays over the full-pane note editor: it asks before replacing an edit (review fix, AC-33).
test('New in the header asks before leaving an edited note', async () => {
  test.setTimeout(90_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await newProject(page, 'acme-api')
  await page.getByRole('banner').getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Note' }).click()
  await page.getByLabel('Title').fill('Draft')
  await page.getByRole('banner').getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Note' }).click()
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Discard changes?')
  await ask.getByRole('button', { name: 'Keep editing' }).click()
  await expect(ask).toHaveCount(0)
  await expect(page.getByLabel('Title')).toHaveValue('Draft')
  await app.close()
})
