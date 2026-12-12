import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import { CSP, cspMetaTag, devCsp } from './src/main/csp'

/** Injects the CSP meta tag: the exact production policy in a build, a dev policy under `pnpm dev`. */
function cspMeta(): Plugin {
  let serve = false
  let origin = 'http://localhost:5173'
  return {
    name: 'stash-csp-meta',
    configResolved(c) {
      serve = c.command === 'serve'
      origin = `http://localhost:${c.server.port ?? 5173}`
    },
    transformIndexHtml(html) {
      const tag = cspMetaTag(serve ? devCsp(origin) : CSP)
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    ${tag}`)
    },
  }
}

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        external: ['better-sqlite3', '@node-rs/argon2'],
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer/src'),
        // Radix's scroll lock injects <style> tags, which the CSP blocks; use the CSSOM version instead.
        'react-style-singleton': resolve('src/renderer/src/lib/style-singleton.ts'),
      },
    },
    plugins: [react(), tailwindcss(), cspMeta()],
    // Bundle fonts and images as files: the CSP allows fonts only from 'self' (no data:). electron-vite
    // leaves output unminified by default; minified, the renderer parses well under half the JavaScript on each launch.
    build: { assetsInlineLimit: 0, minify: true },
  },
})
