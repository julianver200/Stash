// The single channel map (rules.md IPC). A channel exists only if it has a row in
// docs/technical/ipc.md and is covered by src/main/ipc/catalog.test.ts.
import { z } from 'zod'
import type { Meta, StrengthLevel } from './meta'
import {
  Empty,
  RecoveryCode,
  Field,
  Group,
  HistoryField,
  Id,
  IsoDate,
  KeyName,
  PassphraseSeparator,
  Password,
  PasteText,
  Theme,
  Title,
  Value,
} from './schemas'

export type State = 'UNINIT' | 'LOCKED' | 'UNLOCKING' | 'UNLOCKED'
export const ANY: readonly State[] = ['UNINIT', 'LOCKED', 'UNLOCKING', 'UNLOCKED']

export interface ChannelDef<S extends z.ZodType = z.ZodType> {
  input: S
  states: readonly State[]
  rateLimited?: boolean
}

const def = <S extends z.ZodType>(input: S, states: readonly State[], rateLimited = false) => ({
  input,
  states,
  rateLimited,
})

export const CHANNELS = {
  'vault:status': def(Empty, ANY),
  'vault:create': def(z.strictObject({ password: Password }), ['UNINIT']),
  'vault:confirm-recovery': def(z.strictObject({ groups: z.tuple([Group, Group]) }), [
    'UNINIT',
    'LOCKED',
    'UNLOCKED',
  ]),
  'vault:cancel-pending': def(Empty, ['UNINIT', 'LOCKED', 'UNLOCKED']),
  'vault:unlock': def(z.strictObject({ password: Password }), ['LOCKED']),
  'vault:lock': def(Empty, ANY),
  'settings:get': def(Empty, ANY),
  'settings:set': def(
    z.strictObject({
      theme: Theme.optional(),
      autoLockMinutes: z.number().int().min(1).max(60).optional(),
      launchAtLogin: z.boolean().optional(),
    }),
    ANY,
  ),
  'entry:list': def(Empty, ['UNLOCKED']),
  'entry:reveal': def(
    z.strictObject({
      id: Id,
      field: Field,
      key: KeyName.optional(),
      historyIndex: z.number().int().min(0).max(9).optional(),
    }),
    ['UNLOCKED'],
    true,
  ),
  'entry:copy': def(
    z.strictObject({
      id: Id,
      field: Field,
      key: KeyName.optional(),
      part: z
        .strictObject({
          kind: z.enum(['code', 'link']),
          index: z.number().int().min(0).max(4999),
        })
        .optional(),
      historyIndex: z.number().int().min(0).max(9).optional(),
    }),
    ['UNLOCKED'],
    true,
  ),
  'login:save': def(
    z.strictObject({
      id: Id.optional(),
      title: Title,
      username: z.string().max(512).optional(),
      url: z.string().max(2048).optional(),
      password: Value.optional(),
      totp: z
        .strictObject({ uri: z.string().max(2048) })
        .nullable()
        .optional(),
      notes: Value.optional(),
      expiresAt: IsoDate.nullable().optional(),
    }),
    ['UNLOCKED'],
  ),
  'note:save': def(
    z
      .strictObject({
        id: Id.optional(),
        title: Title,
        projectId: Id.optional(),
        body: z.string().max(1_048_576).optional(),
      })
      .refine((x) => x.id !== undefined || x.projectId !== undefined, {
        message: 'projectId is required for a new note',
      }),
    ['UNLOCKED'],
  ),
  'project:save': def(
    z.strictObject({
      id: Id.optional(),
      name: z.string().trim().min(1).max(128),
      pinned: z.boolean().optional(),
    }),
    ['UNLOCKED'],
  ),
  'env:save': def(
    z.strictObject({
      id: Id.optional(),
      projectId: Id,
      name: z.string().trim().min(1).max(64),
      rows: z
        .array(
          z.strictObject({
            key: KeyName,
            value: Value.optional(),
            expiresAt: IsoDate.nullable().optional(),
            renamedFrom: KeyName.optional(),
          }),
        )
        .max(5000),
    }),
    ['UNLOCKED'],
  ),
  'entry:duplicate': def(z.strictObject({ id: Id }), ['UNLOCKED']),
  'env:duplicate': def(
    z.strictObject({
      id: Id,
      name: z.string().trim().min(1).max(64),
      copyValues: z.boolean(),
    }),
    ['UNLOCKED'],
  ),
  'entry:restore-history': def(
    z.strictObject({
      id: Id,
      field: HistoryField,
      key: KeyName.optional(),
      index: z.number().int().min(0).max(9),
    }),
    ['UNLOCKED'],
  ),
  'entry:delete-history': def(
    z.strictObject({
      id: Id,
      field: HistoryField.optional(),
      key: KeyName.optional(),
      index: z.number().int().min(0).max(9).optional(),
    }),
    ['UNLOCKED'],
  ),
  'env:paste-preview': def(z.strictObject({ text: PasteText }), ['UNLOCKED']),
  'env:import-paste': def(z.strictObject({ id: Id, text: PasteText }), ['UNLOCKED']),
  'env:copy-as-dotenv': def(
    z.strictObject({ id: Id, confirmed: z.literal(true).optional() }),
    ['UNLOCKED'],
    true,
  ),
  'env:diff': def(z.strictObject({ left: Id, right: Id }), ['UNLOCKED']),
  'env:move-key': def(
    z.strictObject({ from: Id, to: Id, key: KeyName, replace: z.literal(true).optional() }),
    ['UNLOCKED'],
  ),
  'entry:totp': def(z.strictObject({ id: Id }), ['UNLOCKED'], true),
  'generator:generate': def(
    z.union([
      z.strictObject({
        length: z.number().int().min(8).max(128),
        sets: z.strictObject({
          upper: z.boolean(),
          lower: z.boolean(),
          digits: z.boolean(),
          symbols: z.boolean(),
        }),
        format: z.enum(['chars', 'hex', 'base64']),
      }),
      z.strictObject({
        format: z.literal('passphrase'),
        words: z.number().int().min(4).max(12),
        separator: PassphraseSeparator,
        capitalize: z.boolean(),
      }),
    ]),
    ['UNLOCKED'],
  ),
  'password:strength': def(z.strictObject({ password: Value }), ['UNLOCKED']),
  'entry:delete': def(z.strictObject({ ids: z.array(Id).min(1).max(500) }), ['UNLOCKED']),
  'env:delete': def(z.strictObject({ id: Id }), ['UNLOCKED']),
  'project:delete': def(z.strictObject({ id: Id }), ['UNLOCKED']),
  'entry:undo-delete': def(z.strictObject({ ids: z.array(Id).min(1).max(500) }), ['UNLOCKED']),
  'app:editor-dirty': def(z.strictObject({ dirty: z.boolean() }), ['UNLOCKED']),
  'app:keep-unlocked': def(Empty, ['UNLOCKED']),
  // Quit from Settings or upgrade failure card (AC-81): allowed in any state.
  'app:quit': def(Empty, ANY),
  'hotkey:set': def(z.strictObject({ accelerator: z.string().min(1).max(64) }), ANY),
  'app:platform-notices': def(Empty, ANY),
  'vault:change-password': def(z.strictObject({ current: Password, next: Password }), ['UNLOCKED']),
  'vault:unlock-recovery': def(z.strictObject({ code: RecoveryCode, newPassword: Password }), [
    'LOCKED',
  ]),
  'vault:regenerate-recovery': def(z.strictObject({ password: Password }), ['UNLOCKED']),
  'backup:list': def(Empty, ['UNLOCKED', 'LOCKED']),
  'backup:restore': def(
    z
      .strictObject({
        index: z.number().int().min(1).max(7).optional(),
        preUpgrade: z.literal(true).optional(),
      })
      .refine((x) => (x.index !== undefined) !== (x.preUpgrade === true)),
    ['UNLOCKED', 'LOCKED'],
  ),
  'vault:set-aside-damaged': def(Empty, ['LOCKED']),
  'vault:export': def(z.strictObject({ exportPassword: Password }), ['UNLOCKED']),
  'vault:import': def(Empty, ['UNLOCKED']),
  'vault:import-unlock': def(z.strictObject({ importId: Id, password: Password }), ['UNLOCKED']),
} as const satisfies Record<string, ChannelDef>

export type ChannelName = keyof typeof CHANNELS
export type ChannelInput<C extends ChannelName> = z.infer<(typeof CHANNELS)[C]['input']>

/** Main-to-renderer events, delivered through stashApi.on<Name>(callback). */
export const EVENTS = [
  'event:locked',
  'event:theme-changed',
  'event:clipboard-cleared',
  'event:autolock-warning',
  'event:focus-search',
  'event:vault-health-updated',
] as const
export type EventName = (typeof EVENTS)[number]

export interface VaultStatus {
  state: State
  hasRecovery: boolean
  backoffSeconds: number
  lastLock: { reason: LockReason; discardedEdit: boolean } | null
}
export type LockReason = 'idle' | 'suspend' | 'lock-screen' | 'manual' | 'tray' | 'quit'

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  autoLockMinutes: number
  hotkey: string
  launchAtLogin: boolean
}

/** The result type of each channel. */
export interface ChannelResults {
  'vault:status': VaultStatus
  'vault:create': { groups: string[]; confirm: [number, number] }
  'vault:confirm-recovery': Record<string, never>
  'vault:cancel-pending': Record<string, never>
  'vault:unlock': Record<string, never>
  'vault:lock': Record<string, never>
  'settings:get': Settings
  'settings:set': Record<string, never>
  'entry:list': { items: Meta[]; passwordCheckPending: boolean }
  'entry:reveal': { value: string; hidesInSeconds: number }
  'entry:copy': { clearsInSeconds: number }
  'login:save': { id: string }
  'note:save': { id: string }
  'project:save': { id: string }
  'env:save': { id: string }
  'entry:duplicate': { id: string }
  'env:duplicate': { id: string }
  'entry:restore-history': Record<string, never>
  'entry:delete-history': Record<string, never>
  'env:paste-preview': {
    keys: string[]
    count: number
    warnings: {
      line: number
      code: 'DUPLICATE' | 'UNPARSABLE' | 'INVALID_KEY' | 'VALUE_TOO_LARGE'
      otherLine?: number
    }[]
  }
  'env:import-paste': { saved: number; skipped: number }
  'env:copy-as-dotenv': { keyCount: number; clearsInSeconds: number }
  'env:diff': { rows: { key: string; mark: 'added' | 'removed' | 'changed' | 'same' }[] }
  'env:move-key': Record<string, never>
  'entry:totp': { code: string; secondsLeft: number; period: number }
  'generator:generate': { value: string }
  'password:strength': { level: StrengthLevel | null }
  'entry:delete': { undoSeconds: number }
  'env:delete': { undoSeconds: number }
  'project:delete': { undoSeconds: number }
  'entry:undo-delete': Record<string, never>
  'app:editor-dirty': Record<string, never>
  'app:keep-unlocked': Record<string, never>
  'app:quit': Record<string, never>
  'hotkey:set': Record<string, never>
  'vault:change-password': Record<string, never>
  'vault:unlock-recovery': { groups: string[]; confirm: [number, number] }
  'vault:regenerate-recovery': { groups: string[]; confirm: [number, number] }
  'backup:list': {
    backups: { index: number; createdAt: string; verified: boolean; preUpgrade?: boolean }[]
  }
  'backup:restore': Record<string, never>
  'vault:set-aside-damaged': Record<string, never>
  'vault:export': Record<string, never>
  'vault:import': { importId: string; itemCountHidden: true }
  'vault:import-unlock': { imported: number; damaged: number; renamed: number }
  'app:platform-notices': {
    notices: ('wayland-hotkey' | 'gnome-tray' | 'linux-screen-lock' | 'hotkey-failed')[]
  }
}

export interface EventPayloads {
  'event:locked': { reason: LockReason }
  'event:theme-changed': { theme: 'light' | 'dark' }
  'event:clipboard-cleared': Record<string, never>
  'event:autolock-warning': { secondsLeft: number; dirty: boolean }
  'event:focus-search': Record<string, never>
  'event:vault-health-updated': Record<string, never>
}
