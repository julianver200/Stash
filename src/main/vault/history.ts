// Per-field secret value history retention and metadata summary (ADR 0006, AC-75, AC-82).
import type { EnvMeta, EnvSecret, LoginMeta, LoginSecret, Totp } from './items'

export const MAX_FIELD_HISTORY = 10
export const MAX_ENTRY_HISTORY_BYTES = 256 * 1024

export interface HistoryEntry<T = string> {
  value: T
  replacedAt: string
}

export function pushHistory<T>(
  list: readonly HistoryEntry<T>[] | undefined,
  value: T,
  replacedAt: string,
): HistoryEntry<T>[] {
  return [{ value, replacedAt }, ...(list ?? [])].slice(0, MAX_FIELD_HISTORY)
}

export function mergeHistory<T>(
  a: readonly HistoryEntry<T>[] | undefined,
  b: readonly HistoryEntry<T>[] | undefined,
): HistoryEntry<T>[] {
  return [...(a ?? []), ...(b ?? [])]
    .sort((x, y) => Date.parse(y.replacedAt) - Date.parse(x.replacedAt))
    .slice(0, MAX_FIELD_HISTORY)
}

export const sameTotp = (a: Totp | undefined, b: Totp | undefined): boolean => {
  if (!a || !b) return a === b
  return (
    a.secret === b.secret &&
    a.digits === b.digits &&
    a.period === b.period &&
    a.algorithm === b.algorithm
  )
}

export function pruneLoginHistory(secret: LoginSecret): LoginSecret {
  const pw = secret.passwordHistory ? secret.passwordHistory.slice(0, MAX_FIELD_HISTORY) : []
  const totp = secret.totpHistory ? secret.totpHistory.slice(0, MAX_FIELD_HISTORY) : []
  const payload = () => ({
    ...(pw.length ? { passwordHistory: pw } : {}),
    ...(totp.length ? { totpHistory: totp } : {}),
  })
  while (
    (pw.length > 0 || totp.length > 0) &&
    Buffer.byteLength(JSON.stringify(payload()), 'utf8') > MAX_ENTRY_HISTORY_BYTES
  ) {
    const pwOld = pw.at(-1)
    const totpOld = totp.at(-1)
    if (!totpOld || (pwOld && Date.parse(pwOld.replacedAt) <= Date.parse(totpOld.replacedAt))) {
      pw.pop()
    } else {
      totp.pop()
    }
  }
  const { passwordHistory: _ph, totpHistory: _th, ...rest } = secret
  void _ph
  void _th
  return { ...rest, ...payload() }
}

export function pruneEnvHistory(secret: EnvSecret): EnvSecret {
  const clean: Record<string, HistoryEntry<string>[]> = {}
  if (secret.history) {
    for (const key of Object.keys(secret.history)) {
      const list = secret.history[key]
      if (list?.length) clean[key] = list.slice(0, MAX_FIELD_HISTORY)
    }
  }
  while (
    Object.keys(clean).length > 0 &&
    Buffer.byteLength(JSON.stringify(clean), 'utf8') > MAX_ENTRY_HISTORY_BYTES
  ) {
    let oldestKey: string | null = null
    let oldestTs = Infinity
    for (const key of Object.keys(clean)) {
      const tail = clean[key]!.at(-1)
      if (!tail) continue
      const ts = Date.parse(tail.replacedAt)
      if (ts < oldestTs) {
        oldestTs = ts
        oldestKey = key
      }
    }
    if (!oldestKey) break
    clean[oldestKey]!.pop()
    if (clean[oldestKey]!.length === 0) delete clean[oldestKey]
  }
  const { history: _h, ...rest } = secret
  void _h
  return Object.keys(clean).length ? { ...rest, history: clean } : rest
}

export function loginHistoryAt(secret: LoginSecret): LoginMeta['historyAt'] | undefined {
  const password = secret.passwordHistory?.map((x) => x.replacedAt)
  const totp = secret.totpHistory?.map((x) => x.replacedAt)
  if (!password?.length && !totp?.length) return undefined
  return {
    ...(password?.length ? { password } : {}),
    ...(totp?.length ? { totp } : {}),
  }
}

export function envHistoryAt(secret: EnvSecret): EnvMeta['historyAt'] | undefined {
  if (!secret.history) return undefined
  const out: Record<string, string[]> = {}
  for (const key of Object.keys(secret.history)) {
    const list = secret.history[key]
    if (list?.length) out[key] = list.map((x) => x.replacedAt)
  }
  return Object.keys(out).length ? out : undefined
}
