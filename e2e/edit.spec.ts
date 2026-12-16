import { expect, test } from '@playwright/test'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { addKeys, createVault, editEnv, newProject, shot } from './journeys'

// PRD P1-6 (AC-32, AC-45): change a KEY value, add a row, rename the entry, and save; an
// untouched secret keeps its stored value without passing through the renderer.
test('edit an environment: change one value, add a row, rename, save', async () => {
  test.setTimeout(90_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await newProject(page, 'acme-api')
  await addKeys(page, 'dev', [
    ['API_TOKEN', 'token-v1'],
    ['UNTOUCHED', 'keep-me'],
  ])

  await editEnv(page)
  // Stored secrets are not loaded into the editor (AC-32).
  await expect(page.getByPlaceholder('Hidden · type to replace')).toHaveCount(2)
  await shot(page, 's3-env-editor')
  await expectAccessible(page, 'environment editor')
  await page.getByLabel('Value of API_TOKEN').fill('token-v2')
  await page.getByRole('button', { name: 'Add key' }).click()
  await page.getByPlaceholder('KEY_NAME').last().fill('NEW_FLAG')
  await page.getByLabel('Value of NEW_FLAG').fill('on')
  await page.getByLabel('Environment name').fill('development')
  await page.getByRole('button', { name: 'Save' }).click()

  await expect(page.getByRole('heading', { level: 1 })).toContainText('development')
  await expect(page.getByText('NEW_FLAG')).toBeVisible()
  await expect(page.getByText('Rotated', { exact: true })).toBeVisible() // API_TOKEN's value changed

  const copyOf = async (k: string) => {
    await page
      .getByRole('button', { name: `Copy ${k}`, exact: true })
      .first()
      .click()
    return app.evaluate(({ clipboard }) => clipboard.readText())
  }
  expect(await copyOf('API_TOKEN')).toBe('token-v2')
  expect(await copyOf('UNTOUCHED')).toBe('keep-me')
  expect(await copyOf('NEW_FLAG')).toBe('on')
  await app.close()
})

test('a duplicate environment name is refused and nothing is saved (AC-45)', async () => {
  const { app } = await launch()
  const page = await app.firstWindow()
  await createVault(page)
  await newProject(page, 'acme-api')
  await page.getByRole('banner').getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Environment' }).click()
  await page.getByLabel('Environment name').fill('PROD')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('This project already has an environment named PROD.')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  // The typed name is an unsaved change, so Cancel asks first (AC-33).
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click()
  await expect(page.getByRole('option')).toHaveCount(3)

  await page.getByRole('button', { name: 'Recent' }).click()
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Project' }).click()
  await page.getByLabel('Project name').fill('  ACME-API ')
  await page.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByText('A project named ACME-API already exists.')).toBeVisible()
  await app.close()
})

test('a value revealed in an editor hides again after 12 s (Stage 3 review)', async () => {
  test.setTimeout(60_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await createVault(page)
  await newProject(page, 'acme-api')
  await addKeys(page, 'dev', [['API_TOKEN', 'token-shown-once']])
  await editEnv(page)
  await page.getByRole('button', { name: 'Reveal' }).click()
  await expect(page.getByLabel('Value of API_TOKEN')).toHaveValue('token-shown-once')
  await expect(page.getByLabel('Value of API_TOKEN')).toHaveValue('', { timeout: 15_000 })
  await expect(page.getByPlaceholder('Hidden · type to replace')).toBeVisible()
  await app.close()
})
