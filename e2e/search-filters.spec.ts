import { expect, test } from '@playwright/test'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { addKeys, createVault, newLogin, newProject, openProject, shot } from './journeys'

// PRD AC-69 to AC-73: Qualifier chips, backspace chip editing, autocomplete dropdown,
// ListPane chip 1:1 sync, ? syntax menu, and key: wildcard globbing.
test('search qualifier chips, autocomplete, ListPane sync, ? menu, and key: globs', async () => {
  test.setTimeout(120_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)

  await newProject(page, 'payments')
  await addKeys(page, 'prod', [
    ['STRIPE_SECRET_KEY', 'sk_live_abc'],
    ['STRIPE_PUBLIC_KEY', 'pk_live_abc'],
  ])
  await openProject(page, 'payments')
  await addKeys(page, 'staging', [['STRIPE_SECRET_KEY', 'sk_test_xyz']])
  await newLogin(page, 'Weak Ops', 'ops', 'password')

  // Autocomplete suggestion listbox (<= 8 items), Esc keeps query & focus, Arrow/Enter completes chip (AC-70).
  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox', { name: 'Search vault' })
  await expect(search).toBeFocused()
  await page.keyboard.type('is:')
  const listbox = page.getByRole('listbox', { name: 'Qualifier suggestions' })
  await expect(listbox).toBeVisible()
  const optCount = await listbox.getByRole('option').count()
  expect(optCount).toBeGreaterThan(0)
  expect(optCount).toBeLessThanOrEqual(8)
  await expectAccessible(page, 'search autocomplete popup')

  // Escape dismisses autocomplete without clearing text or leaving search input.
  await page.keyboard.press('Escape')
  await expect(listbox).toHaveCount(0)
  await expect(search).toHaveValue('is:')
  await expect(search).toBeFocused()

  // Type is:w -> pick suggestion via Enter -> turns into chip and shows ListPane results.
  await page.keyboard.type('w')
  await expect(listbox).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Remove filter is:weak' })).toBeVisible()
  await expect(page.getByRole('option', { name: /Weak Ops/ })).toBeVisible()

  // Backspace at caret start turns chip back to text (AC-69).
  await page.keyboard.press('Backspace')
  await expect(page.getByRole('button', { name: 'Remove filter is:weak' })).toHaveCount(0)
  await expect(search).toHaveValue('is:weak')

  // Replace with invalid is:unknown + space -> shows error chip (AC-69).
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('is:unknown ')
  const errChip = page.getByRole('button', { name: 'Remove filter is:unknown' })
  await expect(errChip).toBeVisible()
  await shot(page, 'v12-search-chips')
  await errChip.click()

  // Qualifiers in header sync 1:1 with ListPane toggle chips (AC-71).
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('env:prod key:*_SECRET* ')
  await expect(page.getByRole('button', { name: 'Remove filter env:prod' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove filter key:*_SECRET*' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'prod', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  // Wildcard key:*_SECRET* + env:prod matches only prod STRIPE_SECRET_KEY (AC-73).
  await expect(page.getByRole('option')).toHaveCount(1)
  await expect(page.getByRole('option').first()).toContainText('STRIPE_SECRET_KEY')

  // Un-toggling prod chip in ListPane removes env:prod chip in search header (AC-71).
  await page.getByRole('button', { name: 'prod', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Remove filter env:prod' })).toHaveCount(0)
  await expect(page.getByRole('option')).toHaveCount(2) // prod + staging STRIPE_SECRET_KEY

  // ? qualifier reference menu opens and inserts qualifier (AC-72).
  await page.getByRole('button', { name: 'Remove filter key:*_SECRET*' }).click()
  await page.getByRole('button', { name: 'Search qualifiers' }).click()
  await expect(page.getByRole('menuitem', { name: /is:expired/ })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /key:/ })).toBeVisible()
  await expectAccessible(page, 'search qualifiers menu')
  await page.getByRole('menuitem', { name: /is:weak/ }).click()
  await expect(page.getByRole('button', { name: 'Remove filter is:weak' })).toBeVisible()
  await app.close()
})
