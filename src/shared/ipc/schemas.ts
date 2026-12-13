// Shared Zod building blocks (docs/technical/ipc.md, Shared Zod building blocks).
import { z } from 'zod'

export const Id = z.uuid({ version: 'v4' })
export const Password = z.string().min(1).max(1024)
export const RecoveryCode = z.string().max(128)
export const Group = z.strictObject({
  index: z.number().int().min(1).max(14),
  // Crockford, plus O, I, and L, which main reads as 0, 1, and 1. U is never valid.
  value: z.string().regex(/^[0-9A-TV-Z]{4}$/i),
})
// __proto__ is refused: as a plain-object key it would be dropped silently (Stage 3 review).
export const KeyName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_.-]{0,255}$/)
  .refine((k) => k !== '__proto__')
export const Value = z.string().max(65536)
export const Title = z.string().trim().min(1).max(256)
export const PasteText = z.string().max(1_048_576)
export const Field = z.enum(['password', 'username', 'url', 'notes', 'totp', 'value', 'body'])
export const HistoryField = z.enum(['password', 'totp', 'value'])
export const IsoDate = z.iso.date()
export const PassphraseSeparator = z.enum(['-', ' ', '.', '_'])
export const Theme = z.enum(['system', 'light', 'dark'])
export const Empty = z.strictObject({})
