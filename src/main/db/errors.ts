// Errors a caller of the vault repo can see (docs/technical/database.md, Interfaces).
import { CryptoError } from '../crypto/errors'

export type DbErrorCode =
  | 'NOT_A_VAULT'
  | 'CORRUPT_VAULT'
  | 'NEWER_VERSION'
  | 'FILE_TOO_LARGE'
  | 'EXISTS'
  | 'NOT_FOUND'
  | 'WRONG_STATE'
  | 'FULL'
  | 'IO'

/** Carries a code only; messages never hold values, IDs, names, or paths (ARCHITECTURE.md 8.5). */
export class DbError extends Error {
  constructor(readonly code: DbErrorCode) {
    super(code)
    this.name = 'DbError'
  }
}

/** Maps anything thrown by SQLite or the file system onto the closed code list. */
export function toDbError(e: unknown): DbError | CryptoError {
  if (e instanceof DbError || e instanceof CryptoError) return e
  const code = (e as { code?: unknown } | null)?.code
  if (code === 'SQLITE_FULL' || code === 'ENOSPC') return new DbError('FULL')
  if (typeof code === 'string' && /^SQLITE_(CORRUPT|NOTADB)/.test(code)) {
    return new DbError('CORRUPT_VAULT')
  }
  return new DbError('IO')
}
