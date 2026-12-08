// ADR 0002: before any recovery crypto, the stored fields must be exactly 32, 32, and 48 bytes,
// or all absent. Anything else is CORRUPT_VAULT.
import { CryptoError } from './errors'

export function checkRecoveryFields(
  pk: Buffer | null,
  enc: Buffer | null,
  ct: Buffer | null,
): void {
  if (pk === null && enc === null && ct === null) return
  if (pk?.length === 32 && enc?.length === 32 && ct?.length === 48) return
  throw new CryptoError('CORRUPT_VAULT')
}
