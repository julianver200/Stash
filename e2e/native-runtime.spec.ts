import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { launch } from './helpers'

test('better-sqlite3 and @node-rs/argon2 load inside Electron main', async () => {
  const { app } = await launch()
  const root = resolve('.')
  const result = await app.evaluate(async (_electron, root) => {
    const { createRequire } = process.getBuiltinModule('node:module')
    const req = createRequire(`${root}/package.json`)
    const Database = req('better-sqlite3')
    const db = new Database(':memory:')
    const row = db.prepare('select 1 as one').get()
    db.close()
    const argon2 = req('@node-rs/argon2')
    return { row, electron: process.versions.electron, hashRaw: typeof argon2.hashRaw }
  }, root)
  expect(result).toEqual({ row: { one: 1 }, electron: '45.5.0', hashRaw: 'function' })
  await app.close()
})
