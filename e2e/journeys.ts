// Shared journey steps, driven the way a person would (labels and roles, never test ids).
import { type Page } from '@playwright/test'

export const PASSWORD = 'correct horse battery staple'

/** P1-1 first run: password, tuning, recovery code, confirm. Returns the 14 groups. */
export async function createVault(page: Page, password = PASSWORD): Promise<string[]> {
  await page.getByRole('heading', { name: 'Create your vault' }).waitFor()
  await page.getByLabel('Master password', { exact: true }).fill(password)
  await page.getByLabel('Confirm master password').fill(password)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('heading', { name: 'Save your recovery code' }).waitFor({ timeout: 60_000 })
  const groups = (await page.locator('.rcode li').allTextContents()).map((t) => t.slice(2))
  await page.getByRole('button', { name: 'I saved it' }).click()
  await confirmGroups(page, groups)
  await page.getByRole('heading', { name: 'Overview' }).waitFor()
  return groups
}

export async function confirmGroups(page: Page, groups: string[], wrong = false): Promise<void> {
  const labels = await page.locator('.flabel').allTextContents()
  for (const l of labels.slice(0, 2)) {
    const n = Number(l.replace('Group ', ''))
    const v = groups[n - 1]!
    await page.getByLabel(l, { exact: true }).fill(wrong ? (v === 'AAAA' ? 'BBBB' : 'AAAA') : v)
  }
  await page.getByRole('button', { name: 'Continue' }).click()
}

export async function unlock(page: Page, password = PASSWORD): Promise<void> {
  await page.getByRole('heading', { name: 'Unlock Stash' }).waitFor()
  await page.getByPlaceholder('Master password').fill(password)
  await page.keyboard.press('Enter')
}

export const SHOTS = process.env['STASH_SHOTS']

export async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

/** Creates a project through the New menu (Recent / All) and lands on its environment list. */
export async function newProject(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Project' }).click()
  await page.getByLabel('Project name').fill(name)
  await page.getByRole('button', { name: 'Create' }).click()
  await page.getByRole('heading', { name, level: 1 }).waitFor()
}

/** Opens the environment editor from its detail (Edit lives in the More menu). */
export async function editEnv(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^More actions for / }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  await page.getByLabel('Environment name').waitFor()
}

/** Opens an environment of the current project and adds KEY rows through its editor. */
export async function addKeys(page: Page, env: string, rows: [string, string][]): Promise<void> {
  await page.getByRole('option', { name: new RegExp(`Environment: ${env}\\b`) }).click()
  await editEnv(page)
  for (const [k, v] of rows) {
    await page.getByRole('button', { name: 'Add key' }).click()
    const keys = page.getByPlaceholder('KEY_NAME')
    await keys.last().fill(k)
    await page.getByLabel(`Value of ${k}`).fill(v)
  }
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('tab', { name: /^Keys/ }).waitFor()
}

export async function newLogin(
  page: Page,
  title: string,
  username: string,
  password: string,
): Promise<void> {
  await page.keyboard.press('Control+k')
  await page.getByRole('button', { name: 'Logins' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New login' }).click()
  await page.getByLabel('Title').fill(title)
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: title, level: 1 }).waitFor()
}

/** P1-3: paste a .env into an environment of the current project. */
export async function pasteEnv(page: Page, env: string, text: string): Promise<void> {
  await page.getByRole('option', { name: new RegExp(`Environment: ${env}\\b`) }).click()
  await page.getByRole('button', { name: /^More actions for / }).click()
  await page.getByRole('menuitem', { name: 'Paste .env' }).click()
  await page.getByLabel('.env contents').fill(text)
  await page.getByText(/to save into/).waitFor()
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('tab', { name: /^Keys/ }).waitFor()
}

/** Opens the Projects page from the rail and returns its list of projects. */
export async function goProjects(page: Page) {
  await page
    .getByRole('navigation', { name: 'Vault' })
    .getByRole('button', { name: 'Projects' })
    .click()
  await page.getByRole('heading', { name: 'Projects', level: 1 }).waitFor()
  return page.getByRole('list', { name: 'Projects' })
}

export async function openProject(page: Page, name: string): Promise<void> {
  const list = await goProjects(page)
  await list.getByRole('button', { name: new RegExp(`^(Pinned)?\\s*${name}`) }).click()
  await page.getByRole('heading', { name, level: 1 }).waitFor()
}

/** Picks an option from a shadcn Select (a combobox button with a listbox popup), named by its label. */
export async function pickOption(page: Page, label: string, option: string): Promise<void> {
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

/** Locks the vault the way a person does: Lock now in Settings (the sidebar has no Lock since 2026-12-01). */
export async function lockVault(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Lock now' }).click()
}
