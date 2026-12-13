// VaultService and the session state machine (ARCHITECTURE.md section 5):
// UNINIT -> LOCKED <-> UNLOCKING -> UNLOCKED -> LOCKED. It holds the DEK and the open file.
import { randomBytes, randomInt, randomUUID as randomUUIDv4, timingSafeEqual } from 'node:crypto'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { LockReason, State, VaultStatus } from '../../shared/ipc/channels'
import type { Meta } from '../../shared/ipc/meta'
import { CryptoError } from '../crypto/errors'
import { encodeH, type Header } from '../crypto/header'
import { calibrateKdf, deriveKek, type KdfParams } from '../crypto/kdf'
import { newDek, unwrapDek, wrapDek } from '../crypto/dek'
import { hpkeDeriveKeyPair, openDekWithRecovery, sealDekToRecovery } from '../crypto/hpke'
import { checkRecoveryFields } from '../crypto/recovery-fields'
import {
  backupVerified,
  deletePreUpgradeBackups,
  listBackups,
  needsDailyBackup,
  restoreBackup,
  rotateBackups,
  sweepPreUpgradeBackups,
  takeBackup,
  takePreUpgradeBackup,
  type BackupTarget,
} from '../db/backup'
import { migrate, upgradeEligibleCopies } from '../db/migrate'
import { FORMAT_VERSION } from '../db/schema'
import { rewriteAll } from '../db/rotate'
import { openExport, readExport, writeExport } from '../db/export'
import { encodeRecoveryCode, newRecoveryCode, recoveryGroups } from '../crypto/recovery-code'
import { DbError } from '../db/errors'
import { openVault, type VaultHandle } from '../db/open'
import { checkHeaderMac, closeVault, createVault } from '../db/repo'
import { AppError } from '../ipc/gateway'
import { ItemStore } from '../vault/store'
import { Backoff } from './backoff'
import { PasswordAudit } from './password-audit'

const PENDING_MS = 10 * 60 * 1000

interface PendingCreate {
  /** create: first run. regenerate: a new code while unlocked. recover: after a recovery unlock. */
  kind: 'create' | 'regenerate' | 'recover'
  /** recover only: the vault opened with the recovery code, and its current DEK. */
  handle?: VaultHandle
  oldDek?: Buffer
  header: Header
  dek: Buffer
  /** Only the two groups to be re-typed are kept, never the whole code. */
  expect: Map<number, string>
  expires: number
  timer: NodeJS.Timeout
}

export interface VaultServiceOptions {
  path: string
  now?: () => number
  calibrate?: () => Promise<KdfParams>
  onLocked?: (reason: LockReason, wasUnlocked: boolean) => void
  onHealthUpdated?: () => void
}

/** Crockford reading for typed groups: case-insensitive, O as 0, I and L as 1. */
const normalizeGroup = (v: string) => v.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1')

/** Maps a storage or crypto failure onto the IPC code list; anything unexpected is IO. */
function asAppError(e: unknown): AppError {
  if (e instanceof AppError) return e
  if (e instanceof CryptoError) return new AppError(e.code)
  if (e instanceof DbError) {
    return e.code === 'EXISTS' || e.code === 'FULL' ? new AppError('IO') : new AppError(e.code)
  }
  return new AppError('IO')
}

export class VaultService {
  private readonly path: string
  private readonly now: () => number
  private readonly calibrate: () => Promise<KdfParams>
  private readonly onLocked: (reason: LockReason, wasUnlocked: boolean) => void
  private readonly onHealthUpdated: () => void
  private readonly backoff: Backoff
  private readonly audit = new PasswordAudit()
  private busy = false
  private handle: VaultHandle | null = null
  private dek: Buffer | null = null
  private itemStore: ItemStore | null = null
  private pending: PendingCreate | null = null
  private lastLock: VaultStatus['lastLock'] = null
  private editorDirty = false
  /** Bumped by every lock; an await that sees it change abandons its work (Stage 2 review). */
  private epoch = 0
  private closeVaultImpl: (h: VaultHandle) => void = closeVault
  /** Set when the vault file failed its open checks: backups may be listed and restored while locked. */
  private damaged = false
  private readonly imports = new Map<string, { h: VaultHandle; expires: number }>()
  private readonly importBackoff: Backoff

  constructor(o: VaultServiceOptions) {
    this.path = o.path
    this.now = o.now ?? Date.now
    this.calibrate = o.calibrate ?? (() => calibrateKdf())
    this.onLocked = o.onLocked ?? (() => {})
    this.onHealthUpdated = o.onHealthUpdated ?? (() => {})
    this.backoff = new Backoff(this.now)
    this.importBackoff = new Backoff(this.now)
  }

  state(): State {
    if (this.busy) return 'UNLOCKING'
    if (this.handle && this.dek) return 'UNLOCKED'
    return existsSync(this.path) ? 'LOCKED' : 'UNINIT'
  }

  status(): VaultStatus {
    return {
      state: this.state(),
      hasRecovery: existsSync(this.path),
      backoffSeconds: this.backoff.secondsLeft(),
      lastLock: this.lastLock,
    }
  }

  setEditorDirty(dirty: boolean): void {
    this.editorDirty = dirty
  }

  isEditorDirty(): boolean {
    return this.editorDirty
  }

  /** First run (ADR 0002 table, "Vault created"). Nothing is written until confirmRecovery. */
  async create(password: string): Promise<{ groups: string[]; confirm: [number, number] }> {
    if (this.state() !== 'UNINIT') throw new AppError('WRONG_STATE')
    this.dropPending()
    this.busy = true
    const epoch = this.epoch
    let kek: Buffer | null = null
    let code: Buffer | null = null
    let dek: Buffer | null = null
    try {
      const params = await this.calibrate()
      this.assertEpoch(epoch)
      dek = newDek()
      kek = await deriveKek(password, params)
      this.assertEpoch(epoch)
      code = newRecoveryCode()
      const header: Header = {
        formatVersion: FORMAT_VERSION,
        vaultKind: 1,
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
      const H = encodeH(header)
      header.dekWrap = wrapDek(kek, H, dek)
      const { sk, pk } = hpkeDeriveKeyPair(code)
      sk.fill(0)
      const sealed = sealDekToRecovery(pk, H, dek)
      header.recoveryPk = pk
      header.recoveryEnc = sealed.enc
      header.recoveryCt = sealed.ct
      const groups = recoveryGroups(encodeRecoveryCode(code))
      const a = randomInt(1, 15)
      let b = randomInt(1, 14)
      if (b >= a) b++
      const confirm: [number, number] = a < b ? [a, b] : [b, a]
      const timer = setTimeout(() => this.dropPending(), PENDING_MS)
      timer.unref()
      this.pending = {
        kind: 'create',
        header,
        dek,
        expect: new Map(confirm.map((i) => [i, groups[i - 1]!])),
        expires: this.now() + PENDING_MS,
        timer,
      }
      dek = null
      return { groups, confirm }
    } catch (e) {
      dek?.fill(0)
      throw asAppError(e)
    } finally {
      kek?.fill(0)
      code?.fill(0)
      this.busy = false
    }
  }

  /** Commits the pending operation once two groups of the shown code are re-typed correctly. */
  confirmRecovery(
    groups: [{ index: number; value: string }, { index: number; value: string }],
  ): void {
    const p = this.livePending()
    if (!p) throw new AppError('INVALID_INPUT')
    const ok =
      groups[0].index !== groups[1].index &&
      groups.every((g) => p.expect.get(g.index) === normalizeGroup(g.value))
    if (!ok) throw new AppError('CONFIRM_MISMATCH')
    const st = this.state()
    const want = p.kind === 'create' ? 'UNINIT' : p.kind === 'regenerate' ? 'UNLOCKED' : 'LOCKED'
    if (st !== want) throw new AppError('WRONG_STATE')
    clearTimeout(p.timer)
    this.pending = null
    let committed = true
    try {
      if (p.kind === 'create') {
        const h = createVault(this.path, p.header, p.dek)
        try {
          this.itemStore = ItemStore.open(h, p.dek)
        } catch (e) {
          this.closeVaultImpl(h) // the file exists, so the session is LOCKED, never half-open
          throw e
        }
        this.handle = h
        this.dek = p.dek
      } else if (p.kind === 'regenerate') {
        committed = this.commitRotation(this.handle!, this.dek!, p.dek, p.header)
      } else {
        // ADR 0002 "Recovery used": rotate under the new password and the new code. On a failure
        // before the commit the recovery handle is closed and the session stays LOCKED.
        committed = this.commitRotation(p.handle!, p.oldDek!, p.dek, p.header)
      }
    } catch (e) {
      p.dek.fill(0)
      p.oldDek?.fill(0)
      if (p.handle && this.handle !== p.handle) {
        try {
          this.closeVaultImpl(p.handle)
        } catch {
          // ignore
        }
      }
      throw asAppError(e)
    }
    // Committed, but the vault could not be read back: the session locked instead.
    if (!committed) throw new AppError('LOCKED')
    this.lastLock = null
    this.damaged = false
    this.backoff.reset()
    this.dailyBackup()
    if (this.itemStore) this.audit.start(this.itemStore, () => this.onHealthUpdated())
  }

  // ---- credential events (ADR 0002 table) ----

  /** AC-20: rotate the DEK under a new password; the existing recovery code keeps working. */
  async changePassword(current: string, next: string): Promise<void> {
    if (this.state() !== 'UNLOCKED' || !this.handle) throw new AppError('WRONG_STATE')
    await this.verifyPassword(current)
    this.busy = true
    const epoch = this.epoch
    let kek: Buffer | null = null
    const newDek = newDek_()
    try {
      const params = await this.calibrate()
      this.assertEpoch(epoch)
      kek = await deriveKek(next, params)
      this.assertEpoch(epoch)
      const header = this.prepareHeader(
        this.handle.header,
        params,
        kek,
        newDek,
        this.handle.header.recoveryPk,
      )
      if (!this.commitRotation(this.handle, this.dek!, newDek, header)) throw new AppError('LOCKED')
    } catch (e) {
      if (this.handle) newDek.fill(0) // after a post-commit lock the key is already gone
      throw asAppError(e)
    } finally {
      kek?.fill(0)
      this.busy = false
    }
  }

  /** AC-43: a new code, committed only after two of its groups are re-typed. */
  async regenerateRecovery(
    password: string,
  ): Promise<{ groups: string[]; confirm: [number, number] }> {
    if (this.state() !== 'UNLOCKED' || !this.handle) throw new AppError('WRONG_STATE')
    const kek = await this.verifyPassword(password)
    const code = newRecoveryCode()
    const dek = newDek_()
    try {
      const hd = this.handle.header
      const { sk, pk } = hpkeDeriveKeyPair(code)
      sk.fill(0)
      const header = this.prepareHeader(hd, kdfOf(hd), kek, dek, pk)
      return this.setPending('regenerate', header, dek, encodeRecoveryCode(code))
    } catch (e) {
      dek.fill(0)
      throw asAppError(e)
    } finally {
      kek.fill(0)
      code.fill(0)
    }
  }

  /**
   * AC-21: the recovery code opens the DEK (checksum first, then HPKE, then the header MAC); a new
   * password and a forced new code are prepared, and committed only after confirmation.
   */
  async unlockRecovery(
    code: string,
    newPassword: string,
  ): Promise<{ groups: string[]; confirm: [number, number] }> {
    if (this.state() !== 'LOCKED') throw new AppError('WRONG_STATE')
    const wait = this.backoff.secondsLeft()
    if (wait > 0) throw new AppError('BACKOFF', { seconds: wait })
    this.dropPending()
    this.busy = true
    const epoch = this.epoch
    let h: VaultHandle | null = null
    let oldDek: Buffer | null = null
    let kek: Buffer | null = null
    const dek = newDek_()
    const fresh = newRecoveryCode()
    try {
      h = openVault(this.path, 'rw')
      const hd = h.header
      checkRecoveryFields(hd.recoveryPk, hd.recoveryEnc, hd.recoveryCt)
      if (!hd.recoveryEnc || !hd.recoveryCt) throw new AppError('WRONG_RECOVERY_CODE')
      try {
        oldDek = openDekWithRecovery(code, encodeH(hd), hd.recoveryEnc, hd.recoveryCt)
      } catch (e) {
        if ((e as CryptoError).code === 'WRONG_RECOVERY_CODE') this.backoff.fail()
        throw e
      }
      checkHeaderMac(h, oldDek)
      const params = await this.calibrate()
      this.assertEpoch(epoch)
      kek = await deriveKek(newPassword, params)
      this.assertEpoch(epoch)
      const { sk, pk } = hpkeDeriveKeyPair(fresh)
      sk.fill(0)
      const header = this.prepareHeader(hd, params, kek, dek, pk)
      const r = this.setPending('recover', header, dek, encodeRecoveryCode(fresh))
      this.pending!.handle = h
      this.pending!.oldDek = oldDek
      h = null
      oldDek = null
      this.backoff.reset()
      return r
    } catch (e) {
      dek.fill(0)
      throw asAppError(e)
    } finally {
      kek?.fill(0)
      fresh.fill(0)
      oldDek?.fill(0)
      if (h) closeVault(h)
      this.busy = false
    }
  }

  // ---- export and import (AC-24, AC-41) ----

  /** A standalone file with its own calibrated export password and no recovery code. */
  async exportVault(password: string, dest: string): Promise<void> {
    if (this.state() !== 'UNLOCKED') throw new AppError('WRONG_STATE')
    const epoch = this.epoch
    try {
      const params = await this.calibrate()
      this.assertEpoch(epoch)
      // The vault folder holds the vault, its journal, and its backups: never export over them.
      if (resolve(dirname(dest)) === resolve(this.backupDir)) throw new AppError('INVALID_INPUT')
      const items = this.items().exportItems()
      try {
        await writeExport(items, password, dest, params)
      } finally {
        for (const it of items) {
          it.meta.fill(0)
          it.secret.fill(0)
        }
      }
    } catch (e) {
      throw asAppError(e)
    }
  }

  /** Opens an export as an untrusted file; the handle waits up to 10 minutes for its password. */
  importOpen(path: string): string {
    if (this.state() !== 'UNLOCKED') throw new AppError('WRONG_STATE')
    let h: VaultHandle
    try {
      h = openExport(path)
    } catch (e) {
      throw asAppError(e)
    }
    const id = randomUUIDv4()
    this.imports.set(id, { h, expires: this.now() + PENDING_MS })
    // An import that is never unlocked closes its file when it expires.
    setTimeout(() => this.dropImport(id), PENDING_MS).unref()
    return id
  }

  async importUnlock(
    importId: string,
    password: string,
  ): Promise<{ imported: number; damaged: number; renamed: number }> {
    if (this.state() !== 'UNLOCKED') throw new AppError('WRONG_STATE')
    const wait = this.importBackoff.secondsLeft()
    if (wait > 0) throw new AppError('BACKOFF', { seconds: wait })
    const pend = this.imports.get(importId)
    if (!pend || this.now() > pend.expires) {
      if (pend) this.dropImport(importId)
      throw new AppError('NOT_FOUND')
    }
    const epoch = this.epoch
    try {
      const { items, damaged } = await readExport(pend.h, password)
      let r: { imported: number; damaged: number; renamed: number }
      try {
        this.assertEpoch(epoch)
        r = this.items().importItems(items)
      } finally {
        for (const it of items) {
          it.meta.fill(0)
          it.secret.fill(0)
        }
      }
      this.importBackoff.reset()
      this.dropImport(importId)
      this.refreshPasswordAudit()
      return { ...r, damaged: r.damaged + damaged }
    } catch (e) {
      const ae = asAppError(e)
      if (ae.code === 'WRONG_PASSWORD') this.importBackoff.fail()
      throw ae
    }
  }

  private dropImport(id: string): void {
    const p = this.imports.get(id)
    this.imports.delete(id)
    if (!p) return
    try {
      this.closeVaultImpl(p.h)
    } catch {
      // A timer must never crash main.
    }
  }

  // ---- backups (AC-25, AC-42) ----

  private get backupDir(): string {
    return dirname(this.path)
  }

  listBackups(): { index: number; createdAt: string; verified: boolean; preUpgrade?: boolean }[] {
    this.assertBackupAccess()
    return listBackups(this.backupDir).map(({ index, createdAt, path, preUpgrade }) => ({
      index,
      createdAt,
      // Unlocked: does it open with the current key? Locked (damaged vault): cannot be checked.
      verified: this.dek ? backupVerified(path, this.dek) : true,
      ...(preUpgrade ? { preUpgrade: true } : {}),
    }))
  }

  /** Keeps a safety copy, swaps the file, and locks. Unlock then uses the current password. */
  restoreBackup(target: BackupTarget): void {
    this.assertBackupAccess()
    this.dropPending()
    if (this.state() === 'UNLOCKED') this.lock('manual')
    try {
      restoreBackup(this.backupDir, this.path, target, this.now())
    } catch (e) {
      throw asAppError(e)
    }
    this.damaged = false
  }

  /** Damaged vault with no backup: move it aside (never delete it) and start first run. */
  setAsideDamaged(): void {
    if (!this.damaged || this.state() !== 'LOCKED') throw new AppError('WRONG_STATE')
    this.dropPending()
    const stamp = new Date(this.now()).toISOString().replace(/[:.]/g, '-')
    const target = join(this.backupDir, `vault.damaged-${stamp}.db`)
    try {
      renameSync(this.path, target)
      // A hot journal must go with its file, or SQLite would roll it into the new vault.
      if (existsSync(`${this.path}-journal`))
        renameSync(`${this.path}-journal`, `${target}-journal`)
    } catch (e) {
      throw asAppError(e)
    }
    this.damaged = false
  }

  isDamaged(): boolean {
    return this.damaged
  }

  private assertBackupAccess(): void {
    const st = this.state()
    if (st === 'UNLOCKED') return
    if (st === 'LOCKED' && this.damaged) return
    throw new AppError(st === 'LOCKED' ? 'LOCKED' : 'WRONG_STATE')
  }

  private dailyBackup(): void {
    if (!this.handle || !this.dek) return
    try {
      if (needsDailyBackup(this.backupDir, new Date(this.now())))
        takeBackup(this.handle, this.dek, this.backupDir, this.now())
    } catch {
      // A failed backup is reported in Settings → Backups as missing; it never blocks unlock.
    }
  }

  // ---- internals for credential events ----

  private async verifyPassword(password: string): Promise<Buffer> {
    const hd = this.handle!.header
    const kek = await deriveKek(password, kdfOf(hd))
    let dek: Buffer | null = null
    try {
      dek = unwrapDek(kek, encodeH(hd), hd.dekWrap)
      if (!this.dek || !timingSafeEqual(dek, this.dek)) throw new AppError('WRONG_PASSWORD')
      return kek
    } catch (e) {
      kek.fill(0)
      if ((e as CryptoError).code === 'WRONG_PASSWORD' || e instanceof AppError)
        throw new AppError('WRONG_PASSWORD')
      throw asAppError(e)
    } finally {
      dek?.fill(0)
    }
  }

  /** The new header: KDF parameters and salt, the DEK wrapped under kek, the DEK sealed to pk. */
  private prepareHeader(
    base: Header,
    params: KdfParams,
    kek: Buffer,
    dek: Buffer,
    pk: Buffer | null,
  ): Header {
    const h: Header = {
      ...base,
      formatVersion: FORMAT_VERSION,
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
    const H = encodeH(h)
    h.dekWrap = wrapDek(kek, H, dek)
    if (pk) {
      const sealed = sealDekToRecovery(pk, H, dek)
      h.recoveryPk = pk
      h.recoveryEnc = sealed.enc
      h.recoveryCt = sealed.ct
    }
    return h
  }

  /**
   * The vault's single transaction is the commit point. A failure before it leaves the session and
   * the file exactly as they were (the caller zeroes newDek). After it, nothing throws: the new key
   * is adopted, a fresh verified backup is taken, and the older copies are re-sealed best-effort.
   */
  private commitRotation(h: VaultHandle, oldDek: Buffer, newDek: Buffer, header: Header): boolean {
    // Any other pending code was built on the old header; committing it later would undo this.
    this.dropPending()
    try {
      this.itemStore?.commitPending()
    } catch {
      // A failed pending delete keeps its items; the rotation goes on.
    }
    rewriteAll(h, oldDek, newDek, header) // commit point: throws only before committing

    this.itemStore?.close()
    this.itemStore = null
    this.handle = h
    this.dek = newDek
    try {
      this.itemStore = ItemStore.open(h, newDek)
    } catch {
      // Committed but unreadable right now: lock, so the session is never half-open.
      oldDek.fill(0)
      this.busy = false // so the lock counts as leaving UNLOCKED and the renderer reloads
      this.lock('manual')
      return false
    }
    let fresh: string | undefined
    try {
      fresh = takeBackup(h, newDek, this.backupDir, this.now())
    } catch {
      fresh = undefined
    }
    rotateBackups(this.backupDir, oldDek, newDek, header, fresh)
    deletePreUpgradeBackups(this.backupDir)
    oldDek.fill(0)
    return true
  }

  private setPending(
    kind: PendingCreate['kind'],
    header: Header,
    dek: Buffer,
    codeText: string,
  ): { groups: string[]; confirm: [number, number] } {
    this.dropPending()
    const groups = recoveryGroups(codeText)
    const a = randomInt(1, 15)
    let b = randomInt(1, 14)
    if (b >= a) b++
    const confirm: [number, number] = a < b ? [a, b] : [b, a]
    const timer = setTimeout(() => this.dropPending(), PENDING_MS)
    timer.unref()
    this.pending = {
      kind,
      header,
      dek,
      expect: new Map(confirm.map((i) => [i, groups[i - 1]!])),
      expires: this.now() + PENDING_MS,
      timer,
    }
    return { groups, confirm }
  }

  cancelPending(): void {
    this.dropPending()
  }

  /** ADR 0003 section 7: untrusted-open checks, then Argon2id, unwrap, header MAC. */
  async unlock(password: string): Promise<void> {
    if (this.state() !== 'LOCKED') throw new AppError('WRONG_STATE')
    this.dropPending() // a pending recovery must not survive into a password unlock
    const wait = this.backoff.secondsLeft()
    if (wait > 0) throw new AppError('BACKOFF', { seconds: wait })
    this.busy = true
    const epoch = this.epoch
    let h: VaultHandle | null = null
    let kek: Buffer | null = null
    let dek: Buffer | null = null
    try {
      h = openVault(this.path, 'rw')
      const hd = h.header
      kek = await deriveKek(password, {
        alg: hd.kdfAlg,
        mKib: hd.kdfMKib,
        t: hd.kdfT,
        p: hd.kdfP,
        salt: hd.kdfSalt,
      })
      this.assertEpoch(epoch)
      try {
        dek = unwrapDek(kek, encodeH(hd), hd.dekWrap)
      } catch (e) {
        if ((e as CryptoError).code === 'WRONG_PASSWORD') {
          this.backoff.fail()
          throw new AppError('WRONG_PASSWORD')
        }
        throw e
      }
      checkHeaderMac(h, dek)
      if (h.header.formatVersion < FORMAT_VERSION) {
        const livePreHeader = { ...h.header }
        let preBackup: string | null = null
        try {
          preBackup = takePreUpgradeBackup(h, dek, this.backupDir, this.now())
          migrate(h, { kek, dek }, FORMAT_VERSION)
        } catch {
          if (preBackup) {
            try {
              rmSync(preBackup, { force: true })
            } catch {
              // Best-effort cleanup if the directory is also read-only.
            }
          }
          throw new AppError('MIGRATION_FAILED')
        }
        for (const b of listBackups(this.backupDir)) {
          if (b.preUpgrade && b.path !== preBackup) {
            try {
              rmSync(b.path, { force: true })
            } catch {
              // Superseded pre-upgrade copy; unlock sweep retries later.
            }
          }
        }
        upgradeEligibleCopies(this.backupDir, livePreHeader, h.header, dek)
      }
      this.itemStore = ItemStore.open(h, dek)
      this.handle = h
      this.dek = dek
      h = null
      dek = null
      this.backoff.reset()
      this.lastLock = null
      this.damaged = false
      // ADR 0003 section 6: past 2^30 seals, the next unlock rotates the DEK.
      if (this.handle.header.sealCount >= 2 ** 30) {
        const fresh = newDek_()
        const hd = this.handle.header
        try {
          const next = this.prepareHeader(hd, kdfOf(hd), kek, fresh, hd.recoveryPk)
          if (!this.commitRotation(this.handle, this.dek!, fresh, next))
            throw new AppError('LOCKED')
        } catch (e) {
          if (!this.handle) throw e // committed, then locked: report it
          fresh.fill(0) // not committed: the old key stays, and the next unlock retries
        }
      }
      sweepPreUpgradeBackups(this.backupDir, this.dek!, this.now())
      this.dailyBackup()
      this.audit.start(this.itemStore, () => this.onHealthUpdated())
    } catch (e) {
      const ae = asAppError(e)
      if (ae.code === 'CORRUPT_VAULT' || ae.code === 'NOT_A_VAULT') this.damaged = true
      throw ae
    } finally {
      kek?.fill(0)
      dek?.fill(0)
      if (h) closeVault(h)
      this.busy = false
    }
  }

  /**
   * ARCHITECTURE.md 6.4. Fail-safe order: invalidate in-flight work, zero the keys, drop pending
   * work, then close the file. Notification always runs, even if closing throws.
   */
  lock(reason: LockReason): void {
    const wasUnlocked = this.state() === 'UNLOCKED'
    this.epoch++
    // AC-22: a delete in its undo window completes at lock. It needs the item keys (to unlink a
    // project's notes), so it runs first; a failure never stops the lock.
    try {
      this.itemStore?.commitPending()
    } catch {
      // Keep locking.
    }
    this.audit.clear()
    this.dek?.fill(0)
    this.dek = null
    this.dropPending()
    for (const id of [...this.imports.keys()]) {
      try {
        this.dropImport(id)
      } catch {
        // Keep locking.
      }
    }
    try {
      this.itemStore?.close()
      if (this.handle) this.closeVaultImpl(this.handle)
    } catch {
      // The keys are already zeroed; a file that will not close is not a reason to stay open.
    } finally {
      this.itemStore = null
      this.handle = null
      if (wasUnlocked) this.lastLock = { reason, discardedEdit: this.editorDirty }
      this.editorDirty = false
      this.onLocked(reason, wasUnlocked)
    }
  }

  /** The unlocked vault's items; LOCKED when there is none. */
  items(): ItemStore {
    if (!this.itemStore) throw new AppError('LOCKED')
    return this.itemStore
  }

  listEntries(): { items: Meta[]; passwordCheckPending: boolean } {
    const store = this.items()
    return {
      items: store.list((id, meta) => this.audit.overlay(id, meta)),
      passwordCheckPending: this.audit.isPending(),
    }
  }

  refreshPasswordAudit(changedIds?: string[]): void {
    if (!this.itemStore) return
    this.audit.onMutate(this.itemStore, changedIds)
  }

  auditKeyForTest(): Buffer | null {
    return this.audit.keyForTest()
  }

  /** Tests only: the live DEK buffer, to prove it is zeroed on lock. */
  dekForTest(): Buffer | null {
    return this.dek
  }

  breakCloseForTest(): void {
    this.closeVaultImpl = () => {
      throw new Error('close failed')
    }
  }
  hasPendingForTest(): boolean {
    return this.pending !== null
  }
  expirePendingForTest(): void {
    this.dropPending()
  }

  private assertEpoch(epoch: number): void {
    if (epoch !== this.epoch) throw new AppError('LOCKED')
  }

  private livePending(): PendingCreate | null {
    if (this.pending && this.now() > this.pending.expires) this.dropPending()
    return this.pending
  }

  private dropPending(): void {
    if (this.pending) {
      clearTimeout(this.pending.timer)
      this.pending.dek.fill(0)
      this.pending.oldDek?.fill(0)
      if (this.pending.handle) {
        try {
          this.closeVaultImpl(this.pending.handle)
        } catch {
          // A timer must never crash main.
        }
      }
      this.pending.expect.clear()
    }
    this.pending = null
  }
}

const newDek_ = newDek

function kdfOf(h: Header): KdfParams {
  return { alg: h.kdfAlg, mKib: h.kdfMKib, t: h.kdfT, p: h.kdfP, salt: h.kdfSalt }
}
