import { expect, test, type ElectronApplication } from '@playwright/test'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { createVault, shot } from './journeys'

const clip = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText())

const RUNBOOK = `# Failover

Promote the **replica**, then see [the docs](https://docs.example/failover).

\`\`\`bash
psql -c "select pg_promote()"
\`\`\`

- [ ] page the on-call
- [x] snapshot the volume

<script>window.__pwned = 1</script>
![diagram](https://example.com/diagram.png)
`

// PRD P2-8 (AC-23, AC-36): write a runbook with a code block and a checklist, view it rendered.
test('a Markdown runbook renders safely; code copies; a checklist item saves at once', async () => {
  test.setTimeout(90_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await page.getByRole('button', { name: 'Secure Notes' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New note' }).click()
  await page.getByLabel('Title').fill('Prod DB runbook')
  await page.getByLabel('Note body').fill(RUNBOOK)
  await expectAccessible(page, 'note editor')
  await page.getByRole('tab', { name: 'Preview' }).click()
  await expect(page.getByRole('heading', { name: 'Failover' })).toBeVisible()
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'Prod DB runbook', level: 1 }).waitFor()

  // Rendered: heading, code with a Copy, checklist, and inert hostile content (AC-23).
  await expect(page.getByRole('heading', { name: 'Failover', level: 2 })).toBeVisible()
  await expect(page.getByText('<script>window.__pwned = 1</script>')).toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned),
  ).toBeUndefined()
  await expect(page.locator('.prose img')).toHaveCount(0)
  await expect(page.getByText('diagram', { exact: true })).toBeVisible()
  await expect(page.locator('a[href]')).toHaveCount(0)
  await shot(page, 's5-note')
  await expectAccessible(page, 'rendered note')

  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => clip(app)).toBe('psql -c "select pg_promote()"')
  await page.getByRole('button', { name: /the docs\s*, copy URL/ }).click()
  await expect.poll(() => clip(app)).toBe('https://docs.example/failover')
  await expect(page).toHaveURL(/^app:\/\/stash\//)

  // AC-36: toggling a checklist item saves the note with no editor opened.
  await page.getByRole('checkbox', { name: 'page the on-call' }).check()
  await expect(page.getByRole('checkbox', { name: 'page the on-call' })).toBeChecked()
  await page.getByRole('button', { name: 'Recent' }).click()
  await page.getByRole('button', { name: 'Secure Notes' }).click()
  await page.getByRole('option', { name: /Prod DB runbook/ }).click()
  await expect(page.getByRole('checkbox', { name: 'page the on-call' })).toBeChecked()

  // E edits the note (AC-34).
  await page.locator('main.detail').focus()
  await page.keyboard.press('e')
  await expect(page.getByLabel('Note body')).toHaveValue(/- \[x\] page the on-call/)
  await app.close()
})

test('quick checklist toggles are all saved, in order (Stage 5 review)', async () => {
  test.setTimeout(60_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await createVault(page)
  await page.getByRole('button', { name: 'Secure Notes' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New note' }).click()
  await page.getByLabel('Title').fill('Tasks')
  await page.getByLabel('Note body').fill('- [ ] one\n- [ ] two\n- [ ] three')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'Tasks', level: 1 }).waitFor()
  await page.getByRole('checkbox', { name: 'one' }).click()
  await page.getByRole('checkbox', { name: 'two' }).click()
  await page.getByRole('checkbox', { name: 'three' }).click()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Recent' }).click()
  await page.getByRole('button', { name: 'Secure Notes' }).click()
  await page.getByRole('option', { name: /Tasks/ }).click()
  for (const n of ['one', 'two', 'three']) {
    await expect(page.getByRole('checkbox', { name: n })).toBeChecked()
  }
  await app.close()
})
