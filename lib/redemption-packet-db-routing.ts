// The Prisma facade has existing client-transitive importers. Keep the Node
// AsyncLocalStorage constructor in the packet route's server-only dependency.
export const redemptionPacketDbContextKey = Symbol.for('ecfc.redemptionPacketDbScope.v1')
type PacketDbScope = { getStore(): object | undefined }
export const redemptionPacketDbContext = globalThis as typeof globalThis & { [redemptionPacketDbContextKey]?: PacketDbScope }

export function withRedemptionPacketDbRouting<C extends object>(defaultClient: C): C {
  return new Proxy(defaultClient, {
    get(target, property) {
      const owner = redemptionPacketDbContext[redemptionPacketDbContextKey]?.getStore() ?? target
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
