import { expect, test, type ElectronApplication } from '@playwright/test'
import { createHmac } from 'node:crypto'
import { expectAccessible } from './a11y'
import { launch } from './helpers'
import { createVault, shot } from './journeys'

const clip = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText())

/** Independent RFC 6238 check for the test (SHA-1, 6 digits, 30 s). */
function totp(secretB32: string, t: number): string {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let acc = 0
  const bytes: number[] = []
  for (const ch of secretB32) {
    acc = (acc << 5) | B32.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      bytes.push((acc >> (bits - 8)) & 255)
      bits -= 8
    }
  }
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(t / 30000)))
  const mac = createHmac('sha1', Buffer.from(bytes)).update(msg).digest()
  const o = mac[19]! & 15
  const bin = ((mac[o]! & 127) << 24) | (mac[o + 1]! << 16) | (mac[o + 2]! << 8) | mac[o + 3]!
  return String(bin % 1e6).padStart(6, '0')
}

// PRD P2-7 (AC-18, AC-19, AC-35): a Login with a generated password and a TOTP secret; copy the
// username, the password, and the current code.
test('login with a generated password and 2FA; copy username, password, and code', async () => {
  test.setTimeout(90_000)
  const { app } = await launch()
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 900 })
  await createVault(page)
  await page.getByRole('button', { name: 'Logins' }).click()
  await page.getByRole('banner').getByRole('button', { name: 'New login' }).click()
  await page.getByLabel('Title').fill('GitHub')
  await page.getByLabel('Username').fill('jq@example.dev')
  await page.getByRole('button', { name: 'Generate password' }).click()
  await page.getByLabel('Length').fill('32')
  await page.getByRole('button', { name: 'Use generated password' }).click()
  // The generator answers over IPC, so wait for the field instead of reading it at once.
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue(/^.{32}$/)
  const generated = await page.getByLabel('Password', { exact: true }).inputValue()

  // Failure state: an invalid secret blocks Save with the copy deck error.
  await page.getByLabel('2FA secret').fill('not a secret!')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Not a valid 2FA secret')).toBeVisible()
  await expectAccessible(page, 'login editor with an error')

  await page
    .getByLabel('2FA secret')
    .fill('otpauth://totp/GitHub:jq?secret=JBSWY3DPEHPK3PXP&issuer=GitHub')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'GitHub', level: 1 }).waitFor()
  await expect(page.getByText('2FA code')).toBeVisible()
  await shot(page, 's5-login-2fa')
  await expectAccessible(page, 'login detail with 2FA')

  await page.getByRole('button', { name: 'Copy username', exact: true }).first().click()
  await expect.poll(() => clip(app)).toBe('jq@example.dev')
  await page.getByRole('button', { name: 'Copy password', exact: true }).first().click()
  await expect.poll(() => clip(app)).toBe(generated)
  await page.getByRole('button', { name: 'Copy 2FA code', exact: true }).first().click()
  await expect
    .poll(async () => {
      const got = await clip(app)
      const now = Date.now()
      return [totp('JBSWY3DPEHPK3PXP', now), totp('JBSWY3DPEHPK3PXP', now - 30_000)].includes(got)
    })
    .toBe(true)

  // The TOTP secret never reaches the renderer.
  const html = await page.content()
  expect(html).not.toContain('JBSWY3DPEHPK3PXP')
  await app.close()
})
