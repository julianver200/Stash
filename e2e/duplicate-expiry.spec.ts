import { expect, test, type ElectronApplication } from '@playwright/test'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { createVault, editEnv, newProject, openProject, shot } from './journeys'

const clip = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText())

function localDateOffset(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// PRD AC-61, AC-62, AC-64 to AC-66: Expiry dates (Login + KEY), Overview expiry drilldowns,
// duplicating logins/notes with Title focus, and duplicating environments with optional values.
test('duplicate logins/notes/environments and expiry badges + health drilldowns', async () => {
  test.setTimeout(150_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)

  const nav = page.getByRole('navigation', { name: 'Vault' })
  // Expired login + expiring login (within 14 days).
  await nav.getByRole('button', { name: 'Logins' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New login' }).click()
  await page.getByLabel('Title').fill('Old API Portal')
  await page.getByLabel('Username').fill('alice')
  await page.getByLabel('Password', { exact: true }).fill('portal-secret-999')
  await page.getByRole('combobox', { name: /^Expires/ }).click()
  await page.getByRole('option', { name: 'Custom date' }).click()
  await page.locator('input[aria-label="Custom date"]').fill(localDateOffset(-2))
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'Old API Portal', level: 1 }).waitFor()
  await expect(page.getByText(/^Expired /).first()).toBeVisible()

  // Duplicate login from Detail More menu opens editor on "(copy)" focused on Title (AC-61).
  await page.getByRole('button', { name: 'More actions for Old API Portal' }).click()
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  await expect(page.getByLabel('Title')).toBeFocused()
  await expect(page.getByLabel('Title')).toHaveValue('Old API Portal (copy)')
  await page.getByLabel('Title').fill('New API Portal')
  await page.getByRole('combobox', { name: /^Expires/ }).click()
  await page
    .getByRole('option', { name: 'Clear expiry' })
    .or(page.getByRole('option', { name: 'No expiry' }))
    .first()
    .click()
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'New API Portal', level: 1 }).waitFor()

  // Copied login keeps original secret value while allowing independent title/expiry.
  await page.getByRole('button', { name: 'Copy password', exact: true }).first().click()
  expect(await clip(app)).toBe('portal-secret-999')

  // Create project and project Secure Note, then duplicate via ListPane context menu (AC-61).
  await nav.getByRole('button', { name: 'All entries' }).click()
  await newProject(page, 'billing-svc')
  await page.getByRole('banner').getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Note' }).click()
  await page.getByLabel('Title').fill('Incident Checklist')
  await page.getByPlaceholder('Write in Markdown…').fill('- Verify logs')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'Incident Checklist', level: 1 }).waitFor()
  await openProject(page, 'billing-svc')
  await page.getByRole('option', { name: /Incident Checklist/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Duplicate' }).click()
  await expect(page.getByLabel('Title')).toHaveValue('Incident Checklist (copy)')
  await expect(page.getByLabel('Title')).toBeFocused()
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'Incident Checklist (copy)', level: 1 }).waitFor()

  // Project environment with KEY expiry and Duplicate environment dialog (AC-62, AC-64, AC-65).
  await openProject(page, 'billing-svc')
  await page.getByRole('option', { name: /Environment: staging\b/ }).click()
  await editEnv(page)
  await page.getByRole('button', { name: 'Add key' }).click()
  await page.getByPlaceholder('KEY_NAME').last().fill('CERT_TOKEN')
  await page.getByLabel('Value of CERT_TOKEN').fill('cert-abc-123')
  await page.getByRole('combobox', { name: /Expires for CERT_TOKEN/ }).click()
  await page.getByRole('option', { name: 'Custom date' }).click()
  await page.locator('input[aria-label="Custom date for CERT_TOKEN"]').fill(localDateOffset(5))
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(/^Expires /)).toBeVisible()

  // Check list row shows expiring KEY label and Overview shows expiry summary (AC-65, AC-66).
  await openProject(page, 'billing-svc')
  await expect(page.getByRole('option', { name: /Environment: staging/ })).toContainText(
    /KEY expires /,
  )
  await shot(page, 'v12-list-expiry-labels')

  // Duplicate staging without values first -> test duplicate name inline error first!
  await page.getByRole('option', { name: /Environment: staging\b/ }).click()
  await page.getByRole('button', { name: /^More actions for / }).click()
  await page.getByRole('menuitem', { name: 'Duplicate…' }).click()
  await expect(page.getByLabel('Environment name')).toHaveValue('staging (copy)')
  const copyBox = page.getByLabel('Also copy values')
  await expect(copyBox).not.toBeChecked()
  await expectAccessible(page, 'duplicate environment dialog')

  // Duplicate with existing name triggers inline NAME_TAKEN error.
  await page.getByLabel('Environment name').fill('prod')
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await expect(page.getByText('This project already has an environment named prod.')).toBeVisible()

  // Create key-names-only duplicate -> CERT_TOKEN value stays empty.
  await page.getByLabel('Environment name').fill('qa')
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('qa')
  await expect(page.getByText('CERT_TOKEN')).toBeVisible()
  await page.getByRole('button', { name: 'Copy CERT_TOKEN', exact: true }).first().click()
  expect(await clip(app)).toBe('')

  // Switch back to staging and duplicate with "Also copy values" checked -> values copy over.
  await openProject(page, 'billing-svc')
  await page.getByRole('option', { name: /Environment: staging\b/ }).click()
  await page.getByRole('button', { name: /^More actions for / }).click()
  await page.getByRole('menuitem', { name: 'Duplicate…' }).click()
  await page.getByLabel('Environment name').fill('sandbox')
  await page.getByLabel('Also copy values').check()
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('sandbox')
  await page.getByRole('button', { name: 'Copy CERT_TOKEN', exact: true }).first().click()
  expect(await clip(app)).toBe('cert-abc-123')

  // Overview expiry drilldowns (AC-66): staging + sandbox (copyValues: true) are expiring, qa is not.
  await nav.getByRole('button', { name: 'Overview' }).click()
  await expect(page.getByRole('button', { name: /1 expired/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /2 expiring within 14 days/ })).toBeVisible()
  await page.getByRole('button', { name: /2 expiring within 14 days/ }).click()
  await expect(page.getByRole('option')).toHaveCount(2)
  await nav.getByRole('button', { name: 'Overview' }).click()
  await page.getByRole('button', { name: /1 expired/ }).click()
  await expect(page.getByRole('option')).toHaveCount(1)
  await expect(page.getByRole('option').first()).toContainText('Old API Portal')
  await expectAccessible(page, 'expired entries drilldown')
  await app.close()
})
