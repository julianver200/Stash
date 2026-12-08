// PASETO pre-authentication encoding (ADR 0003 section 3).

const MAX_U64 = 2n ** 64n - 1n

/** Unsigned 64-bit little-endian integer. */
export function le64(n: number | bigint): Buffer {
  if (typeof n === 'number' && !Number.isSafeInteger(n))
    throw new RangeError('le64: not a safe integer')
  const v = BigInt(n)
  if (v < 0n || v > MAX_U64) throw new RangeError('le64: out of range')
  const out = Buffer.alloc(8)
  out.writeBigUInt64LE(v)
  return out
}

/** PAE(p1..pn) = LE64(n) || LE64(len(p1)) || p1 || ... || LE64(len(pn)) || pn. Strings are UTF-8. */
export function pae(...pieces: (Buffer | string)[]): Buffer {
  const parts: Buffer[] = [le64(pieces.length)]
  for (const p of pieces) {
    const b = typeof p === 'string' ? Buffer.from(p, 'utf8') : p
    parts.push(le64(b.length), b)
  }
  return Buffer.concat(parts)
}
