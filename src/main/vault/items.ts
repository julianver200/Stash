// Item payloads (docs/technical/database.md, Data): UTF-8 JSON inside the sealed blobs,
// validated with Zod on write and on read. item_format = 1; timestamps are ISO-8601 UTC.
import { z } from 'zod'

const iso = z.iso.datetime()
const isoDate = z.iso.date()
const KeyName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_.-]{0,255}$/)
  .refine((k) => k !== '__proto__')

export const ProjectMeta = z.strictObject({
  kind: z.literal('project'),
  name: z.string().min(1).max(128),
  pinned: z.boolean(),
  createdAt: iso,
  updatedAt: iso,
})
export const EnvMeta = z
  .strictObject({
    kind: z.literal('environment'),
    projectId: z.uuid(),
    name: z.string().min(1).max(64),
    keys: z.array(KeyName).max(5000),
    rotated: z.record(KeyName, iso),
    expires: z.record(KeyName, isoDate).optional(),
    historyAt: z.record(KeyName, z.array(iso).max(10)).optional(),
    createdAt: iso,
    updatedAt: iso,
    lastCopiedAt: iso.optional(),
  })
  .superRefine((m, ctx) => {
    if (!m.expires) return
    const live = new Set(m.keys)
    for (const k of Object.keys(m.expires)) {
      if (!live.has(k)) {
        ctx.addIssue({
          code: 'custom',
          message: `expires key ${k} not present in keys`,
        })
      }
    }
  })
export const LoginMeta = z.strictObject({
  kind: z.literal('login'),
  title: z.string().min(1).max(256),
  username: z.string().max(512),
  url: z.string().max(2048),
  hasTotp: z.boolean(),
  expiresAt: isoDate.optional(),
  historyAt: z
    .strictObject({
      password: z.array(iso).max(10).optional(),
      totp: z.array(iso).max(10).optional(),
    })
    .optional(),
  createdAt: iso,
  updatedAt: iso,
  lastCopiedAt: iso.optional(),
})
export const NoteMeta = z.strictObject({
  kind: z.literal('note'),
  title: z.string().min(1).max(256),
  projectId: z.uuid().optional(),
  createdAt: iso,
  updatedAt: iso,
})
export const ItemMeta = z.discriminatedUnion('kind', [ProjectMeta, EnvMeta, LoginMeta, NoteMeta])
export type ItemMeta = z.infer<typeof ItemMeta>

export const ProjectSecret = z.strictObject({})
const ValueHistoryItem = z.strictObject({ value: z.string().max(65536), replacedAt: iso })
export const EnvSecret = z.strictObject({
  values: z.record(KeyName, z.string().max(65536)),
  history: z.record(KeyName, z.array(ValueHistoryItem).max(10)).optional(),
})
export const Totp = z.strictObject({
  secret: z.string().min(1).max(256),
  digits: z.union([z.literal(6), z.literal(7), z.literal(8)]),
  period: z.number().int().min(1).max(300),
  algorithm: z.enum(['SHA1', 'SHA256', 'SHA512']),
})
export const LoginSecret = z.strictObject({
  password: z.string().max(65536),
  totp: Totp.optional(),
  notes: z.string().max(65536),
  passwordHistory: z.array(ValueHistoryItem).max(10).optional(),
  totpHistory: z
    .array(z.strictObject({ value: Totp, replacedAt: iso }))
    .max(10)
    .optional(),
})
export const NoteSecret = z.strictObject({ body: z.string().max(1_048_576) })

export const SECRET_SCHEMA = {
  project: ProjectSecret,
  environment: EnvSecret,
  login: LoginSecret,
  note: NoteSecret,
} as const

export type Totp = z.infer<typeof Totp>
export type EnvMeta = z.infer<typeof EnvMeta>
export type LoginMeta = z.infer<typeof LoginMeta>
export type EnvSecret = z.infer<typeof EnvSecret>
export type LoginSecret = z.infer<typeof LoginSecret>
export type NoteSecret = z.infer<typeof NoteSecret>

export const uuidToBytes = (id: string): Buffer => Buffer.from(id.replace(/-/g, ''), 'hex')
export const bytesToUuid = (b: Buffer): string => {
  const h = b.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** Unique names compare case-insensitively after trimming (PRD AC-45). */
export const sameName = (a: string, b: string): boolean =>
  a.trim().normalize('NFC').toLocaleLowerCase('en') ===
  b.trim().normalize('NFC').toLocaleLowerCase('en')
