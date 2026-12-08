import { expect, test } from '@playwright/test'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { addKeys, createVault, lockVault, newLogin, newProject, shot } from './journeys'

// PRD P3-21 (AC-49 to AC-51): env:prod stripe finds every prod Stripe KEY; chips do the same;
// All entries sorts by Last copied; a filter that leaves nothing says so.
test('qualifiers, chips, filters, and sort', async () => {
  test.setTimeout(120_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await newProject(page, 'acme-api')
  await addKeys(page, 'prod', [['STRIPE_SECRET_KEY', 'sk_prod']])
  await page
    .getByRole('button', { name: /acme-api/ })
    .first()
    .click()
  await addKeys(page, 'staging', [['STRIPE_SECRET_KEY', 'sk_staging']])
  await newLogin(page, 'Stripe dashboard', 'ops', 'pw')

  await page.keyboard.press('Control+k')
  await expect(page.getByRole('combobox', { name: 'Search vault' })).toBeFocused()
  await page.keyboard.type('env:prod stripe')
  await expect(page.getByRole('option')).toHaveCount(1)
  await expect(page.getByRole('option').first()).toContainText('STRIPE_SECRET_KEY')

  await page.keyboard.press('Control+a')
  await page.keyboard.type('stripe')
  await page.getByRole('button', { name: 'KEY', exact: true }).click()
  await page.getByRole('button', { name: 'prod', exact: true }).click()
  await expect(page.getByRole('option')).toHaveCount(1)
  await shot(page, 's3-chips')
  await expectAccessible(page, 'search with chips')

  // Copy the login so Last copied has an order.
  await page.getByRole('button', { name: 'KEY', exact: true }).click()
  await page.getByRole('button', { name: 'prod', exact: true }).click()
  await page.keyboard.press('Control+k') // the chips took focus; Ctrl+K returns to the field
  await expect(page.getByRole('combobox', { name: 'Search vault' })).toBeFocused()
  await page.keyboard.type('dashboard')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'All entries' }).click()
  await page.getByRole('button', { name: /^Sort:/ }).click()
  await page.getByRole('menuitemradio', { name: 'Last copied' }).click()
  await expect(page.getByRole('option').first()).toContainText('Stripe dashboard')

  await page.getByRole('button', { name: 'Filter' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Has 2FA' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByText('No entries match these filters.')).toBeVisible()
  await shot(page, 's3-filter-empty')
  await expectAccessible(page, 'filters with no matches')
  await page.getByRole('button', { name: 'Clear filters' }).first().click()
  await expect(page.getByRole('option').first()).toBeVisible()

  // Filters and sort reset on lock (AC-51).
  await lockVault(page)
  await page.getByPlaceholder('Master password').fill('correct horse battery staple')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'All entries' }).click()
  await expect(page.getByRole('button', { name: 'Sort: Name' })).toBeVisible()
  await app.close()
})
