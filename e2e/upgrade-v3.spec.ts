import { expect, test } from '@playwright/test'
import { chmodSync, copyFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { FIXTURE_V1_PASSWORD } from '../src/main/db/fixtures/build'
import { shot, unlock } from './journeys'

const FIXTURE_DIR = resolve('src/main/db/fixtures')

function seedV1UserData(): string {
  const userData = mkdtempSync(join(tmpdir(), 'stash-v1-e2e-'))
  copyFileSync(join(FIXTURE_DIR, 'v1-vault.db'), join(userData, 'vault.db'))
  for (let i = 1; i <= 3; i++) {
    copyFileSync(
      join(FIXTURE_DIR, `v1-vault.bak.${i}.db`),
      join(userData, `vault.db.bak.${1_700_000_000_000 + i * 1000}`),
    )
  }
  return userData
}

// PRD AC-79, AC-80, AC-81: v1->v3 transparent unlock upgrade, Before upgrade backup,
// damaged entry duplicate refusal, and MIGRATION_FAILED terminal card + Quit.
test('v1 fixture upgrades to v3 on unlock, shows Before upgrade backup, and refuses damaged duplicate', async () => {
  test.setTimeout(120_000)
  const userData = seedV1UserData()
  const { app } = await launch([], userData)
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })

  await unlock(page, FIXTURE_V1_PASSWORD)
  await page.getByRole('heading', { name: 'Overview' }).waitFor({ timeout: 60_000 })

  // Fixture contains GitHub, AWS Console, acme-api, plus one damaged entry (cannot duplicate).
  await page.getByRole('button', { name: 'All entries' }).click()
  await expect(page.getByRole('option', { name: /GitHub/ })).toBeVisible()
  await expect(page.getByRole('option', { name: /AWS Console/ })).toBeVisible()
  const damagedRow = page.getByRole('option').filter({ hasText: 'Damaged entry' }).first()
  await damagedRow.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: /This entry is damaged/ })).toBeDisabled()
  await page.keyboard.press('Escape')

  // Settings -> View backups shows Before upgrade backup badge and allows restoring it (AC-80).
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'View backups', exact: true }).click()
  const backupsList = page.getByRole('list', { name: 'Backups' })
  await expect(backupsList.getByText('Before upgrade')).toBeVisible()
  await shot(page, 'v12-backups-before-upgrade')
  await expectAccessible(page, 'backups list with before-upgrade copy')

  const preUpgradeRow = backupsList.getByRole('listitem').filter({ hasText: 'Before upgrade' })
  await preUpgradeRow.getByRole('button', { name: 'Restore', exact: true }).click()
  await page.getByRole('button', { name: 'Restore and lock' }).click()
  await page.getByRole('heading', { name: 'Unlock Stash' }).waitFor({ timeout: 30_000 })

  // Unlocking after restore succeeds seamlessly again (AC-80).
  await unlock(page, FIXTURE_V1_PASSWORD)
  await page.getByRole('heading', { name: 'Overview' }).waitFor({ timeout: 60_000 })
  await app.close()
})

test('read-only v1 vault migration failure renders AC-81 terminal card and quits cleanly', async () => {
  test.setTimeout(90_000)
  test.skip(
    process.platform === 'win32',
    'POSIX read-only permission triggers EROFS/SQLITE_READONLY',
  )
  const userData = seedV1UserData()
  chmodSync(join(userData, 'vault.db'), 0o444)

  const { app } = await launch([], userData)
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1000, height: 800 })

  await unlock(page, FIXTURE_V1_PASSWORD)
  await expect(page.getByRole('heading', { name: "This vault couldn't be upgraded." })).toBeVisible(
    {
      timeout: 30_000,
    },
  )
  await expect(
    page.getByText(
      "Stash couldn't upgrade this vault. Nothing was changed. Your previous version of Stash can still open it.",
    ),
  ).toBeVisible()
  await shot(page, 'v12-migration-failed')
  await expectAccessible(page, 'migration failed card')

  const exited = new Promise<void>((resolveExit) => app.on('close', () => resolveExit()))
  await page.getByRole('button', { name: 'Quit' }).click()
  await exited
})
