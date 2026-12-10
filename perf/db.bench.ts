import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openItem, sealItem } from '../src/main/crypto/item'
import { subkeys, zeroSubkeys } from '../src/main/crypto/subkeys'
import { makeVault } from '../src/main/db/fixtures/build'
import { openVault } from '../src/main/db/open'
import { checkHeaderMac, closeVault, putItem, readAllMeta } from '../src/main/db/repo'
import { rewriteAll } from '../src/main/db/rotate'

// docs/technical/database.md, Observability: the four budgets at 5,000 items.
const N = 5000

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!

function time(fn: () => void): number {
  const s = performance.now()
  fn()
  return performance.now() - s
}

/** A vault of N items with realistic blob sizes (meta ~200 B, secret ~600 B before padding). */
function seeded() {
  const v = makeVault()
  const h = openVault(v.path, 'rw')
  checkHeaderMac(h, v.dek)
  const k = subkeys(v.dek, v.header.vaultId)
  const rows = h.db.prepare('INSERT INTO items (id, meta, secret) VALUES (?, ?, ?)')
  h.db.transaction(() => {
    for (let i = 0; i < N; i++) {
      const id = randomBytes(16)
      const meta = sealItem(k.meta, v.header.vaultId, id, 'meta', randomBytes(200))
      const secret = sealItem(k.secret, v.header.vaultId, id, 'secret', randomBytes(600))
      rows.run(id, meta, secret)
    }
  })()
  return { ...v, h, k }
}

describe('database budgets at 5,000 items', () => {
  let v: ReturnType<typeof seeded>
  beforeAll(() => {
    v = seeded()
  })
  afterAll(() => {
    zeroSubkeys(v.k)
    if (v.h.db.open) closeVault(v.h)
    rmSync(dirname(v.path), { recursive: true, force: true })
  })

  it('reads all metadata within 50 ms', () => {
    readAllMeta(v.h) // warm up
    const ms = median(Array.from({ length: 7 }, () => time(() => readAllMeta(v.h))))
    console.info(`read all metadata: median ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(50)
  })

  it('decrypts 5,000 metadata blobs within 200 ms', () => {
    const rows = readAllMeta(v.h)
    const run = () => {
      for (const r of rows) openItem(v.k.meta, v.header.vaultId, r.id, 'meta', r.meta).fill(0)
    }
    run() // warm up
    const ms = median(Array.from({ length: 5 }, () => time(run)))
    console.info(`decrypt ${rows.length} blobs: median ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(200)
  })

  it('writes one item within 25 ms (median, DELETE journal, synchronous=FULL)', () => {
    const vid = v.header.vaultId
    const times = Array.from({ length: 21 }, () => {
      const id = randomBytes(16)
      const meta = sealItem(v.k.meta, vid, id, 'meta', randomBytes(200))
      const secret = sealItem(v.k.secret, vid, id, 'secret', randomBytes(600))
      return time(() => putItem(v.h, id, meta, secret, 2))
    })
    const ms = median(times)
    console.info(`single-item write: median ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(25)
  })

  it('rewrites the vault under a new DEK within 1 s, excluding Argon2id', () => {
    // Median of three rotations, each from the DEK the previous one installed.
    let dek = v.dek
    const ms = median(
      Array.from({ length: 3 }, () => {
        const next = randomBytes(32)
        const newHeader = { ...v.h.header, dekWrap: randomBytes(60), sealCount: 0 }
        const t = time(() => rewriteAll(v.h, dek, next, newHeader))
        dek = next
        return t
      }),
    )
    console.info(`rotation rewrite: median ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(1000) // owner, 2026-12-11: 10,000 opens + 10,000 seals
  })
})
