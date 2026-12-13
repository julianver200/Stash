// Test fixtures: real format-v3 vaults built through the repo, plus real unlockable v1/v2
// legacy vaults and the checked-in v1 fixture suite for upgrade and rollback tests.
import Database from 'better-sqlite3'
import { randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, closeSync, copyFileSync, mkdtempSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { newDek, wrapDek } from '../../crypto/dek'
import { encodeH, headerMac, type Header } from '../../crypto/header'
import { hpkeDeriveKeyPair, sealDekToRecovery } from '../../crypto/hpke'
import { sealItem } from '../../crypto/item'
import { deriveKek, KDF_FLOOR } from '../../crypto/kdf'
import { encodeRecoveryCode, newRecoveryCode } from '../../crypto/recovery-code'
import { subkeys, zeroSubkeys } from '../../crypto/subkeys'
import { closeVault, createVault } from '../repo'
import { APPLICATION_ID, applyPragmas, FORMAT_VERSION, ITEMS_DDL, VAULT_META_DDL } from '../schema'

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url))
export const FIXTURE_V1_PASSWORD = 'stash-v1-fixture-pw'
export const FIXTURE_V1_RECOVERY = encodeRecoveryCode(Buffer.alloc(32, 0x42))

export function tmpVaultPath(name = 'vault.db'): string {
  return join(mkdtempSync(join(tmpdir(), 'stash-db-')), name)
}

export function sampleHeader(kind: 1 | 2 = 1): Header {
  const recovery = kind === 1
  return {
    formatVersion: FORMAT_VERSION,
    vaultKind: kind,
    vaultId: randomBytes(16),
    kdfAlg: 1,
    kdfMKib: 65536,
    kdfT: 3,
    kdfP: 4,
    kdfSalt: randomBytes(32),
    dekWrap: randomBytes(60),
    recoveryPk: recovery ? randomBytes(32) : null,
    recoveryEnc: recovery ? randomBytes(32) : null,
    recoveryCt: recovery ? randomBytes(48) : null,
    sealCount: 0,
  }
}

/** Creates a valid vault file and returns its path, DEK, and header. */
export function makeVault(kind: 1 | 2 = 1) {
  const path = tmpVaultPath()
  const header = sampleHeader(kind)
  const dek = randomBytes(32)
  closeVault(createVault(path, header, dek))
  return { path, header, dek }
}

/** Opens a fixture raw, with CHECK constraints off, to plant corruption a real write never could. */
export function tamper(path: string, fn: (db: Database.Database) => void): void {
  const db = new Database(path)
  db.pragma('trusted_schema = OFF')
  db.pragma('ignore_check_constraints = ON')
  fn(db)
  db.close()
}

export interface LegacyVaultOptions {
  version: 1 | 2
  password?: string
  dir?: string
  vaultKind?: 1 | 2
  withRecovery?: boolean
  recoveryBytes?: Buffer
  damageLowestId?: boolean
  keptBackups?: number
  now?: number
}

export interface LegacyVaultResult {
  dir: string
  vaultPath: string
  header: Header
  dek: Buffer
  password: string
  recoveryCode: string | null
  backupPaths: string[]
}

const uuidBytes = (uuid: string) => Buffer.from(uuid.replace(/-/g, ''), 'hex')

/**
 * Builds a real, unlockable format-v1 or format-v2 vault (plus optional kept backups) using the
 * exact v1/v2 header encoding, DEK wrap, recovery seal, item payloads, and SQL schema.
 */
export async function buildLegacyVault(opts: LegacyVaultOptions): Promise<LegacyVaultResult> {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), 'stash-legacy-'))
  const vaultPath = join(dir, 'vault.db')
  const password = opts.password ?? 'legacy-pw'
  const vaultKind = opts.vaultKind ?? 1
  const withRecovery = vaultKind === 1 && (opts.withRecovery ?? true)
  const now = opts.now ?? 1_700_000_000_000
  const ts = new Date(now).toISOString()

  const dek = newDek()
  const params = { ...KDF_FLOOR, salt: randomBytes(32) }
  const kek = await deriveKek(password, params)

  const header: Header = {
    formatVersion: opts.version,
    vaultKind,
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
  kek.fill(0)

  let recoveryCode: string | null = null
  if (withRecovery) {
    const raw = opts.recoveryBytes ?? newRecoveryCode()
    const { sk, pk } = hpkeDeriveKeyPair(raw)
    sk.fill(0)
    const sealed = sealDekToRecovery(pk, H, dek)
    header.recoveryPk = pk
    header.recoveryEnc = sealed.enc
    header.recoveryCt = sealed.ct
    recoveryCode = encodeRecoveryCode(raw)
    if (!opts.recoveryBytes) raw.fill(0)
  }

  closeSync(openSync(vaultPath, 'wx', 0o600))
  const db = new Database(vaultPath, { fileMustExist: true })
  const k = subkeys(dek, header.vaultId)
  const backupPaths: string[] = []
  try {
    applyPragmas(db)
    const mac = headerMac(k.header, header)
    db.transaction(() => {
      db.pragma(`application_id = ${APPLICATION_ID}`)
      db.pragma(`user_version = ${opts.version}`)
      db.exec(`${VAULT_META_DDL};\n${ITEMS_DDL};`)
      db.prepare(
        `INSERT INTO vault_meta (singleton, magic, format_version, vault_kind, vault_id, kdf_alg,
           kdf_m_kib, kdf_t, kdf_p, kdf_salt, dek_wrap, recovery_pk, recovery_enc, recovery_ct,
           seal_count, header_mac)
         VALUES (1, 'stash-vault', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      ).run(
        header.formatVersion,
        header.vaultKind,
        header.vaultId,
        header.kdfAlg,
        header.kdfMKib,
        header.kdfT,
        header.kdfP,
        header.kdfSalt,
        header.dekWrap,
        header.recoveryPk,
        header.recoveryEnc,
        header.recoveryCt,
        mac,
      )
    })()

    const upsert = (id: Buffer, metaObj: object, secretObj: object, seals = 2) => {
      const mBlob = sealItem(
        k.meta,
        header.vaultId,
        id,
        'meta',
        Buffer.from(JSON.stringify(metaObj), 'utf8'),
      )
      const sBlob = sealItem(
        k.secret,
        header.vaultId,
        id,
        'secret',
        Buffer.from(JSON.stringify(secretObj), 'utf8'),
      )
      db.transaction(() => {
        db.prepare(
          `INSERT INTO items (id, meta, secret) VALUES (?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET meta = excluded.meta, secret = excluded.secret`,
        ).run(id, mBlob, sBlob)
        header.sealCount += seals
        const m = headerMac(k.header, header)
        db.prepare('UPDATE vault_meta SET seal_count = ?, header_mac = ? WHERE singleton = 1').run(
          header.sealCount,
          m,
        )
      })()
    }

    const pid = randomUUID()
    const pidBytes = uuidBytes(pid)
    upsert(
      pidBytes,
      { kind: 'project', name: 'acme-api', pinned: true, createdAt: ts, updatedAt: ts },
      {},
    )
    upsert(
      uuidBytes(randomUUID()),
      {
        kind: 'environment',
        projectId: pid,
        name: 'dev',
        keys: ['API_KEY', 'DB_URL'],
        rotated: { API_KEY: ts, DB_URL: ts },
        createdAt: ts,
        updatedAt: ts,
      },
      { values: { API_KEY: 'dev-secret-123', DB_URL: 'postgres://localhost/dev' } },
    )
    upsert(
      uuidBytes(randomUUID()),
      {
        kind: 'environment',
        projectId: pid,
        name: 'prod',
        keys: ['API_KEY'],
        rotated: { API_KEY: ts },
        createdAt: ts,
        updatedAt: ts,
      },
      { values: { API_KEY: 'prod-secret-999' } },
    )

    const loginId = uuidBytes(randomUUID())
    const loginMeta = {
      kind: 'login',
      title: 'GitHub',
      username: 'alice@example.com',
      url: 'https://github.com',
      hasTotp: true,
      createdAt: ts,
      updatedAt: ts,
    }
    const loginSecret = {
      password: 'correct-horse-battery-staple',
      totp: { secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA1' },
      notes: 'Primary account',
    }
    upsert(loginId, loginMeta, loginSecret)

    const backupCount = opts.keptBackups ?? 0
    if (backupCount >= 1) {
      const b1 = join(dir, `vault.db.bak.${now + 1000}`)
      db.prepare('VACUUM INTO ?').run(b1)
      if (process.platform !== 'win32') chmodSync(b1, 0o600)
      backupPaths.push(b1)
    }

    upsert(
      uuidBytes(randomUUID()),
      {
        kind: 'login',
        title: 'AWS Console',
        username: 'ops@example.com',
        url: 'https://console.aws.amazon.com',
        hasTotp: false,
        createdAt: ts,
        updatedAt: ts,
      },
      { password: 'aws-console-password', notes: '' },
    )

    if (backupCount >= 2) {
      const b2 = join(dir, `vault.db.bak.${now + 2000}`)
      db.prepare('VACUUM INTO ?').run(b2)
      if (process.platform !== 'win32') chmodSync(b2, 0o600)
      backupPaths.push(b2)
    }

    const noteId = uuidBytes(randomUUID())
    upsert(
      noteId,
      { kind: 'note', title: 'Runbook', projectId: pid, createdAt: ts, updatedAt: ts },
      { body: '# Recovery Runbook\nRotate credentials quarterly.' },
    )

    if (opts.damageLowestId) {
      const damagedId = Buffer.from('00000000000040008000000000000001', 'hex')
      const badMeta = Buffer.alloc(92, 0xa5)
      const badSecret = Buffer.alloc(92, 0x5a)
      db.transaction(() => {
        db.prepare('INSERT INTO items (id, meta, secret) VALUES (?, ?, ?)').run(
          damagedId,
          badMeta,
          badSecret,
        )
        header.sealCount += 2
        const m = headerMac(k.header, header)
        db.prepare('UPDATE vault_meta SET seal_count = ?, header_mac = ? WHERE singleton = 1').run(
          header.sealCount,
          m,
        )
      })()
    }

    for (let i = 3; i <= backupCount; i++) {
      const bi = join(dir, `vault.db.bak.${now + i * 1000}`)
      db.prepare('VACUUM INTO ?').run(bi)
      if (process.platform !== 'win32') chmodSync(bi, 0o600)
      backupPaths.push(bi)
      if (i === backupCount) {
        // Bump live vault sealCount via one extra update so live differs from final backup.
        upsert(
          noteId,
          { kind: 'note', title: 'Runbook', projectId: pid, createdAt: ts, updatedAt: ts },
          { body: '# Recovery Runbook\nRotate credentials quarterly.\nChecked.' },
        )
      }
    }
  } finally {
    zeroSubkeys(k)
    db.close()
  }

  return { dir, vaultPath, header, dek, password, recoveryCode, backupPaths }
}

/**
 * Copies the checked-in v1 fixture vault and its 3 kept backups into a fresh temp directory
 * so upgrade/atomicity tests run against immutable checked-in test data.
 */
export function copyCheckedInV1Fixture(): {
  dir: string
  vaultPath: string
  backupPaths: string[]
} {
  const dir = mkdtempSync(join(tmpdir(), 'stash-v1-fixture-'))
  const vaultPath = join(dir, 'vault.db')
  copyFileSync(join(FIXTURE_DIR, 'v1-vault.db'), vaultPath)
  if (process.platform !== 'win32') chmodSync(vaultPath, 0o600)
  const backupPaths: string[] = []
  for (let i = 1; i <= 3; i++) {
    const dest = join(dir, `vault.db.bak.${1_700_000_000_000 + i * 1000}`)
    copyFileSync(join(FIXTURE_DIR, `v1-vault.bak.${i}.db`), dest)
    if (process.platform !== 'win32') chmodSync(dest, 0o600)
    backupPaths.push(dest)
  }
  return { dir, vaultPath, backupPaths }
}
