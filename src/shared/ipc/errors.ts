/** The closed list of IPC error codes (docs/technical/ipc.md, Error codes). */
export const ERROR_CODES = [
  'LOCKED',
  'UNINITIALIZED',
  'BUSY',
  'WRONG_STATE',
  'INVALID_INPUT',
  'WRONG_PASSWORD',
  'WRONG_RECOVERY_CODE',
  'RECOVERY_TYPO',
  'CONFIRM_MISMATCH',
  'BACKOFF',
  'NOT_FOUND',
  'CORRUPT_ENTRY',
  'CORRUPT_VAULT',
  'NOT_A_VAULT',
  'NEWER_VERSION',
  'MIGRATION_FAILED',
  'NEEDS_CONFIRM',
  'NAME_TAKEN',
  'KEY_EXISTS',
  'LAST_ENVIRONMENT',
  'RATE_LIMITED',
  'HOTKEY_CONFLICT',
  'FILE_TOO_LARGE',
  'IO',
  'CANCELLED',
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]

/** Only non-secret numbers ever travel in `detail` (for example seconds or a key count). */
export type ErrorDetail = Record<string, number>

export type Reply<T> = { ok: true; data: T } | { ok: false; code: ErrorCode; detail?: ErrorDetail }

export const isErrorCode = (c: unknown): c is ErrorCode =>
  typeof c === 'string' && (ERROR_CODES as readonly string[]).includes(c)
