import { build } from 'vite'

/** Builds the test-only crypto bundle that e2e specs load inside Electron main. */
export default async function globalSetup(): Promise<void> {
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      ssr: 'e2e/runtime/entry.ts',
      outDir: 'out/e2e-runtime',
      emptyOutDir: true,
      target: 'node22',
      rollupOptions: {
        external: ['@node-rs/argon2', 'better-sqlite3', /^node:/],
        output: { format: 'cjs', entryFileNames: 'entry.cjs' },
      },
    },
  })
}
