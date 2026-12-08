// The IPC gateway: origin -> schema -> state -> rate limit -> handler -> reply, fail-closed
// (docs/technical/ipc.md, Gateway contract). Pure: Electron wiring lives in register.ts.
import {
  CHANNELS,
  type ChannelInput,
  type ChannelName,
  type ChannelResults,
  type State,
} from '../../shared/ipc/channels'
import { isErrorCode, type ErrorCode, type ErrorDetail, type Reply } from '../../shared/ipc/errors'
import { TokenBucket } from './rate-limit'

/** A handler's way to answer with a code from the closed list. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly detail?: ErrorDetail,
  ) {
    super(code)
    this.name = 'AppError'
  }
}

/** Returned for a request from a foreign origin: the caller must send no reply at all. */
export const DROP = Symbol('drop')

export type Handler<C extends ChannelName> = (
  input: ChannelInput<C>,
) => ChannelResults[C] | Promise<ChannelResults[C]>

export interface GatewayDeps {
  state: () => State
  isTrustedOrigin: (url: string | undefined) => boolean
  now?: () => number
  log?: (event: string, fields: Record<string, string | number>) => void
}

const STATE_CODE: Record<State, ErrorCode> = {
  LOCKED: 'LOCKED',
  UNINIT: 'UNINITIALIZED',
  UNLOCKING: 'BUSY',
  UNLOCKED: 'WRONG_STATE',
}

export function createGateway(deps: GatewayDeps) {
  const now = deps.now ?? Date.now
  const log = deps.log ?? (() => {})
  const handlers = new Map<ChannelName, Handler<ChannelName>>()
  const buckets = new Map<ChannelName, TokenBucket>()

  function register<C extends ChannelName>(channel: C, handler: Handler<C>): void {
    if (!(channel in CHANNELS)) throw new Error(`unknown channel ${channel}`)
    handlers.set(channel, handler as unknown as Handler<ChannelName>)
  }

  async function dispatch(
    channel: ChannelName,
    senderUrl: string | undefined,
    raw: unknown,
  ): Promise<Reply<unknown> | typeof DROP> {
    const started = now()
    const reply = await run(channel, senderUrl, raw)
    // Codes and timings only, never values, IDs, names, or paths (ARCHITECTURE.md 8.5).
    if (reply !== DROP) {
      log('ipc', { channel, code: reply.ok ? 'ok' : reply.code, ms: Math.round(now() - started) })
    }
    return reply
  }

  async function run(
    channel: ChannelName,
    senderUrl: string | undefined,
    raw: unknown,
  ): Promise<Reply<unknown> | typeof DROP> {
    // 1. Origin: drop silently.
    if (!deps.isTrustedOrigin(senderUrl)) {
      log('ipc.drop', { channel })
      return DROP
    }
    const def = CHANNELS[channel]
    const handler = handlers.get(channel)
    if (!def || !handler) return { ok: false, code: 'INVALID_INPUT' }
    // 2. Schema.
    const parsed = def.input.safeParse(raw)
    if (!parsed.success) return { ok: false, code: 'INVALID_INPUT' }
    // 3. State.
    const state = deps.state()
    if (!def.states.includes(state)) return { ok: false, code: STATE_CODE[state] }
    // 4. Rate limit.
    if (def.rateLimited) {
      let b = buckets.get(channel)
      if (!b) buckets.set(channel, (b = new TokenBucket(now)))
      if (!b.take()) return { ok: false, code: 'RATE_LIMITED' }
    }
    // 5 and 6. Handler and reply. Internal errors become IO and are logged without their message.
    try {
      const data = await handler(parsed.data as never)
      return { ok: true, data }
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code
      if (isErrorCode(code)) {
        const detail = e instanceof AppError ? e.detail : undefined
        return detail ? { ok: false, code, detail } : { ok: false, code }
      }
      log('ipc.error', { channel, kind: (e as Error | null)?.name ?? 'unknown' })
      return { ok: false, code: 'IO' }
    }
  }

  return { register, dispatch, registered: () => [...handlers.keys()] }
}

export type Gateway = ReturnType<typeof createGateway>
