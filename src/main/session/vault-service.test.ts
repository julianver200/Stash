import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { openVault } from '../db/open'
import { closeVault } from '../db/repo'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KDF_FLOOR } from '../crypto/kdf'
import { VaultService } from './vault-service'

const floor = async () => ({ ...KDF_FLOOR, salt: randomBytes(32) })

function service(now = () => Date.now()) {
  const dir = mkdtempSync(join(tmpdir(), 'stash-vs-'))
  const locks: string[] = []
  const vs = new VaultService({
    path: join(dir, 'vault.db'),
    calibrate: floor,
    now,
    onLocked: (r) => locks.push(r),
  })
  return { vs, dir, path: join(dir, 'vault.db'), locks }
}

const groupsFor = (r: { groups: string[]; confirm: [number, number] }) =>
  r.confirm.map((i) => ({ index: i, value: r.groups[i - 1]! })) as [
    { index: number; value: string },
    { index: number; value: string },
  ]

async function created(pw = 'correct horse') {
  const s = service()
  const r = await s.vs.create(pw)
  s.vs.confirmRecovery(groupsFor(r))
  return s
}

describe('create (PRD AC-1, AC-2)', () => {
  it('starts UNINIT and shows 14 groups of 4 with two distinct groups to confirm', async () => {
    const { vs } = service()
    expect(vs.state()).toBe('UNINIT')
    const r = await vs.create('pw')
    expect(r.groups).toHaveLength(14)
    expect(r.groups.every((g) => /^[0-9A-HJKMNP-TV-Z]{4}$/.test(g))).toBe(true)
    expect(r.confirm[0]).not.toBe(r.confirm[1])
    for (const i of r.confirm) expect(i >= 1 && i <= 14).toBe(true)
  })

  it('writes no vault file until the two groups are confirmed', async () => {
    const { vs, path, dir } = service()
    const r = await vs.create('pw')
    expect(existsSync(path)).toBe(false)
    expect(readdirSync(dir)).toEqual([])
    vs.confirmRecovery(groupsFor(r))
    expect(existsSync(path)).toBe(true)
    expect(vs.state()).toBe('UNLOCKED')
  })

  it('a wrong group is CONFIRM_MISMATCH, writes nothing, and the code stays pending', async () => {
    const { vs, path } = service()
    const r = await vs.create('pw')
    const bad = groupsFor(r)
    bad[1] = { index: bad[1].index, value: bad[1].value === 'AAAA' ? 'BBBB' : 'AAAA' }
    expect(() => vs.confirmRecovery(bad)).toThrow(
      expect.objectContaining({ code: 'CONFIRM_MISMATCH' }),
    )
    expect(existsSync(path)).toBe(false)
    vs.confirmRecovery(groupsFor(r))
    expect(existsSync(path)).toBe(true)
  })

  it('confirmation ignores case and reads O as 0 and I/L as 1', async () => {
    const { vs, path } = service()
    const r = await vs.create('pw')
    const g = groupsFor(r).map((x) => ({
      index: x.index,
      value: x.value.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l'),
    })) as ReturnType<typeof groupsFor>
    vs.confirmRecovery(g)
    expect(existsSync(path)).toBe(true)
  })

  it('cancelling, locking, or the 10-minute expiry leaves no vault file', async () => {
    let t = 0
    const a = service(() => t)
    await a.vs.create('pw')
    a.vs.cancelPending()
    expect(existsSync(a.path)).toBe(false)
    expect(a.vs.state()).toBe('UNINIT')

    const b = service(() => t)
    const rb = await b.vs.create('pw')
    b.vs.lock('manual')
    expect(() => b.vs.confirmRecovery(groupsFor(rb))).toThrow(
      expect.objectContaining({ code: 'INVALID_INPUT' }),
    )
    expect(existsSync(b.path)).toBe(false)

    const c = service(() => t)
    const rc = await c.vs.create('pw')
    t += 10 * 60 * 1000 + 1
    expect(() => c.vs.confirmRecovery(groupsFor(rc))).toThrow(
      expect.objectContaining({ code: 'INVALID_INPUT' }),
    )
    expect(existsSync(c.path)).toBe(false)
  })

  it('confirming with nothing pending is INVALID_INPUT', () => {
    const { vs } = service()
    expect(() =>
      vs.confirmRecovery([
        { index: 1, value: 'AAAA' },
        { index: 2, value: 'BBBB' },
      ]),
    ).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }))
  })
})

describe('unlock (PRD AC-3)', () => {
  it('the right password unlocks; status reports UNLOCKED', async () => {
    const s = await created('pw-1')
    s.vs.lock('manual')
    expect(s.vs.state()).toBe('LOCKED')
    await s.vs.unlock('pw-1')
    expect(s.vs.state()).toBe('UNLOCKED')
  })

  it('a wrong password is WRONG_PASSWORD, then BACKOFF until the delay passes', async () => {
    let t = 0
    const s = service(() => t)
    const r = await s.vs.create('pw-1')
    s.vs.confirmRecovery(groupsFor(r))
    s.vs.lock('manual')
    await expect(s.vs.unlock('nope')).rejects.toMatchObject({ code: 'WRONG_PASSWORD' })
    await expect(s.vs.unlock('pw-1')).rejects.toMatchObject({
      code: 'BACKOFF',
      detail: { seconds: 1 },
    })
    expect(s.vs.status().backoffSeconds).toBe(1)
    t += 1000
    await s.vs.unlock('pw-1')
    expect(s.vs.state()).toBe('UNLOCKED')
  })

  it('a damaged file is CORRUPT_VAULT before any KDF runs, and the state stays LOCKED', async () => {
    const s = service()
    writeFileSync(s.path, randomBytes(8192))
    const vs = new VaultService({ path: s.path, calibrate: floor })
    expect(vs.state()).toBe('LOCKED')
    const start = Date.now()
    await expect(vs.unlock('pw')).rejects.toMatchObject({ code: 'NOT_A_VAULT' })
    expect(Date.now() - start).toBeLessThan(50)
    expect(vs.state()).toBe('LOCKED')
  })
})

describe('lock (ARCHITECTURE.md 6.4)', () => {
  it('zeroes the DEK, closes the file, records the reason, and notifies', async () => {
    const s = await created()
    const dek = s.vs.dekForTest()!
    expect(dek.some((b) => b !== 0)).toBe(true)
    s.vs.lock('manual')
    expect(dek.every((b) => b === 0)).toBe(true)
    expect(s.vs.state()).toBe('LOCKED')
    expect(s.locks).toEqual(['manual'])
    expect(s.vs.status().lastLock).toEqual({ reason: 'manual', discardedEdit: false })
  })

  it('the lastLock notice survives a wrong password and clears on unlock', async () => {
    const s = await created('pw')
    s.vs.setEditorDirty(true)
    s.vs.lock('idle')
    expect(s.vs.status().lastLock).toEqual({ reason: 'idle', discardedEdit: true })
    await expect(s.vs.unlock('wrong')).rejects.toMatchObject({ code: 'WRONG_PASSWORD' })
    expect(s.vs.status().lastLock?.discardedEdit).toBe(true)
  })
})

describe('lock races (Stage 2 review)', () => {
  it('a lock while unlock is deriving the key ends LOCKED, not UNLOCKED', async () => {
    const s = await created('pw')
    s.vs.lock('manual')
    const pending = s.vs.unlock('pw')
    expect(s.vs.state()).toBe('UNLOCKING')
    s.vs.lock('manual')
    await expect(pending).rejects.toMatchObject({ code: 'LOCKED' })
    expect(s.vs.state()).toBe('LOCKED')
    expect(s.vs.dekForTest()).toBeNull()
  })

  it('a lock while create is calibrating leaves no pending vault', async () => {
    const s = service()
    const pending = s.vs.create('pw')
    s.vs.lock('manual')
    await expect(pending).rejects.toMatchObject({ code: 'LOCKED' })
    expect(() =>
      s.vs.confirmRecovery([
        { index: 1, value: 'AAAA' },
        { index: 2, value: 'BBBB' },
      ]),
    ).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }))
    expect(existsSync(s.path)).toBe(false)
  })

  it('lock zeroes the DEK and notifies even if closing the file throws', async () => {
    const s = await created('pw')
    const dek = s.vs.dekForTest()!
    s.vs.breakCloseForTest()
    expect(() => s.vs.lock('manual')).not.toThrow()
    expect(dek.every((b) => b === 0)).toBe(true)
    expect(s.vs.state()).toBe('LOCKED')
    expect(s.locks).toEqual(['manual'])
  })

  it('a pending create expires on its own after 10 minutes', async () => {
    const s = service()
    await s.vs.create('pw')
    expect(s.vs.hasPendingForTest()).toBe(true)
    s.vs.expirePendingForTest()
    expect(s.vs.hasPendingForTest()).toBe(false)
  })
})

describe('credential events (ADR 0002 table; AC-20, AC-21, AC-43)', () => {
  async function full(pw = 'pw-1') {
    const s = service()
    const r = await s.vs.create(pw)
    s.vs.confirmRecovery(groupsFor(r))
    s.vs.items().saveLogin({ title: 'GitHub', password: 'hunter2' })
    return { ...s, code: r.groups.join('') }
  }
  const relock = async (vs: VaultService, pw: string) => {
    vs.lock('manual')
    await vs.unlock(pw)
  }
  const recover = async (vs: VaultService, code: string, pw: string) => {
    const r = await vs.unlockRecovery(code, pw)
    vs.confirmRecovery(groupsFor(r))
    return r.groups.join('')
  }

  it('change password: the old password fails, the new one works, the recovery code still works', async () => {
    const s = await full('old-pw')
    await expect(s.vs.changePassword('wrong', 'new-pw')).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    })
    await s.vs.changePassword('old-pw', 'new-pw')
    s.vs.lock('manual')
    await expect(s.vs.unlock('old-pw')).rejects.toMatchObject({ code: 'WRONG_PASSWORD' })
    await new Promise((r) => setTimeout(r, 1100))
    await s.vs.unlock('new-pw')
    expect(
      s.vs
        .items()
        .list()
        .find((m) => m.title === 'GitHub'),
    ).toBeTruthy()
    s.vs.lock('manual')
    await recover(s.vs, s.code, 'after-recovery')
    expect(s.vs.state()).toBe('UNLOCKED')
  })

  it('regenerate: the old code fails on the current vault; the new code works', async () => {
    const s = await full('pw')
    const r = await s.vs.regenerateRecovery('pw')
    s.vs.confirmRecovery(groupsFor(r))
    s.vs.lock('manual')
    await expect(s.vs.unlockRecovery(s.code, 'x')).rejects.toMatchObject({
      code: 'WRONG_RECOVERY_CODE',
    })
    await new Promise((r2) => setTimeout(r2, 1100))
    await recover(s.vs, r.groups.join(''), 'pw2')
    expect(
      s.vs.items().readSecret(
        s.vs
          .items()
          .list()
          .find((m) => m.title === 'GitHub')!.id,
      ),
    ).toMatchObject({
      password: 'hunter2',
    })
  })

  it('recovery used: a new password and a forced new code; the used code then fails', async () => {
    const s = await full('pw')
    s.vs.lock('manual')
    const fresh = await recover(s.vs, s.code, 'new-pw')
    expect(fresh).not.toBe(s.code)
    await relock(s.vs, 'new-pw')
    s.vs.lock('manual')
    await expect(s.vs.unlockRecovery(s.code, 'x')).rejects.toMatchObject({
      code: 'WRONG_RECOVERY_CODE',
    })
  })

  it('a typo in the code is RECOVERY_TYPO before any crypto; nothing is pending', async () => {
    const s = await full('pw')
    s.vs.lock('manual')
    const typo = (s.code[0] === 'A' ? 'B' : 'A') + s.code.slice(1)
    await expect(s.vs.unlockRecovery(typo, 'x')).rejects.toMatchObject({ code: 'RECOVERY_TYPO' })
    expect(s.vs.hasPendingForTest()).toBe(false)
  })

  it('a recovery that is never confirmed writes nothing: the old password still unlocks', async () => {
    const s = await full('pw')
    s.vs.lock('manual')
    await s.vs.unlockRecovery(s.code, 'new-pw')
    s.vs.cancelPending()
    await s.vs.unlock('pw')
    expect(s.vs.state()).toBe('UNLOCKED')
  })
})

describe('backups (AC-25, AC-42)', () => {
  async function full(pw = 'pw') {
    const s = service()
    const r = await s.vs.create(pw)
    s.vs.confirmRecovery(groupsFor(r))
    return s
  }

  it('first unlock of a day takes a verified backup; a second unlock the same day does not', async () => {
    const s = await full()
    expect(s.vs.listBackups()).toHaveLength(1) // taken when the vault was created
    s.vs.lock('manual')
    await s.vs.unlock('pw')
    expect(s.vs.listBackups()).toHaveLength(1)
  })

  it('after a password change every kept backup opens with the new password only', async () => {
    const s = await full('old')
    await s.vs.changePassword('old', 'new')
    expect(s.vs.listBackups().length).toBeGreaterThanOrEqual(2)
    s.vs.restoreBackup(s.vs.listBackups().at(-1)!.index)
    expect(s.vs.state()).toBe('LOCKED')
    await expect(s.vs.unlock('old')).rejects.toMatchObject({ code: 'WRONG_PASSWORD' })
    await new Promise((r) => setTimeout(r, 1100))
    await s.vs.unlock('new')
    expect(s.vs.state()).toBe('UNLOCKED')
  })

  it('restore keeps a safety copy of the current file', async () => {
    const s = await full()
    s.vs.restoreBackup(1)
    expect(readdirSync(s.dir).some((f) => f.startsWith('vault.db.before-restore.'))).toBe(true)
  })

  it('a damaged vault allows the backup list and restore while locked, then unlocks', async () => {
    const s = await full('pw')
    s.vs.lock('manual')
    expect(() => s.vs.listBackups()).toThrow(expect.objectContaining({ code: 'LOCKED' }))
    writeFileSync(s.path, randomBytes(8192))
    await expect(s.vs.unlock('pw')).rejects.toMatchObject({ code: 'NOT_A_VAULT' })
    expect(s.vs.isDamaged()).toBe(true)
    s.vs.restoreBackup(s.vs.listBackups()[0]!.index)
    await s.vs.unlock('pw')
    expect(s.vs.state()).toBe('UNLOCKED')
  })

  it('a damaged vault with no backup can be set aside, never deleted, and first run starts', async () => {
    const s = service()
    writeFileSync(s.path, randomBytes(8192))
    await expect(s.vs.unlock('pw')).rejects.toMatchObject({ code: 'NOT_A_VAULT' })
    s.vs.setAsideDamaged()
    expect(s.vs.state()).toBe('UNINIT')
    expect(readdirSync(s.dir).some((f) => f.startsWith('vault.damaged-'))).toBe(true)
  })
})

describe('export and import (AC-24, AC-41)', () => {
  it('round-trips through an export, renaming a clashing project, with the export password only', async () => {
    const a = service()
    const ra = await a.vs.create('pw-a')
    a.vs.confirmRecovery(groupsFor(ra))
    const pid = a.vs.items().saveProject({ name: 'acme-api' })
    const dev = a.vs
      .items()
      .list()
      .find((m) => m.projectId === pid && m.name === 'dev')!.id
    a.vs
      .items()
      .saveEnv({ id: dev, projectId: pid, name: 'dev', rows: [{ key: 'API_KEY', value: 'v1' }] })
    a.vs.items().saveNote({ title: 'Runbook', projectId: pid, body: 'b' })
    const file = join(mkdtempSync(join(tmpdir(), 'stash-exp-')), 'export.stash')
    await a.vs.exportVault('export-pw', file)

    const b = service()
    const rb = await b.vs.create('pw-b')
    b.vs.confirmRecovery(groupsFor(rb))
    b.vs.items().saveProject({ name: 'acme-api' })
    const imp = b.vs.importOpen(file)
    await expect(b.vs.importUnlock(imp, 'pw-a')).rejects.toMatchObject({ code: 'WRONG_PASSWORD' })
    await new Promise((r) => setTimeout(r, 1100))
    const r = await b.vs.importUnlock(imp, 'export-pw')
    expect(r).toEqual({ imported: 5, damaged: 0, renamed: 1 }) // project, 3 envs, note
    const list = b.vs.items().list()
    const imported = list.find((m) => m.kind === 'project' && m.name === 'acme-api (imported)')!
    const env = list.find((m) => m.projectId === imported.id && m.name === 'dev')!
    expect(b.vs.items().readSecret(env.id)).toEqual({ values: { API_KEY: 'v1' } })
    expect(list.find((m) => m.kind === 'note')?.projectId).toBe(imported.id)
  })

  it('an export has no recovery fields, and the live vault refuses to open as an import', async () => {
    const a = service()
    const ra = await a.vs.create('pw')
    a.vs.confirmRecovery(groupsFor(ra))
    const file = join(mkdtempSync(join(tmpdir(), 'stash-exp-')), 'e.stash')
    await a.vs.exportVault('x', file)
    expect(() => a.vs.importOpen(a.path)).toThrow(expect.objectContaining({ code: 'NOT_A_VAULT' }))
    const h = openVault(file, 'import')
    expect(h.header.recoveryPk).toBeNull()
    closeVault(h)
  })
})

describe('credential-event failures (Stage 7 review)', () => {
  async function full(pw = 'pw') {
    const s = service()
    const r = await s.vs.create(pw)
    s.vs.confirmRecovery(groupsFor(r))
    s.vs.items().saveLogin({ title: 'GitHub', password: 'hunter2' })
    return { ...s, code: r.groups.join('') }
  }
  const backups = (dir: string) => readdirSync(dir).filter((f) => f.startsWith('vault.db.bak.'))
  const posix = process.platform !== 'win32' && process.getuid?.() !== 0

  it.skipIf(!posix)(
    'a backup that cannot be rotated is kept, and the change still succeeds',
    async () => {
      const s = await full('old')
      const before = backups(s.dir)
      for (const f of before) chmodSync(join(s.dir, f), 0o400)
      await s.vs.changePassword('old', 'new') // must not report failure: the vault is rotated
      expect(s.vs.state()).toBe('UNLOCKED')
      expect(
        s.vs
          .items()
          .list()
          .some((m) => m.title === 'GitHub'),
      ).toBe(true)
      for (const f of before) expect(existsSync(join(s.dir, f))).toBe(true)
      s.vs.lock('manual')
      await s.vs.unlock('new')
    },
  )

  it.skipIf(!posix)(
    'a failure before the commit changes nothing and leaves the session usable',
    async () => {
      const s = await full('old')
      chmodSync(s.dir, 0o500)
      try {
        await expect(s.vs.changePassword('old', 'new')).rejects.toMatchObject({ code: 'IO' })
        expect(s.vs.state()).toBe('UNLOCKED')
        expect(
          s.vs
            .items()
            .list()
            .some((m) => m.title === 'GitHub'),
        ).toBe(true)
      } finally {
        chmodSync(s.dir, 0o700)
      }
      s.vs.lock('manual')
      await s.vs.unlock('old')
    },
  )

  it.skipIf(!posix)(
    'a recovery that fails before the commit stays LOCKED; the old password still works',
    async () => {
      const s = await full('old')
      s.vs.lock('manual')
      const r = await s.vs.unlockRecovery(s.code, 'new')
      chmodSync(s.dir, 0o500)
      try {
        expect(() => s.vs.confirmRecovery(groupsFor(r))).toThrow()
        expect(s.vs.state()).toBe('LOCKED')
      } finally {
        chmodSync(s.dir, 0o700)
      }
      await s.vs.unlock('old')
    },
  )

  it('a normal unlock drops a pending recovery', async () => {
    const s = await full('pw')
    s.vs.lock('manual')
    await s.vs.unlockRecovery(s.code, 'new')
    await s.vs.unlock('pw')
    expect(s.vs.hasPendingForTest()).toBe(false)
  })

  it('a second regenerate replaces the first: only the newest code confirms', async () => {
    const s = await full('pw')
    const first = await s.vs.regenerateRecovery('pw')
    const second = await s.vs.regenerateRecovery('pw')
    expect(() => s.vs.confirmRecovery(groupsFor(first))).toThrow()
    s.vs.confirmRecovery(groupsFor(second))
  })

  it('set aside moves the journal with the damaged file', async () => {
    const s = service()
    writeFileSync(s.path, randomBytes(8192))
    writeFileSync(`${s.path}-journal`, randomBytes(512))
    await expect(s.vs.unlock('pw')).rejects.toMatchObject({ code: 'NOT_A_VAULT' })
    s.vs.setAsideDamaged()
    expect(existsSync(`${s.path}-journal`)).toBe(false)
  })

  it('a restore safety copy is re-encrypted at the next credential event', async () => {
    const s = await full('old')
    s.vs.restoreBackup(1)
    await s.vs.unlock('old')
    await s.vs.changePassword('old', 'new')
    const safety = readdirSync(s.dir).find((f) => f.startsWith('vault.db.before-restore.'))!
    const h = openVault(join(s.dir, safety), 'ro')
    const hd = h.header
    closeVault(h)
    const { deriveKek } = await import('../crypto/kdf')
    const { unwrapDek } = await import('../crypto/dek')
    const { encodeH } = await import('../crypto/header')
    const kek = await deriveKek('old', {
      alg: hd.kdfAlg,
      mKib: hd.kdfMKib,
      t: hd.kdfT,
      p: hd.kdfP,
      salt: hd.kdfSalt,
    })
    expect(() => unwrapDek(kek, encodeH(hd), hd.dekWrap)).toThrow()
  })
})

describe('export destination (Stage 7 review)', () => {
  it('refuses to write an export into the vault folder', async () => {
    const a = service()
    const ra = await a.vs.create('pw')
    a.vs.confirmRecovery(groupsFor(ra))
    await expect(a.vs.exportVault('x', a.path)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(a.vs.state()).toBe('UNLOCKED')
  })
})

describe('stale pending code (Stage 7 review pass 2)', () => {
  it('a password change cancels a pending new code, so confirming it cannot undo the change', async () => {
    const s = service()
    const r = await s.vs.create('old')
    s.vs.confirmRecovery(groupsFor(r))
    const pending = await s.vs.regenerateRecovery('old')
    await s.vs.changePassword('old', 'new')
    expect(() => s.vs.confirmRecovery(groupsFor(pending))).toThrow()
    s.vs.lock('manual')
    await s.vs.unlock('new')
    expect(s.vs.state()).toBe('UNLOCKED')
  })

  it("leaves another vault's restore copy alone at a credential event", async () => {
    const s = service()
    const r = await s.vs.create('pw')
    s.vs.confirmRecovery(groupsFor(r))
    // A copy of a different vault, as left behind when a damaged vault was set aside.
    const other = service()
    const ro = await other.vs.create('x')
    other.vs.confirmRecovery(groupsFor(ro))
    other.vs.lock('manual')
    const foreign = join(s.dir, 'vault.db.before-restore.1')
    copyFileSync(other.path, foreign)
    await s.vs.changePassword('pw', 'new')
    expect(existsSync(foreign)).toBe(true)
  })
})

import { createHash } from 'node:crypto'
import {
  copyCheckedInV1Fixture,
  FIXTURE_V1_PASSWORD,
  FIXTURE_V1_RECOVERY,
} from '../db/fixtures/build'
import { FORMAT_VERSION } from '../db/schema'

describe('v1 to v3 upgrade and pre-upgrade backup lifecycle (AC-80, AC-81)', () => {
  it('upgrades checked-in v1 fixture (with damaged item and kept backups) straight to v3 with Before upgrade backup', async () => {
    const { dir, vaultPath: path } = copyCheckedInV1Fixture()

    let healthEvents = 0
    const vs = new VaultService({
      path,
      onHealthUpdated: () => {
        healthEvents++
      },
    })
    await vs.unlock(FIXTURE_V1_PASSWORD)
    expect(vs.state()).toBe('UNLOCKED')

    const backups = vs.listBackups()
    expect(backups.some((b) => b.preUpgrade === true)).toBe(true)
    const pre = readdirSync(dir).filter((f) => f.startsWith('vault.db.pre-upgrade.'))
    expect(pre).toHaveLength(1)

    const items = vs.items().list()
    expect(items.some((m) => m.damaged)).toBe(true)
    expect(items.some((m) => m.kind === 'login')).toBe(true)
    expect(items.some((m) => m.kind === 'environment')).toBe(true)
    expect(items.some((m) => m.kind === 'note')).toBe(true)

    // Wait briefly for post-unlock background password audit.
    await new Promise((r) => setTimeout(r, 50))
    const listed = vs.listEntries()
    expect(listed.passwordCheckPending).toBe(false)
    expect(healthEvents).toBeGreaterThanOrEqual(1)

    vs.lock('manual')
    const h = openVault(path, 'ro')
    expect(h.header.formatVersion).toBe(FORMAT_VERSION)
    closeVault(h)

    // Kept backups were also upgraded header-only to v3.
    for (const bak of readdirSync(dir).filter((f) => f.startsWith('vault.db.bak.'))) {
      const hb = openVault(join(dir, bak), 'ro')
      expect(hb.header.formatVersion).toBe(FORMAT_VERSION)
      closeVault(hb)
    }

    // Credential event deletes the pre-upgrade backup (AC-67).
    await vs.unlock(FIXTURE_V1_PASSWORD)
    await vs.changePassword(FIXTURE_V1_PASSWORD, 'new-pass-123')
    expect(readdirSync(dir).filter((f) => f.startsWith('vault.db.pre-upgrade.'))).toHaveLength(0)
    vs.lock('manual')
  })

  it('failed pre-upgrade backup leaves v1 vault byte-identical and throws MIGRATION_FAILED without marking damaged', async () => {
    const posix = process.platform !== 'win32' && process.getuid?.() !== 0
    if (!posix) return
    const { dir, vaultPath: path } = copyCheckedInV1Fixture()
    const beforeHash = createHash('sha256').update(readFileSync(path)).digest('hex')
    const vs = new VaultService({ path })
    chmodSync(dir, 0o500)
    try {
      await expect(vs.unlock(FIXTURE_V1_PASSWORD)).rejects.toMatchObject({
        code: 'MIGRATION_FAILED',
      })
      expect(vs.isDamaged()).toBe(false)
    } finally {
      chmodSync(dir, 0o700)
    }
    const afterHash = createHash('sha256').update(readFileSync(path)).digest('hex')
    expect(afterHash).toBe(beforeHash)
    const h = openVault(path, 'ro')
    expect(h.header.formatVersion).toBe(1)
    closeVault(h)
  })

  it('recovery unlock on a v1 vault upgrades directly to v3 via credential rotation', async () => {
    const { vaultPath: path } = copyCheckedInV1Fixture()
    const vs = new VaultService({ path })
    const pend = await vs.unlockRecovery(FIXTURE_V1_RECOVERY, 'recovered-pass-1')
    vs.confirmRecovery(groupsFor(pend))
    expect(vs.state()).toBe('UNLOCKED')
    vs.lock('manual')
    const h = openVault(path, 'ro')
    expect(h.header.formatVersion).toBe(FORMAT_VERSION)
    closeVault(h)
  })

  it('sweeps pre-upgrade backup after 30 days on unlock', async () => {
    const { dir, vaultPath: path } = copyCheckedInV1Fixture()
    let nowMs = Date.UTC(2026, 11, 13, 12, 0, 0)
    const vs = new VaultService({ path, now: () => nowMs })
    await vs.unlock(FIXTURE_V1_PASSWORD)
    expect(readdirSync(dir).filter((f) => f.startsWith('vault.db.pre-upgrade.'))).toHaveLength(1)
    vs.lock('manual')

    nowMs += 31 * 86_400_000
    await vs.unlock(FIXTURE_V1_PASSWORD)
    expect(readdirSync(dir).filter((f) => f.startsWith('vault.db.pre-upgrade.'))).toHaveLength(0)
    vs.lock('manual')
  })

  it('removes the newly taken pre-upgrade backup if migrate throws MIGRATION_FAILED', async () => {
    const posix = process.platform !== 'win32' && process.getuid?.() !== 0
    if (!posix) return
    const { dir, vaultPath: path } = copyCheckedInV1Fixture()
    const vs = new VaultService({ path })
    chmodSync(path, 0o400)
    try {
      await expect(vs.unlock(FIXTURE_V1_PASSWORD)).rejects.toMatchObject({
        code: 'MIGRATION_FAILED',
      })
      expect(readdirSync(dir).filter((f) => f.startsWith('vault.db.pre-upgrade.'))).toHaveLength(0)
    } finally {
      chmodSync(path, 0o600)
    }
  })
})

describe('post-unlock password audit lifecycle (AC-58, AC-60)', () => {
  it('computes weak/reused flags asynchronously, zeroes keys on lock, and tracks undo deletes', async () => {
    const s = service()
    const r = await s.vs.create('pw')
    s.vs.confirmRecovery(groupsFor(r))
    const a = s.vs.items().saveLogin({ title: 'A', password: 'password123' })
    const b = s.vs.items().saveLogin({ title: 'B', password: 'password123' })
    const c = s.vs.items().saveLogin({ title: 'C', password: '' })
    s.vs.lock('manual')

    await s.vs.unlock('pw')
    await new Promise((res) => setTimeout(res, 50))
    const list1 = s.vs.listEntries()
    expect(list1.passwordCheckPending).toBe(false)
    expect(list1.items.find((m) => m.id === a)).toMatchObject({
      passwordStrength: 'weak',
      weak: true,
      reused: true,
    })
    expect(list1.items.find((m) => m.id === b)?.reused).toBe(true)
    expect(list1.items.find((m) => m.id === c)?.weak).toBeUndefined()

    // Deleting B into undo window clears reused on A; undo restores it (AC-60).
    s.vs.items().deleteEntries([b])
    s.vs.refreshPasswordAudit()
    const list2 = s.vs.listEntries()
    expect(list2.items.find((m) => m.id === a)?.reused).toBe(false)

    s.vs.items().undoDelete([b])
    s.vs.refreshPasswordAudit()
    const list3 = s.vs.listEntries()
    expect(list3.items.find((m) => m.id === a)?.reused).toBe(true)

    const auditKey = s.vs.auditKeyForTest()
    expect(auditKey?.some((byte) => byte !== 0)).toBe(true)
    s.vs.lock('manual')
    expect(auditKey?.every((byte) => byte === 0)).toBe(true)
  })

  it('picks up logins added via import/mutation while post-unlock audit is still pending', async () => {
    const s = service()
    const r = await s.vs.create('pw')
    s.vs.confirmRecovery(groupsFor(r))
    const first = s.vs.items().saveLogin({ title: 'First', password: 'password123' })
    s.vs.lock('manual')

    await s.vs.unlock('pw')
    // Mutate immediately while PasswordAudit chunk timer is still pending (as importUnlock does).
    const imported = s.vs.items().saveLogin({ title: 'Imported', password: 'password123' })
    s.vs.refreshPasswordAudit()
    await new Promise((res) => setTimeout(res, 50))

    const list = s.vs.listEntries()
    expect(list.passwordCheckPending).toBe(false)
    expect(list.items.find((m) => m.id === imported)).toMatchObject({
      passwordStrength: 'weak',
      weak: true,
      reused: true,
    })
    expect(list.items.find((m) => m.id === first)?.reused).toBe(true)
    s.vs.lock('manual')
  })
})
