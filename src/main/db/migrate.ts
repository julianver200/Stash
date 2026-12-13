// Format migration runner (ADR 0004, ADR 0006, AC-80, AC-81): ordered vN -> vN+1 steps
// collapsed into a single transaction so v1 -> v3 never writes an intermediate v2 file to disk.
import { timingSafeEqual } from 'node:crypto'
import { wrapDek } from '../crypto/dek'
import { assertLength } from '../crypto/errors'
import { encodeH, headerMac, type Header } from '../crypto/header'
import { sealDekToRecovery } from '../crypto/hpke'
import { subkeys, zeroSubkeys } from '../crypto/subkeys'
import { copiesOf } from './backup'
import { DbError } from './errors'
import { openVault, type VaultHandle } from './open'
import { checkHeaderMac, closeVault, transaction } from './repo'
import { FORMAT_VERSION, SUPPORTED_VERSION } from './schema'

export interface MigrationKeys {
  kek: Buffer
  dek: Buffer
}

interface MigrationStep {
  from: number
  to: number
  headerOnly: true
}

const STEPS: readonly MigrationStep[] = [
  { from: 1, to: 2, headerOnly: true },
  { from: 2, to: 3, headerOnly: true },
]

function planSteps(from: number, to: number): MigrationStep[] {
  const plan: MigrationStep[] = []
  let v = from
  while (v < to) {
    const step = STEPS.find((s) => s.from === v)
    if (!step) throw new DbError('IO')
    plan.push(step)
    v = step.to
  }
  if (v !== to) throw new DbError('IO')
  return plan
}

/**
 * Migrates an open, MAC-verified read-write vault handle up to `toVersion` in ONE SQLite
 * transaction. Both v1 -> v2 and v2 -> v3 are header-only: H is rewritten with format_version =
 * toVersion, DEK is re-wrapped under kek with AAD PAE("stash/v1/dek-wrap", H_to), recovery fields
 * (when recoveryPk is present) are re-sealed to recoveryPk with AAD PAE("stash/v1/recovery", H_to),
 * and header_mac + PRAGMA user_version are updated atomically. `hook` is for atomicity tests only.
 */
export function migrate(
  h: VaultHandle,
  keys: MigrationKeys,
  toVersion: number = FORMAT_VERSION,
  hook?: () => void,
): void {
  if (h.mode !== 'rw' || !h.kHeader) throw new DbError('WRONG_STATE')
  const from = h.header.formatVersion
  if (from === toVersion) return
  if (from > toVersion || !Number.isSafeInteger(toVersion) || toVersion > SUPPORTED_VERSION) {
    throw new DbError('IO')
  }
  const steps = planSteps(from, toVersion)
  if (!steps.every((s) => s.headerOnly)) throw new DbError('IO')

  assertLength(keys.kek, 32, 'KEK')
  const k = subkeys(keys.dek, h.header.vaultId)
  try {
    if (!timingSafeEqual(k.header, h.kHeader)) throw new DbError('CORRUPT_VAULT')
  } finally {
    zeroSubkeys(k)
  }

  const kHeader = h.kHeader
  transaction(h, () => {
    const next: Header = { ...h.header, formatVersion: toVersion }
    const H = encodeH(next)
    next.dekWrap = wrapDek(keys.kek, H, keys.dek)
    if (next.recoveryPk) {
      const sealed = sealDekToRecovery(next.recoveryPk, H, keys.dek)
      next.recoveryEnc = sealed.enc
      next.recoveryCt = sealed.ct
    }
    const mac = headerMac(kHeader, next)
    h.db
      .prepare(
        `UPDATE vault_meta SET format_version = ?, dek_wrap = ?, recovery_enc = ?,
           recovery_ct = ?, header_mac = ? WHERE singleton = 1`,
      )
      .run(next.formatVersion, next.dekWrap, next.recoveryEnc, next.recoveryCt, mac)
    h.db.pragma(`user_version = ${next.formatVersion}`)
    hook?.()
    h.header = next
    h.mac = mac
  })
}

/**
 * ADR 0004 section 3 step 3: upgrades eligible kept backups and restore safety copies in `dir`
 * using the live migrated header's dek_wrap and recovery fields, recomputing each copy's
 * header_mac over its own seal_count. Never touches pre-upgrade copies or deletes files; transient
 * errors leave copies untouched for the next unlock.
 */
export function upgradeEligibleCopies(
  dir: string,
  liveV1Header: Header,
  targetHeader: Header,
  dek: Buffer,
): void {
  if (
    !Number.isSafeInteger(targetHeader.formatVersion) ||
    targetHeader.formatVersion < 1 ||
    targetHeader.formatVersion > SUPPORTED_VERSION
  ) {
    return
  }
  const expectedOldH = encodeH(liveV1Header)
  const expectedTargetH = encodeH(targetHeader)
  let paths: string[]
  try {
    paths = copiesOf(dir)
  } catch {
    return
  }
  for (const path of paths) {
    let copy: VaultHandle | null = null
    try {
      copy = openVault(path, 'rw')
    } catch {
      continue
    }
    try {
      if (copy.header.formatVersion >= targetHeader.formatVersion) continue
      checkHeaderMac(copy, dek)
      const copyAsOld = encodeH({ ...copy.header, formatVersion: liveV1Header.formatVersion })
      const copyAsTarget = encodeH({ ...copy.header, formatVersion: targetHeader.formatVersion })
      if (!copyAsOld.equals(expectedOldH) || !copyAsTarget.equals(expectedTargetH)) continue
      const kHeader = copy.kHeader!
      const next: Header = {
        ...copy.header,
        formatVersion: targetHeader.formatVersion,
        dekWrap: targetHeader.dekWrap,
        recoveryPk: targetHeader.recoveryPk,
        recoveryEnc: targetHeader.recoveryEnc,
        recoveryCt: targetHeader.recoveryCt,
      }
      const mac = headerMac(kHeader, next)
      transaction(copy, () => {
        copy!.db
          .prepare(
            `UPDATE vault_meta SET format_version = ?, dek_wrap = ?, recovery_pk = ?,
               recovery_enc = ?, recovery_ct = ?, header_mac = ? WHERE singleton = 1`,
          )
          .run(
            next.formatVersion,
            next.dekWrap,
            next.recoveryPk,
            next.recoveryEnc,
            next.recoveryCt,
            mac,
          )
        copy!.db.pragma(`user_version = ${next.formatVersion}`)
        copy!.header = next
        copy!.mac = mac
      })
    } catch {
      // Ineligible or transient error: leave copy untouched for the next unlock or credential event.
    } finally {
      if (copy) closeVault(copy)
    }
  }
}
