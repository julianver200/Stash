import { expect, test } from '@playwright/test'
import { launch } from './helpers'
import { createVault, newLogin } from './journeys'

// Wall-clock and CPU-throttled checks: one retry on a shared CI runner.
test.describe.configure({ retries: process.env['CI'] ? 1 : 0 })

// AC-4: Ctrl+K then typing at once keeps every keystroke, even on a busy page. Focus used to
// move in a timer, and Chromium runs input events ahead of timers, so the first letters were lost.
test('Ctrl+K then immediate typing keeps every keystroke on a busy page', async () => {
  test.setTimeout(120_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await createVault(page)
  await newLogin(page, 'GitHub', 'a@b.c', 'pw')
  const cdp = await page.context().newCDPSession(page)
  let lost = 0
  for (let i = 0; i < 3; i++) {
    await page
      .getByRole('navigation', { name: 'Vault' })
      .getByRole('button', { name: 'Overview' })
      .click()
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 })
    await page.keyboard.press('Control+k')
    await page.keyboard.type('github')
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    const v = await page.getByRole('combobox', { name: 'Search vault' }).inputValue()
    if (v !== 'github') lost++
    await page.keyboard.press('Escape')
  }
  await app.close()
  expect(lost).toBe(0)
})
