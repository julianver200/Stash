import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  testMatch: '**/*.spec.ts',
  // netlog.spec runs only when named (pnpm test:e2e:netlog); no env prefix, which cmd.exe can't parse.
  testIgnore: process.argv.some((a) => a.includes('netlog.spec')) ? [] : ['**/netlog.spec.ts'],
  workers: 1,
  timeout: 60_000,
  reporter: 'list',
})
