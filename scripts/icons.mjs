// Rasterises the tray silhouette (resources/tray-template.svg) into PNGs with no external tools:
// the SVG is two 180-degree symmetric interlocking jaws (small-size 32x32 grid), evaluated
// directly here, 8x8 supersampled. Writes trayTemplate.png / @2x (black; macOS tints it) and
// tray-dark / tray-light at 16, 24, 32 (and @2x). Run: pnpm icons
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const INK = { template: [0, 0, 0], dark: [0x0f, 0x17, 0x2a], light: [0xe2, 0xe8, 0xf0] } // DESIGN.md ink

function inRoundedBox(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.min(Math.max(x, x0 + r), x1 - r)
  const cy = Math.min(Math.max(y, y0 + r), y1 - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

/** Upper-left jaw coverage in the 32x32 SVG space, mirroring tray-template.svg exactly. */
function insideJaw1(x, y) {
  // Top bar (3..29, 3..7.5) with 3.75 top-left/top-right corners and 0.75 bottom-right exit tip
  const topLeft = inRoundedBox(x, y, 3, 3, 14, 14, 3.75) && y <= 7.5
  const topRight =
    x >= 6.75 &&
    x <= 29 &&
    y >= 3 &&
    y <= 7.5 &&
    (x <= 25.25 || y >= 6.75
      ? x <= 28.25 || y <= 6.75 || (x - 28.25) ** 2 + (y - 6.75) ** 2 <= 0.75 ** 2
      : (x - 25.25) ** 2 + (y - 6.75) ** 2 <= 3.75 ** 2)
  // Left spine (3..7.5, 6.75..21) + lower tongue (3..21, 17.75..21)
  const leftSpine =
    x >= 3 &&
    x <= 7.5 &&
    y >= 6.75 &&
    y <= 21 &&
    (x >= 4 || y <= 20 || (x - 4) ** 2 + (y - 20) ** 2 <= 1)
  const lowerTongue = inRoundedBox(x, y, 3, 17.75, 21, 21, 1)
  // Two r=1 concave inner fillets at (8.5, 8.5) and (8.5, 16.75)
  const topFillet =
    x >= 7.5 && x <= 8.5 && y >= 7.5 && y <= 8.5 && (x - 8.5) ** 2 + (y - 8.5) ** 2 >= 1
  const botFillet =
    x >= 7.5 && x <= 8.5 && y >= 16.75 && y <= 17.75 && (x - 8.5) ** 2 + (y - 16.75) ** 2 >= 1
  return topLeft || topRight || leftSpine || lowerTongue || topFillet || botFillet
}

/** Coverage test in the SVG's 32x32 user space. */
function inside(x, y) {
  return insideJaw1(x, y) || insideJaw1(32 - x, 32 - y)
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
