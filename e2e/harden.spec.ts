// Task 18 (AC-14): no silent or double submits. A double click is two clicks on the same element:
// the second lands on a Save or Create that is already disabled, so exactly one entry is created.
import { expect, test } from '@playwright/test'
import { launch } from './helpers'
import { createVault } from './journeys'

test('a double-clicked Save or Create makes one entry, and a taken project name focuses its field', async () => {
  test.setTimeout(120_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)

  // Double-click Save on a new login: one "GitHub" in Logins.
  await page.keyboard.press('Control+k')
  await page.getByRole('button', { name: 'Logins' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New login' }).click()
  await page.getByLabel('Title').fill('GitHub')
  await page.getByLabel('Username').fill('jq')
  await page.getByLabel('Password').fill('hunter2')
  await page.getByRole('button', { name: 'Save' }).dblclick()
  await page.getByRole('heading', { name: 'GitHub', level: 1 }).waitFor()
  // Save opens the new entry; back in the Logins list there is exactly one.
  await page
    .getByRole('navigation', { name: 'Vault' })
    .getByRole('button', { name: 'Logins' })
    .click()
  await expect(page.getByRole('listbox').getByRole('option', { name: /GitHub/ })).toHaveCount(1)

  // Double-click Create in New project: one project in the Projects nav. The New menu with
  // Project lives in Recent (Logins offers only New login).
  await page.getByRole('button', { name: 'Recent' }).click()
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Project' }).click()
  await page.getByLabel('Project name').fill('acme-api')
  await page.getByRole('button', { name: 'Create' }).dblclick()
  await page.getByRole('heading', { name: 'acme-api', level: 1 }).waitFor()
  const projects = page.getByRole('navigation', { name: 'Projects' })
  await expect(projects.getByRole('button', { name: /^acme-api/ })).toHaveCount(1)

  // A taken name is the name field's fault: its error shows there and focus moves to it.
  await page.getByRole('button', { name: 'Recent' }).click()
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Project' }).click()
  await page.getByLabel('Project name').fill('acme-api')
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByText('A project named acme-api already exists.')).toBeVisible()
  await expect(page.getByLabel('Project name')).toBeFocused()
  await expect(page.getByLabel('Project name')).toHaveAttribute('aria-invalid', 'true')
  // Still one project; the open dialog hides the rail from the accessibility tree, so count it hidden.
  await expect(
    page
      .getByRole('navigation', { name: 'Projects', includeHidden: true })
      .getByRole('button', { name: /^acme-api/, includeHidden: true }),
  ).toHaveCount(1)

  await app.close()
})
