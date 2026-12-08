import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const MAIN = resolve('out/main/index.js')

export interface Launched {
  app: ElectronApplication
  userData: string
  relaunch: () => Promise<ElectronApplication>
}

/** Launches the built app with a throwaway userData directory. */
export async function launch(extraArgs: string[] = [], dir?: string): Promise<Launched> {
  const userData = dir ?? mkdtempSync(join(tmpdir(), 'stash-e2e-'))
  const start = () =>
    electron.launch({
      args: [MAIN, `--user-data-dir=${userData}`, ...extraArgs],
      env: { ...process.env, STASH_E2E: '1' },
    })
  return { app: await start(), userData, relaunch: start }
}

export const RUNTIME_BUNDLE = resolve('out/e2e-runtime/entry.cjs')
export const ROOT = resolve('.')
