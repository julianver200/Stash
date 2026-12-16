import { expect, test, type ElectronApplication } from '@playwright/test'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import {
  createVault,
  goProjects,
  newProject,
  openProject,
  pasteEnv,
  pickOption,
  shot,
} from './journeys'

const clip = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText())

const DOTENV = `# acme api
export DATABASE_URL=postgres://app@db/acme
STRIPE_SECRET_KEY='sk_live_FAKE'
GREETING="hello world"
FEATURE_FLAG_URL=https://flags.example # inline comment
this line is broken
DATABASE_URL=postgres://app@db/acme2
`

// P1-3, P1-4, P2-9, P2-12 (AC-10, AC-11, AC-12, AC-30).
test('paste a .env, copy it back, prod asks first, diff two environments', async () => {
  test.setTimeout(120_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await newProject(page, 'acme-api')

  // P1-3: the preview shows KEY names and warnings with line numbers, never values.
  await page.getByRole('option', { name: /Environment: dev\b/ }).click()
  await page.getByRole('button', { name: /^More actions for / }).click()
  await page.getByRole('menuitem', { name: 'Paste .env' }).click()
  await page.getByLabel('.env contents').fill(DOTENV)
  await expect(page.getByText("Line 6 isn't a KEY=value pair. It won't be saved.")).toBeVisible()
  await expect(
    page.getByText('Line 7 repeats a key from line 2. The later value is kept.'),
  ).toBeVisible()
  await expect(
    page.getByText('4 keys to save into acme-api · dev.', { exact: false }),
  ).toBeVisible()
  await expect(page.getByRole('list', { name: 'Keys to save' })).not.toContainText('sk_live_FAKE')
  await shot(page, 's4-paste')
  await expectAccessible(page, 'paste preview')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('tab', { name: /^Keys/ }).waitFor()
  for (const k of ['DATABASE_URL', 'STRIPE_SECRET_KEY', 'GREETING', 'FEATURE_FLAG_URL']) {
    await expect(page.getByText(k, { exact: true })).toBeVisible()
  }

  // P1-4 on dev: copies at once (AC-30), formatted to re-paste (AC-11).
  await page.getByRole('button', { name: 'Copy as .env' }).click()
  await expect
    .poll(() => clip(app))
    .toBe(
      'DATABASE_URL=postgres://app@db/acme2\nSTRIPE_SECRET_KEY=sk_live_FAKE\nGREETING="hello world"\nFEATURE_FLAG_URL=https://flags.example\n',
    )

  // P1-4 on prod: a confirmation with the key count first (AC-30).
  await openProject(page, 'acme-api')
  await pasteEnv(page, 'prod', 'API_KEY=prod-1\nOTHER=prod-2\n')
  await app.evaluate(({ clipboard }) => clipboard.writeText('before'))
  await page.getByRole('button', { name: 'Copy as .env' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Copy 2 prod secrets to the clipboard?')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await shot(page, 's4-prod-confirm')
  await expectAccessible(page, 'prod confirm')
  expect(await clip(app)).toBe('before')
  await dialog.getByRole('button', { name: 'Copy' }).click()
  await expect.poll(() => clip(app)).toBe('API_KEY=prod-1\nOTHER=prod-2\n')
  // One KEY of prod never asks (AC-30).
  await page.getByRole('button', { name: 'Copy OTHER', exact: true }).first().click()
  await expect.poll(() => clip(app)).toBe('prod-2')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)

  // P2-9: diff staging → prod, values hidden (AC-12).
  await openProject(page, 'acme-api')
  await pasteEnv(page, 'staging', 'API_KEY=staging-1\nONLY_STAGING=x\n')
  await openProject(page, 'acme-api')
  await page.getByRole('option', { name: /Environment: prod\b/ }).click()
  await page.getByRole('button', { name: /^More actions for / }).click()
  await page.getByRole('menuitem', { name: 'Compare…' }).click()
  await pickOption(page, 'Compare with', 'staging')
  const diff = page.getByRole('tabpanel', { name: 'Compare' })
  await expect(diff).toContainText('API_KEY')
  await expect(diff).toContainText('changed')
  await expect(diff).toContainText('ONLY_STAGING')
  await expect(diff).toContainText('removed')
  await expect(diff).toContainText('OTHER')
  await expect(diff).toContainText('added')
  await expect(diff).not.toContainText('prod-1')
  await shot(page, 's4-diff')
  await expectAccessible(page, 'diff')

  // P2-12: a custom qa environment, then paste into it.
  await openProject(page, 'acme-api')
  await page.getByRole('banner').getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Environment' }).click()
  await page.getByLabel('Environment name').fill('qa')
  await expectAccessible(page, 'new environment')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('tab', { name: /^Keys/ }).waitFor()
  await page.getByRole('button', { name: 'Paste .env' }).click()
  await page.getByLabel('.env contents').fill('QA_TOKEN=qa\n')
  await page.getByText(/to save into acme-api · qa/).waitFor()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('QA_TOKEN', { exact: true })).toBeVisible()
  await app.close()
})

// P3-16, P3-17, P3-18 (AC-37, AC-38, AC-40).
test('pin a project, move a KEY, and write a project note', async () => {
  test.setTimeout(120_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await newProject(page, 'zeta')
  await page.getByRole('button', { name: 'Recent' }).click()
  await newProject(page, 'acme-api')

  // P3-16: pinned projects list first, with a pin icon.
  const projects = (await goProjects(page)).getByRole('button')
  await expect(projects.first()).toContainText('acme-api')
  await projects.filter({ hasText: 'zeta' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Pin' }).click()
  await expect(projects.first()).toContainText('zeta')
  await expect(projects.first().locator('.pin')).toBeVisible()
  await shot(page, 's4-pinned')

  // P3-17: move FEATURE_FLAG_URL from dev to staging; the value never shows.
  await openProject(page, 'acme-api')
  await pasteEnv(page, 'dev', 'FEATURE_FLAG_URL=https://flags\nKEEP=1\n')
  await page.getByRole('button', { name: 'More for FEATURE_FLAG_URL' }).click()
  await page.getByRole('menuitem', { name: 'Move to…' }).click()
  await pickOption(page, 'To environment', 'staging')
  await expectAccessible(page, 'move dialog')
  await page.getByRole('button', { name: 'Move' }).click()
  await expect(page.getByText('FEATURE_FLAG_URL', { exact: true })).toHaveCount(0)
  await expect(page.getByText('https://flags')).toHaveCount(0)
  await openProject(page, 'acme-api')
  await page.getByRole('option', { name: /Environment: staging\b/ }).click()
  await expect(page.getByText('FEATURE_FLAG_URL', { exact: true })).toBeVisible()

  // P3-18: a project note is listed on every environment of the project.
  await page.getByRole('tab', { name: 'Notes' }).click()
  await page.getByRole('button', { name: 'New note in acme-api' }).click()
  await page.getByLabel('Title').fill('Deploy checklist')
  await page.getByLabel('Note body').fill('- [ ] tag release')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'Deploy checklist' }).waitFor()
  await openProject(page, 'acme-api')
  await expect(page.getByRole('option', { name: /Secure note: Deploy checklist/ })).toBeVisible()
  await page.getByRole('option', { name: /Environment: prod\b/ }).click()
  await expect(page.getByRole('tab', { name: 'Notes 1' })).toBeVisible()
  await page.getByRole('tab', { name: 'Notes 1' }).click()
  await expect(
    page.getByRole('tabpanel', { name: 'Notes' }).getByText('Deploy checklist'),
  ).toBeVisible()
  await shot(page, 's4-notes-tab')
  await expectAccessible(page, 'notes tab')
  await app.close()
})
