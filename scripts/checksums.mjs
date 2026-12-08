// Writes SHA256SUMS for the release artifacts in a folder, in `sha256sum -c` format.
// Users verify a download with `sha256sum -c SHA256SUMS --ignore-missing`.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ARTIFACT = /\.(AppImage|deb|dmg|zip|exe)$/

const dir = process.argv[2] ?? 'dist'
const files = readdirSync(dir)
  .filter((f) => ARTIFACT.test(f) && statSync(join(dir, f)).isFile())
  .sort()
if (files.length === 0) {
  console.error(`No release artifacts in ${dir}`)
  process.exit(1)
}
const lines = files.map(
  (f) =>
    `${createHash('sha256')
      .update(readFileSync(join(dir, f)))
      .digest('hex')}  ${f}`,
)
writeFileSync(join(dir, 'SHA256SUMS'), lines.join('\n') + '\n')
console.log(lines.join('\n'))
