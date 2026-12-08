import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { launch } from './helpers'

// docs/technical/ipc.md Proof: a frame on another origin calling a channel gets no reply.
test('a frame outside app://stash gets no reply from any channel', async () => {
  const { app } = await launch()
  await app.firstWindow()
  const preload = resolve('out/preload/index.cjs')
  const result = await app.evaluate(async ({ BrowserWindow }, preload) => {
    const w = new BrowserWindow({
      show: false,
      webPreferences: { preload, sandbox: true, contextIsolation: true, partition: 'stash' },
    })
    await w.loadURL('data:text/html,<p>foreign</p>')
    const r = await w.webContents.executeJavaScript(`
      Promise.race([
        window.stashApi.vaultStatus({}).then(() => 'replied'),
        new Promise((r) => setTimeout(() => r('no reply'), 1500)),
      ])`)
    w.destroy()
    return r
  }, preload)
  expect(result).toBe('no reply')
  await app.close()
})
