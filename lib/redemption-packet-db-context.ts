import { AsyncLocalStorage } from 'node:async_hooks'

const key = Symbol.for('ecfc.redemptionPacketDbScope.v1')
const cache = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<object> }
const context = cache[key] ??= new AsyncLocalStorage<object>()

export function withRedemptionPacketDb<T, C extends object>(client: C, work: () => T): T {
  return context.run(client, work)
}

export function withRedemptionPacketDbRouting<C extends object>(defaultClient: C): C {
  return new Proxy(defaultClient, {
    get(target, property) {
      const owner = context.getStore() ?? target
      const value = Reflect.get(owner, property, owner)
      return typeof value === 'function' ? value.bind(owner) : value
    },
  })
}

export function boundedRedemptionPacketDatabaseUrl(value: string): string {
  const url = new URL(value)
  if (url.protocol !== 'mysql:') throw new Error('Invalid packet database protocol')
  url.searchParams.set('connection_limit', '4')
  url.searchParams.set('pool_timeout', '2')
  return url.toString()
}
