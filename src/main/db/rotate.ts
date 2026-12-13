// DEK rotation (ADR 0003 section 6; ADR 0002 credential events): every item is re-sealed under
// the new DEK's subkeys with fresh nonces, and the whole header is replaced, in ONE transaction.
// A crash rolls back to the old vault through the DELETE journal.
import type { Header } from '../crypto/header'
import { headerMac } from '../crypto/header'
import { openItem, sealItem } from '../crypto/item'
import { subkeys, zeroSubkeys } from '../crypto/subkeys'
import { DbError } from './errors'
import type { VaultHandle } from './open'
import { transaction } from './repo'
import { SUPPORTED_VERSION } from './schema'

/**
 * Rewrites h under newDek with newHeader (its dekWrap and recovery fields already sealed to the
 * new DEK). An item that fails to open under the old keys is copied as-is and stays damaged.
 * `hook` exists for the atomicity test only.
 */
export function rewriteAll(
  h: VaultHandle,
  oldDek: Buffer,
  newDek: Buffer,
  newHeader: Header,
  hook?: () => void,
): void {
  if (h.mode !== 'rw') throw new DbError('WRONG_STATE')
  if (
    !Number.isSafeInteger(newHeader.formatVersion) ||
    newHeader.formatVersion < 1 ||
    newHeader.formatVersion > SUPPORTED_VERSION
  ) {
    throw new DbError('IO')
  }
  const vid = h.header.vaultId
  const oldK = subkeys(oldDek, vid)
  const newK = subkeys(newDek, newHeader.vaultId)
  try {
    transaction(h, () => {
      const rows = h.db.prepare('SELECT id, meta, secret FROM items').all() as {
        id: Buffer
        meta: Buffer
        secret: Buffer
      }[]
      const update = h.db.prepare('UPDATE items SET meta = ?, secret = ? WHERE id = ?')
      let seals = 0
      for (const r of rows) {
        let meta = r.meta
        let secret = r.secret
        try {
          const m = openItem(oldK.meta, vid, r.id, 'meta', r.meta)
          const s = openItem(oldK.secret, vid, r.id, 'secret', r.secret)
          meta = sealItem(newK.meta, newHeader.vaultId, r.id, 'meta', m)
          secret = sealItem(newK.secret, newHeader.vaultId, r.id, 'secret', s)
          m.fill(0)
          s.fill(0)
          seals += 2
        } catch {
          // A damaged row cannot be re-sealed; it is kept and stays damaged.
        }
        update.run(meta, secret, r.id)
        hook?.()
      }
      const next: Header = { ...newHeader, sealCount: seals }
      const mac = headerMac(newK.header, next)
      h.db
        .prepare(
          `UPDATE vault_meta SET format_version = ?, kdf_alg = ?, kdf_m_kib = ?, kdf_t = ?, kdf_p = ?,
             kdf_salt = ?, dek_wrap = ?, recovery_pk = ?, recovery_enc = ?, recovery_ct = ?,
             seal_count = ?, header_mac = ? WHERE singleton = 1`,
        )
        .run(
          next.formatVersion,
          next.kdfAlg,
          next.kdfMKib,
          next.kdfT,
          next.kdfP,
          next.kdfSalt,
          next.dekWrap,
          next.recoveryPk,
          next.recoveryEnc,
          next.recoveryCt,
          next.sealCount,
          mac,
        )
      h.db.pragma(`user_version = ${next.formatVersion}`)
      h.header = next
      h.mac = mac
    })
    const kHeader = Buffer.alloc(32)
    newK.header.copy(kHeader)
    h.kHeader?.fill(0)
    h.kHeader = kHeader
  } finally {
    zeroSubkeys(oldK)
    zeroSubkeys(newK)
  }
}
