import { defineConfig } from 'vitest/config'

// Performance budgets (PRD AC-4 and the Observability budgets) run alone, one file at a time,
// so other suites never compete for the CPU they measure.
export default defineConfig({
  test: {
    include: ['perf/**/*.bench.ts'],
    environment: 'node',
    fileParallelism: false,
    silent: false,
  },
})
