// The window.stashApi shape: one function per channel, one subscription per event.
import type {
  ChannelInput,
  ChannelName,
  ChannelResults,
  EventName,
  EventPayloads,
} from './channels'
import type { Reply } from './errors'

/** 'vault:confirm-recovery' -> 'vaultConfirmRecovery'; 'event:theme-changed' -> 'onThemeChanged'. */
export const methodName = (channel: string): string => {
  const [domain, action] = channel.split(':') as [string, string]
  const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
  if (domain === 'event') {
    const a = camel(action)
    return 'on' + a[0]!.toUpperCase() + a.slice(1)
  }
  const a = camel(action)
  return camel(domain) + a[0]!.toUpperCase() + a.slice(1)
}

type CamelChannel<S extends string> = S extends `${infer D}:${infer A}`
  ? `${Camel<D>}${Capitalize<Camel<A>>}`
  : never
type Camel<S extends string> = S extends `${infer H}-${infer T}` ? `${H}${Capitalize<Camel<T>>}` : S
type EventMethod<S extends string> = S extends `event:${infer A}`
  ? `on${Capitalize<Camel<A>>}`
  : never

export type StashApi = {
  [C in ChannelName as CamelChannel<C>]: (
    input: ChannelInput<C>,
  ) => Promise<Reply<ChannelResults[C]>>
} & {
  [E in EventName as EventMethod<E>]: (cb: (payload: EventPayloads[E]) => void) => () => void
}
