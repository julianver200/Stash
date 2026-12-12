import { expect, test, type Page } from '@playwright/test'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { addKeys, createVault, newLogin, newProject, shot } from './journeys'

const tile = (page: Page, label: string) =>
  page
    .getByRole('region', { name: 'Counts' })
    .locator('.fig-cell', { has: page.getByText(label, { exact: true }) })
    .locator('dd')

// PRD AC-52, AC-53, AC-47 (amended): Overview is the landing view and the first rail item.
test('Overview lands after unlock, counts the vault, and draws both charts under the CSP', async () => {
  test.setTimeout(120_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForLoadState('domcontentloaded')
  // Any inline <style> the production CSP blocks is recorded here (shadcn's stock ChartStyle and Radix's
  // stock scroll-lock tags would both be).
  await page.evaluate(() => {
    const w = window as unknown as { cspViolations: string[] }
    w.cspViolations = []
    document.addEventListener('securitypolicyviolation', (e) =>
      w.cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`),
    )
  })

  // AC-53: an empty vault lands on Overview with the shared empty state.
  await createVault(page)
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible()
  await expect(page.getByText('Your vault is empty.')).toBeVisible()
  const rail = page.getByRole('navigation', { name: 'Vault' })
  await expect(rail.getByRole('button').first()).toHaveText('Overview')
  await expect(rail.getByRole('button', { name: 'Overview' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expectAccessible(page, 'overview, empty vault')

  await newProject(page, 'acme-api')
  await addKeys(page, 'prod', [
    ['STRIPE_SECRET_KEY', 'sk_live_FAKE_prod_value'],
    ['DATABASE_URL', 'postgres://app@db/acme'],
  ])
  await newLogin(page, 'GitHub', 'jq@example.dev', 'hunter2-github')

  await rail.getByRole('button', { name: 'Overview' }).click()
  await page.getByRole('heading', { name: 'Overview', level: 1 }).waitFor()
  // Radix's scroll lock now adds its rules as an adopted stylesheet (lib/style-singleton.ts), not a
  // <style> tag: with the New menu open the lock is in force, and nothing above was blocked by the CSP.
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menu').waitFor()
  const lock = await page.evaluate(() => ({
    sheets: document.adoptedStyleSheets.length,
    overflow: getComputedStyle(document.body).overflow,
  }))
  expect(lock.sheets).toBeGreaterThan(0)
  expect(lock.overflow).toBe('hidden')
  // The page behind an open menu is inert, not only aria-hidden, so none of it takes focus (axe aria-hidden-focus).
  await expect(page.locator('#root')).toHaveJSProperty('inert', true)
  await expectAccessible(page, 'overview, New menu open')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('#root')).toHaveJSProperty('inert', false)
  await expect(page.getByRole('button', { name: 'New', exact: true })).toBeFocused()

  // AC-52: health reads first, then the facts the rail cannot show.
  const health = page.getByRole('heading', { name: 'Vault health', level: 2 })
  const facts = page.getByRole('region', { name: 'Counts' })
  expect((await health.boundingBox())!.y).toBeLessThan((await facts.boundingBox())!.y)
  await expect(tile(page, 'Keys')).toHaveText('2')
  await expect(tile(page, 'Prod keys')).toHaveText('2')
  await expect(tile(page, 'Copied this week')).toHaveText('0')
  await expect(page.getByRole('region', { name: 'Counts' }).locator('dd')).toHaveCount(3)
  // AC-13: a non-zero Prod keys figure takes the prod tone (its caption names it).
  await expect(tile(page, 'Prod keys')).toHaveClass(/fig-prod/)

  // Both charts render, with the prod-coloured first series and an equivalent table for screen readers.
  await expect(page.getByRole('figure', { name: /^Keys per project/ })).toBeVisible()
  await expect(page.getByRole('figure', { name: /^Added per week/ })).toBeVisible()
  await expect(page.locator('.recharts-surface')).toHaveCount(2)
  // Charts are pictures: no Tab stop, hidden from assistive tech; the sr-only tables carry the numbers.
  await expect(page.locator('svg[role="application"]')).toHaveCount(0)
  await expect(page.locator('[data-slot="chart"]').first()).toHaveAttribute('aria-hidden', 'true')
  // The first series is prod (env-prod, AC-13), whichever theme the system is in. The charts are a
  // lazily loaded chunk, so poll until Recharts has painted the bar rather than reading it once.
  const prod = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--color-env-prod)'
    document.body.append(probe)
    const p = getComputedStyle(probe).color
    probe.remove()
    return p
  })
  expect(['rgb(214, 53, 43)', 'rgb(238, 90, 80)']).toContain(prod)
  await expect
    .poll(() =>
      page
        .locator('.recharts-bar-rectangle path')
        .first()
        .evaluate((el) => getComputedStyle(el).fill),
    )
    .toBe(prod)
  await expect(page.getByRole('rowheader', { name: 'acme-api' })).toBeAttached()
  // Fresh keys: a static line with a check, not a link.
  await expect(page.getByText('Every key rotated in the last 90 days')).toBeVisible()
  await expect(page.getByRole('button', { name: /rotated/ })).toHaveCount(0)

  await shot(page, 'overview-1440-light')
  await page
    .locator('.recharts-surface')
    .nth(1)
    .evaluate((el) => el.scrollIntoView({ block: 'end' }))
  await shot(page, 'overview-1440-activity')
  await page.setViewportSize({ width: 960, height: 700 })
  await shot(page, 'overview-960-light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'overview-960-dark')
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot(page, 'overview-1440-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await expectAccessible(page, 'overview with data')

  // A health line with a count opens exactly the entries it counts, as a removable filter chip.
  await page.getByRole('button', { name: 'Logins without 2FA: 1 of 1 login' }).click()
  await expect(page.getByRole('heading', { name: 'Logins', level: 1 })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Active filters' })).toContainText('Without 2FA')
  await expect(page.getByRole('option', { name: /GitHub/ })).toBeVisible()
  await expect(page.getByRole('listbox', { name: 'Logins' })).toBeFocused()

  // A search replaces Overview; clearing it returns there.
  await rail.getByRole('button', { name: 'Overview' }).click()
  await page.keyboard.press('Control+k')
  await page.keyboard.type('github')
  await expect(page.getByRole('heading', { name: 'Search', level: 1 })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible()

  const violations = await page.evaluate(
    () => (window as unknown as { cspViolations: string[] }).cspViolations,
  )
  expect(violations).toEqual([])
  await app.close()
})
