// The metadata the renderer holds (ARCHITECTURE.md section 5): never a secret field.
export type ItemKind = 'project' | 'environment' | 'login' | 'note'
export type StrengthLevel = 'weak' | 'fair' | 'strong'

export interface Meta {
  id: string
  kind: ItemKind
  title?: string
  username?: string
  url?: string
  projectId?: string
  name?: string
  keys?: string[]
  rotated?: Record<string, string>
  expiresAt?: string
  expires?: Record<string, string>
  historyAt?: { password?: string[]; totp?: string[] } | Record<string, string[]>
  passwordStrength?: StrengthLevel
  weak?: boolean
  reused?: boolean
  pinned?: boolean
  hasTotp?: boolean
  createdAt?: string
  updatedAt?: string
  lastCopiedAt?: string
  damaged?: boolean
  /** In the 8 s undo window: when the delete commits (AC-22). */
  voidUntil?: string
}
