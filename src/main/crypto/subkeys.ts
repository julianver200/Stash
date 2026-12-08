// HKDF subkeys (ADR 0003 section 4). The DEK only wraps and derives; it never seals items itself.
import { hkdfSync } from 'node:crypto'
import { assertLength } from './errors'

export interface Subkeys {
  meta: Buffer
  secret: Buffer
  header: Buffer
}

function derive(dek: Buffer, vaultId: Buffer, info: string): Buffer {
  const out = Buffer.alloc(32)
  const ab = new Uint8Array(hkdfSync('sha256', dek, vaultId, info, 32))
  out.set(ab)
  ab.fill(0)
  return out
}

export function subkeys(dek: Buffer, vaultId: Buffer): Subkeys {
  assertLength(dek, 32, 'DEK')
  assertLength(vaultId, 16, 'vault_id')
  return {
    meta: derive(dek, vaultId, 'stash/v1/item-meta'),
    secret: derive(dek, vaultId, 'stash/v1/item-secret'),
    header: derive(dek, vaultId, 'stash/v1/header-mac'),
  }
}

export function zeroSubkeys(k: Subkeys): void {
  k.meta.fill(0)
  k.secret.fill(0)
  k.header.fill(0)
}
