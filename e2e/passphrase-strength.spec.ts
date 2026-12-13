import { expect, test } from '@playwright/test'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { PASSWORD, createVault, lockVault, pickOption, shot, unlock } from './journeys'

// PRD AC-54 to AC-60: Passphrase generator, session-only options, live strength meter,
// post-unlock weak/reused password health overview, and drilldowns.
test('passphrase generator, session prefs, live strength, and weak/reused health drilldowns', async () => {
  test.setTimeout(150_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)

  // Generate a passphrase with custom options, apply it, and check live strength (AC-54, AC-57).
  await page.getByRole('button', { name: 'Logins' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New login' }).click()
  await page.getByLabel('Title').fill('Primary Bank')
  await page.getByLabel('Username').fill('alice@example.com')

  // Typing a trivial password displays Weak with text + icon (AC-57).
  await page.getByLabel('Password', { exact: true }).fill('123456')
  await expect(page.getByLabel('Password strength: Weak')).toBeVisible()

  await page.getByRole('button', { name: 'Generate password' }).click()
  await page.getByRole('tab', { name: 'Passphrase' }).click()
  await expect(page.getByText('77 bits')).toBeVisible()
  await page.getByLabel('Words', { exact: true }).fill('8')
  await expect(page.getByText('88 bits')).toBeVisible()
  await page.getByRole('combobox', { name: 'Separator' }).click()
  await page.getByRole('option', { name: 'Period (.)' }).click()
  await page.getByRole('switch', { name: 'Capitalize words' }).click()
  await expectAccessible(page, 'login editor with passphrase generator')

  await page.getByRole('button', { name: 'Use generated password' }).click()
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue(
    /^([A-Z][a-z]+\.){7}[A-Z][a-z]+$/,
  )
  await expect(page.getByLabel('Password strength: Strong')).toBeVisible()
  await shot(page, 'v12-login-strength-passphrase')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'Primary Bank', level: 1 }).waitFor()

  // Edit shows stored passwordStrength before revealing/editing (AC-56).
  await page.getByRole('button', { name: 'Edit' }).click()
  await expect(page.getByLabel('Password strength: Strong')).toBeVisible()

  // Generator options persist across opens during this unlocked session (AC-55).
  await page.getByRole('button', { name: 'Generate password' }).click()
  await expect(page.getByRole('tab', { name: 'Passphrase' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.getByLabel('Words', { exact: true })).toHaveValue('8')
  await expect(page.getByRole('switch', { name: 'Capitalize words' })).toBeChecked()
  await page.getByRole('button', { name: 'Cancel' }).click()

  const nav = page.getByRole('navigation', { name: 'Vault' })
  // Add weak & reused logins so Overview health audit surfaces counts and drilldowns (AC-58..AC-60).
  const addLogin = async (title: string, pw: string) => {
    await nav.getByRole('button', { name: 'Logins' }).click()
    await page.getByRole('banner').getByRole('button', { name: 'New login' }).click()
    await page.getByLabel('Title').fill(title)
    await page.getByLabel('Username').fill('ops')
    await page.getByLabel('Password', { exact: true }).fill(pw)
    await page.getByRole('button', { name: 'Save' }).click()
    await page.getByRole('heading', { name: title, level: 1 }).waitFor()
  }
  await addLogin('Router Admin', 'password')
  await addLogin('Billing Portal', 'SharedS3cret!2026LongValue')
  await addLogin('Cloud Portal', 'SharedS3cret!2026LongValue')

  // Lock and unlock: generator resets back to Characters default (AC-55) and audit runs async (AC-58).
  await lockVault(page)
  await unlock(page, PASSWORD)
  await page.getByRole('heading', { name: 'Overview' }).waitFor()

  await expect(page.getByRole('button', { name: /1 weak password/ })).toBeVisible({
    timeout: 20_000,
  })
  await expect(page.getByRole('button', { name: /2 reused passwords/ })).toBeVisible({
    timeout: 20_000,
  })
  await shot(page, 'v12-overview-health')
  await expectAccessible(page, 'overview with weak and reused health')

  // Weak drilldown lands on Logins with removable Weak password chip.
  await page.getByRole('button', { name: /1 weak password/ }).click()
  await expect(page.getByRole('heading', { name: 'Logins', level: 1 })).toBeVisible()
  await expect(page.getByRole('option')).toHaveCount(1)
  await expect(page.getByRole('option').first()).toContainText('Router Admin')
  await page.getByRole('button', { name: 'Remove filter Weak password' }).click()
  await expect(page.getByRole('option')).toHaveCount(4)

  // Reused drilldown from Overview lists both reusing logins.
  await nav.getByRole('button', { name: 'Overview' }).click()
  await page.getByRole('button', { name: /2 reused passwords/ }).click()
  await expect(page.getByRole('option')).toHaveCount(2)

  // Verify generator options reset to Characters default after lock.
  await nav.getByRole('button', { name: 'Logins' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New login' }).click()
  await page.getByRole('button', { name: 'Generate password' }).click()
  await expect(page.getByRole('tab', { name: 'Characters' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Cancel' }).waitFor({ state: 'detached' })

  // Responsive + Light/Dark audit at 1000px and 1920px (zero overflow, accessible contrast).
  await page.getByRole('button', { name: 'Settings' }).click()
  await pickOption(page, 'Theme', 'Light')
  await page.setViewportSize({ width: 1000, height: 800 })
  await nav.getByRole('button', { name: 'Overview' }).click()
  await expect(page.getByRole('button', { name: /1 weak password/ })).toBeVisible()
  await expectAccessible(page, 'overview light 1000px')
  await shot(page, 'v12-overview-light-1000')

  await page.setViewportSize({ width: 1920, height: 1080 })
  await expectAccessible(page, 'overview light 1920px')
  await shot(page, 'v12-overview-light-1920')

  await nav.getByRole('button', { name: 'Logins' }).click()
  await page.getByRole('option', { name: /Primary Bank/ }).click()
  await expectAccessible(page, 'login detail light 1920px')
  await shot(page, 'v12-detail-light-1920')

  await app.close()
})
