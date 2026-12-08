/** Error codes the crypto core can raise. They map onto the closed IPC list in docs/technical/ipc.md. */
export type CryptoErrorCode =
  'CORRUPT_ENTRY' | 'CORRUPT_VAULT' | 'WRONG_PASSWORD' | 'WRONG_RECOVERY_CODE' | 'RECOVERY_TYPO'

/** Carries a code only. Messages never contain values, keys, or names (ARCHITECTURE.md 8.5). */
export class CryptoError extends Error {
  constructor(readonly code: CryptoErrorCode) {
    super(code)
    this.name = 'CryptoError'
  }
}

export function assertLength(buf: Buffer, len: number, what: string): void {
  if (!Buffer.isBuffer(buf) || buf.length !== len) {
    throw new RangeError(`${what} must be ${len} bytes`)
  }
}
