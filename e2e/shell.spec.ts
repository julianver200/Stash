import { expect, test } from '@playwright/test'
import { launch } from './helpers'
import { createVault, newProject, pasteEnv } from './journeys'

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

test('the window is hardened and loads only from app://stash', async () => {
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')

  expect(page.url()).toBe('app://stash/index.html')

  const main = await app.evaluate(async ({ BrowserWindow, session }) => {
    const win = BrowserWindow.getAllWindows()[0]!
    // getLastWebPreferences() omits `spellcheck`; spellcheck is proven off per session below.
    // Present at runtime but missing from the Electron 45.5 typings.
    const prefs = (
      win.webContents as unknown as {
        getLastWebPreferences(): Record<string, unknown>
      }
    ).getLastWebPreferences()
    const appSes = session.fromPartition('stash')
    const res = await appSes.fetch('app://stash/index.html')
    let blocked = false
    try {
      await session.defaultSession.fetch('https://example.com/')
    } catch {
      blocked = true
    }
    return {
      contextIsolation: prefs.contextIsolation,
      nodeIntegration: prefs.nodeIntegration,
      sandbox: prefs.sandbox,
      webSecurity: prefs.webSecurity,
      sameSession: win.webContents.session === appSes,
      persistent: appSes.isPersistent(),
      spellOnApp: appSes.isSpellCheckerEnabled(),
      spellOnDefault: session.defaultSession.isSpellCheckerEnabled(),
      // Linux has no screen-capture protection (ARCHITECTURE.md section 11), so the flag reads false.
      contentProtected: win.isContentProtected() || process.platform === 'linux',
      devToolsOpened: await new Promise<boolean>((resolve) => {
        win.webContents.openDevTools({ mode: 'detach' })
        setTimeout(() => resolve(win.webContents.isDevToolsOpened()), 500)
      }),
      csp: res.headers.get('content-security-policy'),
      mainFetchBlocked: blocked,
      fileUrl: (await appSes.fetch('app://stash/../../etc/passwd')).status,
    }
  })
  expect(main).toEqual({
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    sameSession: true,
    persistent: false,
    spellOnApp: false,
    spellOnDefault: false,
    contentProtected: true,
    devToolsOpened: false,
    csp: CSP,
    mainFetchBlocked: true,
    fileUrl: 404,
  })

  const renderer = await page.evaluate(async () => {
    let fetchBlocked = false
    try {
      await fetch('https://example.com/')
    } catch {
      fetchBlocked = true
    }
    const w = window as unknown as Record<string, unknown>
    return {
      fetchBlocked,
      require: typeof w['require'],
      process: typeof w['process'],
      opened: window.open('https://example.com/') === null,
      meta: document
        .querySelector('meta[http-equiv="Content-Security-Policy"]')
        ?.getAttribute('content'),
    }
  })
  expect(renderer).toEqual({
    fetchBlocked: true,
    require: 'undefined',
    process: 'undefined',
    opened: true,
    meta: CSP,
  })

  await page.evaluate(() => {
    window.location.href = 'https://example.com/'
  })
  await page.waitForTimeout(500)
  expect(page.url()).toBe('app://stash/index.html')
  expect(app.windows()).toHaveLength(1)

  const permission = await page.evaluate(async () => {
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true })
      return 'granted'
    } catch {
      return 'denied'
    }
  })
  expect(permission).toBe('denied')

  await app.close()
})

// Dashboard polish (plans/2026-12-01-dashboard-polish.md): AC-1 fixed frame, AC-2 brand row, AC-3 breadcrumb, AC-4 full width.
test('the sidebar and header stay fixed while only the pane body scrolls', async () => {
  test.setTimeout(180_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await newProject(page, 'acme-api')
  const env = Array.from({ length: 40 }, (_, i) => `KEY_${String(i).padStart(2, '0')}=value-${i}`)
  await pasteEnv(page, 'prod', env.join('\n'))

  const header = page.getByRole('banner')
  const nav = page.getByRole('complementary', { name: 'Vault navigation' })
  const search = page.getByRole('combobox', { name: 'Search vault' })
  const boxes = async () => [await header.boundingBox(), await nav.boundingBox()]
  const before = await boxes()
  // AC-2: the brand row's hairline sits level with the header's.
  const brand = await nav.locator('[data-sidebar="header"]').boundingBox()
  const head = before[0]!
  expect(Math.round(brand!.y + brand!.height)).toBe(Math.round(head.y + head.height))
  expect(Math.round(brand!.y)).toBe(0)

  // AC-1: scroll the detail body to its end; the frame does not move and search stays in view.
  const body = page.getByRole('tabpanel', { name: 'Keys' })
  const scrolled = await body.evaluate((el) => {
    el.scrollTo(0, el.scrollHeight)
    return el.scrollTop
  })
  expect(scrolled).toBeGreaterThan(0)
  await expect(page.getByText('KEY_39', { exact: true })).toBeInViewport()
  expect(await boxes()).toEqual(before)
  await expect(search).toBeInViewport()
  expect(await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0)).toBe(0)

  // AC-3: the breadcrumb names the trail; the project crumb returns to its list with the selection kept.
  const crumbs = page.getByRole('navigation', { name: 'breadcrumb' })
  await expect(crumbs.getByRole('button', { name: 'acme-api' })).toBeVisible()
  await expect(crumbs.getByRole('link', { name: 'prod' })).toHaveAttribute('aria-current', 'page')
  await crumbs.getByRole('button', { name: 'acme-api' }).click()
  await expect(page.getByRole('heading', { name: 'acme-api', level: 1 })).toBeVisible()
  const prod = page.getByRole('option', { name: /Environment: prod\b/ })
  await expect(prod).toHaveAttribute('aria-selected', 'true')
  // Esc from a detail goes back the same way; the frame is the same in list mode.
  await prod.click()
  await page.getByRole('tab', { name: /^Keys/ }).waitFor()
  await page.getByRole('heading', { name: 'acme-api', level: 1 }).click()
  await page.keyboard.press('Escape')
  await expect(prod).toHaveAttribute('aria-selected', 'true')
  expect(await boxes()).toEqual(before)

  // Search is reachable from a detail: focusing it returns to the list.
  await prod.click()
  await page.getByRole('tab', { name: /^Keys/ }).waitFor()
  await search.click()
  await page.keyboard.type('KEY_07')
  await expect(page.getByRole('option').first()).toContainText('KEY_07')
  await app.close()
})

test('content fills a fullscreen window; prose keeps its measure', async () => {
  test.setTimeout(180_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await createVault(page)
  await newProject(page, 'acme-api')
  // AC-4: list rows end 32px from the window's right edge.
  const row = await page.getByRole('option').first().boundingBox()
  expect(Math.round(row!.x + row!.width)).toBe(1920 - 32)
  await pasteEnv(page, 'prod', 'API_KEY=abc\nDATABASE_URL=postgres://x')
  const kv = await page.locator('.kv').first().boundingBox()
  expect(Math.round(kv!.x + kv!.width)).toBe(1920 - 32)
  await app.close()
})
