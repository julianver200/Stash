import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { launch } from './helpers'
import { createVault, lockVault, PASSWORD } from './journeys'

// PRD success metric (speed) and AC-15: hotkey to a value on the clipboard at 5,000 entries,
// app time only (typing excluded), ≤ 300 ms. PRD unlock guardrail: unlock ≤ 1 s.
const N = 5000
const HOTKEY = 'CommandOrControl+Shift+F9' // not the default, so a running Stash can't hold it
const XTEST = resolve('e2e/tools/xtest_key.py')

type Api = Record<string, (i: unknown) => Promise<{ ok: boolean; code?: string }>>

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!

/** Seeds N Logins through the same IPC channel the editor uses. */
async function seed(page: Page): Promise<void> {
  const failed = await page.evaluate(async (n) => {
    const api = (window as unknown as { stashApi: Api }).stashApi
    let bad = 0
    for (let i = 0; i < n; i++) {
      const r = await api['loginSave']!({
        title: i === 4242 ? 'Bench Target' : `Account ${i}`,
        username: `user${i}@example.dev`,
        password: i === 4242 ? 'bench-secret-value' : `pw-${i}-xxxxxxxxxxxx`,
      })
      if (!r.ok) bad++
    }
    return bad
  }, N)
  expect(failed).toBe(0)
}

/**
 * Unlock time: Enter on the unlock field until the whole vault is loaded and drawn. The clock
 * stops on the first painted frame where the rail's "All entries" count shows every entry, so the
 * 5,000-entry list load and render are included (focus alone lands before the list loads).
 */
async function timedUnlock(page: Page): Promise<number> {
  await page.getByRole('heading', { name: 'Unlock Stash' }).waitFor()
  await page.getByPlaceholder('Master password').fill(PASSWORD)
  await page.evaluate((n) => {
    const w = window as unknown as { __t?: { enter?: number; done?: number } }
    w.__t = {}
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter') w.__t!.enter = Date.now()
      },
      { capture: true, once: true },
    )
    const full = new RegExp(
      `All entries\\s*${n.toLocaleString('en-US').replace(',', '[,.\\s]?')}(?!\\d)`, // rail text runs on ("5000Logins"), so no \b
    )
    const tick = () => {
      const rail = document.querySelector('nav[aria-label="Vault"]')
      if (rail && full.test(rail.textContent ?? '')) {
        requestAnimationFrame(() => (w.__t!.done = Date.now()))
      } else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, N)
  await page.keyboard.press('Enter')
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __t: { done?: number } }).__t.done), {
      timeout: 20_000,
    })
    .toBeGreaterThan(0)
  await expect(page.getByRole('combobox', { name: 'Search vault' })).toBeFocused()
  const t = await page.evaluate(
    () => (window as unknown as { __t: { enter: number; done: number } }).__t,
  )
  return t.done - t.enter
}

/** Polls the clipboard from main; returns main's clock when `value` is there (± one round trip). */
async function clipboardAt(app: ElectronApplication, value: string): Promise<number> {
  for (;;) {
    const at = await app.evaluate(
      async ({ clipboard }, v) => ((await clipboard.readText()) === v ? Date.now() : 0),
      value,
    )
    if (at) return at
  }
}

// Wall-clock and CPU-throttled checks: one retry on a shared CI runner.
test.describe.configure({ retries: process.env['CI'] ? 1 : 0 })

test('benchmarks: unlock ≤ 1 s and hotkey to clipboard ≤ 300 ms at 5,000 entries', async () => {
  test.skip(process.platform !== 'linux' || !process.env['DISPLAY'], 'needs X11 for XTEST')
  test.setTimeout(600_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await seed(page)

  // Unlock, three times; the vault list is reloaded from disk each time.
  const unlocks: number[] = []
  for (let i = 0; i < 3; i++) {
    await lockVault(page)
    unlocks.push(await timedUnlock(page))
  }
  console.info(`unlock at ${N} entries: ${unlocks.join(', ')} ms, median ${median(unlocks)} ms`)

  // The hotkey, pressed as a real key from outside the app, while the window is hidden.
  const bound = await page.evaluate(async (accelerator) => {
    const api = (window as unknown as { stashApi: Api }).stashApi
    return (await api['hotkeySet']!({ accelerator })).ok
  }, HOTKEY)
  expect(bound).toBe(true)
  const runs: { focus: number; copy: number }[] = []
  for (let i = 0; i < 3; i++) {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.hide())
    await page.evaluate(() => {
      const w = window as unknown as { __f?: number }
      w.__f = undefined
      ;(document.activeElement as HTMLElement | null)?.blur()
      document.addEventListener('focusin', function on(e) {
        if ((e.target as HTMLElement).getAttribute('role') === 'combobox') {
          w.__f = Date.now()
          document.removeEventListener('focusin', on)
        }
      })
    })
    let pressedAt: number
    try {
      pressedAt = Number(
        execFileSync('python3', ['-I', XTEST, 'ctrl+shift+F9'], { encoding: 'utf8' }),
      )
    } catch (e) {
      test.skip((e as { status?: number }).status === 2, 'python-xlib or X display missing')
      throw e
    }
    const search = page.getByRole('combobox', { name: 'Search vault' })
    await expect(search).toBeFocused({ timeout: 5_000 })
    const focusAt = await page.evaluate(() => (window as unknown as { __f: number }).__f)

    // Typing is the person's time, not the app's; it is excluded.
    await search.fill('')
    await page.keyboard.type('bench target')
    await expect(page.getByRole('option').first()).toContainText('Bench Target')
    await app.evaluate(({ clipboard }) => clipboard.clear())
    const enterAt = await page.evaluate(() => Date.now())
    await page.keyboard.press('Enter')
    const clipAt = await clipboardAt(app, 'bench-secret-value')
    runs.push({ focus: focusAt - pressedAt, copy: clipAt - enterAt })
    await page.keyboard.press('Escape')
  }
  const totals = runs.map((r) => r.focus + r.copy)
  console.info(
    `hotkey→focus ${runs.map((r) => r.focus).join(', ')} ms; Enter→clipboard ${runs
      .map((r) => r.copy)
      .join(', ')} ms; app time median ${median(totals)} ms`,
  )
  await app.close()

  expect(median(unlocks)).toBeLessThanOrEqual(1000)
  expect(median(runs.map((r) => r.focus))).toBeLessThanOrEqual(300) // AC-15
  expect(median(totals)).toBeLessThanOrEqual(300) // speed metric, app time
})
