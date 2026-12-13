// Export and import (PRD AC-24, AC-41; ADR 0003 section 9). An export is a standalone vault file
// (vault_kind 2) with its own vault_id, DEK, and calibrated export password, and no recovery
// fields. Import opens it as untrusted, unlocks it with that password, checks its header MAC,
// and hands back plaintext items for the live vault to re-encrypt.
import { randomBytes } from 'node:crypto'
import { existsSync, renameSync, rmSync, statSync } from 'node:fs'
import { newDek, unwrapDek, wrapDek } from '../crypto/dek'
import { encodeH, type Header } from '../crypto/header'
import { openItem, sealItem } from '../crypto/item'
import { deriveKek, type KdfParams } from '../crypto/kdf'
import { subkeys, zeroSubkeys } from '../crypto/subkeys'
import { DbError } from './errors'
import { openVault, type VaultHandle } from './open'
import {
  checkHeaderMac,
  closeVault,
  createVault,
  putItem,
  readAllMeta,
  readSecret,
  transaction,
} from './repo'
import { FORMAT_VERSION, MAX_IMPORT_BYTES } from './schema'

export interface PlainItem {
  id: Buffer
  meta: Buffer
  secret: Buffer
}

/** Writes items (plaintext payloads) into a new export file at dest, sealed under the export key. */
export async function writeExport(
  items: PlainItem[],
  password: string,
  dest: string,
  params: KdfParams,
): Promise<void> {
  const dek = newDek()
  const kek = await deriveKek(password, params)
  const header: Header = {
    formatVersion: FORMAT_VERSION,
    vaultKind: 2,
    vaultId: randomBytes(16),
    kdfAlg: params.alg,
    kdfMKib: params.mKib,
    kdfT: params.t,
    kdfP: params.p,
    kdfSalt: params.salt,
    dekWrap: Buffer.alloc(60),
    recoveryPk: null,
    recoveryEnc: null,
    recoveryCt: null,
    sealCount: 0,
  }
  const tmp = `${dest}.${process.pid}.tmp`
  rmSync(tmp, { force: true })
  let h: VaultHandle | null = null
  const k = subkeys(dek, header.vaultId)
  try {
    header.dekWrap = wrapDek(kek, encodeH(header), dek)
    h = createVault(tmp, header, dek)
    const hh = h
    transaction(hh, () => {
      for (const it of items) {
        putItem(
          hh,
          it.id,
          sealItem(k.meta, header.vaultId, it.id, 'meta', it.meta),
          sealItem(k.secret, header.vaultId, it.id, 'secret', it.secret),
          2,
        )
      }
    })
    closeVault(h)
    h = null
    if (existsSync(dest)) rmSync(dest, { force: true })
    renameSync(tmp, dest)
  } catch (e) {
    if (h) closeVault(h)
    rmSync(tmp, { force: true })
    throw e instanceof DbError ? e : new DbError('IO')
  } finally {
    kek.fill(0)
    dek.fill(0)
    zeroSubkeys(k)
  }
}

/** Untrusted open of an export (size first, then the ADR 0003 section 7 checks). */
export function openExport(path: string): VaultHandle {
  let size: number
  try {
    size = statSync(path).size
  } catch {
    throw new DbError('IO')
  }
  if (size > MAX_IMPORT_BYTES) throw new DbError('FILE_TOO_LARGE')
  return openVault(path, 'import')
}

/** Unlocks an opened export and returns its items as plaintext; damaged rows are counted. */
export async function readExport(
  h: VaultHandle,
  password: string,
): Promise<{ items: PlainItem[]; damaged: number }> {
  const hd = h.header
  const kek = await deriveKek(password, {
    alg: hd.kdfAlg,
    mKib: hd.kdfMKib,
    t: hd.kdfT,
    p: hd.kdfP,
    salt: hd.kdfSalt,
  })
  let dek: Buffer | null = null
  try {
    // A failed unwrap is a wrong export password (CryptoError WRONG_PASSWORD), never corruption.
    dek = unwrapDek(kek, encodeH(hd), hd.dekWrap)
    checkHeaderMac(h, dek)
    const k = subkeys(dek, hd.vaultId)
    const items: PlainItem[] = []
    let damaged = 0
    try {
      for (const row of readAllMeta(h)) {
        try {
          const meta = openItem(k.meta, hd.vaultId, row.id, 'meta', row.meta)
          const secret = openItem(k.secret, hd.vaultId, row.id, 'secret', readSecret(h, row.id))
          items.push({ id: row.id, meta, secret })
        } catch {
          damaged++
        }
      }
    } finally {
      zeroSubkeys(k)
    }
    return { items, damaged }
  } finally {
    kek.fill(0)
    dek?.fill(0)
  }
}
