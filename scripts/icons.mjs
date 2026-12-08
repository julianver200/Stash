// Rasterises the tray silhouette (resources/tray-template.svg) into PNGs with no external tools:
// the SVG is a rounded square masked by a rotated band (with three stripes kept) and a circle, so
// its geometry is evaluated directly here, 8x8 supersampled. Writes trayTemplate.png / @2x
// (black; macOS tints it) and tray-dark / tray-light at 16, 24, 32 (and @2x). Run: pnpm icons
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const INK = { template: [0, 0, 0], dark: [0x0f, 0x17, 0x2a], light: [0xe2, 0xe8, 0xf0] } // DESIGN.md ink

/** Coverage test in the SVG's 32x32 user space, mirroring its mask. */
function inside(x, y) {
  // rounded rect 32x32, rx 7
  const r = 7
  const cx = Math.min(Math.max(x, r), 32 - r)
  const cy = Math.min(Math.max(y, r), 32 - r)
  if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return false
  if ((x - 23) ** 2 + (y - 9) ** 2 <= 16) return false // circle cut
  // band in the frame of rotate(-30 16 16): map the point back by +30 degrees
  const a = (30 * Math.PI) / 180
  const dx = x - 16
  const dy = y - 16
  const bx = 16 + dx * Math.cos(a) - dy * Math.sin(a)
  const by = 16 + dx * Math.sin(a) + dy * Math.cos(a)
  if (by >= 17.5 && by <= 24.5) {
    const kept = [5, 14.75, 24.5].some((s) => bx >= s && bx <= s + 2.5)
    if (!kept) return false
  }
  return true
}

function crc32(buf) {
  let c
  const table = []
  for (let n = 0; n < 256; n++) {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  let crc = 0xffffffff
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

function png(size, [r, g, b]) {
  const ss = 8
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0
    for (let px = 0; px < size; px++) {
      let hit = 0
      for (let sy = 0; sy < ss; sy++)
        for (let sx = 0; sx < ss; sx++) {
          const x = ((px + (sx + 0.5) / ss) * 32) / size
          const y = ((py + (sy + 0.5) / ss) * 32) / size
          if (inside(x, y)) hit++
        }
      const o = py * (size * 4 + 1) + 1 + px * 4
      raw[o] = r
      raw[o + 1] = g
      raw[o + 2] = b
      raw[o + 3] = Math.round((hit / (ss * ss)) * 255)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const out = (name, buf) => writeFileSync(new URL(`../resources/${name}`, import.meta.url), buf)
out('trayTemplate.png', png(16, INK.template))
out('trayTemplate@2x.png', png(32, INK.template))
for (const size of [16, 24, 32]) {
  for (const tone of ['dark', 'light']) {
    out(`tray-${tone}-${size}.png`, png(size, INK[tone]))
    out(`tray-${tone}-${size}@2x.png`, png(size * 2, INK[tone]))
  }
}
console.log('tray icons written')
