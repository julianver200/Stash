import { _electron as electron, expect, test } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAIN } from './helpers'

const electronPath = createRequire(import.meta.url)('electron') as string

// PRD AC-48: a second launch focuses the running window and does not open the vault twice.
test('a second launch exits and restores the first window', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'stash-e2e-'))
  const first = await electron.launch({ args: [MAIN, `--user-data-dir=${userData}`] })
  const page = await first.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  // The window is created hidden and shown on ready-to-show; minimizing a hidden window is a no-op.
  await expect
    .poll(() =>
      first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible()),
    )
    .toBe(true)
  await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.minimize())
  await expect
    .poll(() =>
      first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isMinimized()),
    )
    .toBe(true)

  // Playwright adds --no-sandbox on Linux for the first launch; the second needs it too on CI.
  const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : []
  const second = spawn(electronPath, [...sandbox, MAIN, `--user-data-dir=${userData}`], {
    stdio: 'ignore',
  })
  const code = await new Promise<number | null>((resolve) => second.on('exit', resolve))
  expect(code).toBe(0)

  await expect
    .poll(() =>
      first.evaluate(({ BrowserWindow }) => ({
        windows: BrowserWindow.getAllWindows().length,
        minimized: BrowserWindow.getAllWindows()[0]!.isMinimized(),
      })),
    )
    .toEqual({ windows: 1, minimized: false })
  await first.close()
})
