import { expect, test } from '@playwright/test'
import { launch } from './helpers'
import { createVault, newLogin } from './journeys'

// DESIGN.md motion.hide: a hidden value lingers (aria-hidden) for its 140 ms exit wipe, but only in the
// cell it was revealed in. Moving from one login's detail to another's never draws the first password.
test('a revealed password never shows under the next login, even during its exit wipe', async () => {
  test.setTimeout(90_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1280, height: 820 })
  await createVault(page)
  await newLogin(page, 'Alpha', 'a@example.dev', 'alpha-password-1')
  await newLogin(page, 'Bravo', 'b@example.dev', 'bravo-password-2')

  await page
    .getByRole('navigation', { name: 'Recent' })
    .getByRole('button', { name: 'Alpha' })
    .click()
  await page.getByRole('heading', { name: 'Alpha', level: 1 }).waitFor()
  await page.getByRole('button', { name: 'Reveal password' }).click()
  await expect(page.locator('.frost.open')).toContainText('alpha-password-1')

  // Watch every frame from the click on: Alpha's password must not appear anywhere once Bravo opens.
  await page.evaluate(() => {
    const w = window as unknown as { leaked: boolean }
    w.leaked = false
    const check = () => {
      const bravo = [...document.querySelectorAll('h1')].some((h) => h.textContent === 'Bravo')
      if (bravo && document.body.textContent?.includes('alpha-password-1')) w.leaked = true
    }
    new MutationObserver(check).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    })
    const loop = () => {
      check()
      requestAnimationFrame(loop)
    }
    loop()
  })
  await page
    .getByRole('navigation', { name: 'Recent' })
    .getByRole('button', { name: 'Bravo' })
    .click()
  await page.getByRole('heading', { name: 'Bravo', level: 1 }).waitFor()
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => (window as unknown as { leaked: boolean }).leaked)).toBe(false)

  // Hiding in place still plays the exit: the value lingers aria-hidden, then is dropped.
  await page.getByRole('button', { name: 'Reveal password' }).click()
  await expect(page.locator('.frost.open')).toContainText('bravo-password-2')
  await page.getByRole('button', { name: 'Reveal password' }).click()
  await expect(page.locator('.frost .wipe.closing')).toHaveCount(1)
  await expect(page.locator('.frost')).not.toContainText('bravo-password-2')
  await app.close()
})
