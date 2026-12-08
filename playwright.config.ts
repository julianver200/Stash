import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  testMatch: '**/*.spec.ts',
  testIgnore: process.env.STASH_NETLOG ? [] : ['**/netlog.spec.ts'],
  workers: 1,
  timeout: 60_000,
  reporter: 'list',
})
