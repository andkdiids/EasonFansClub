import { AsyncLocalStorage } from 'node:async_hooks'
import { packetDatabaseForRequest } from './prisma'
import { redemptionPacketDbContext, redemptionPacketDbContextKey } from './redemption-packet-db-routing'

export { boundedRedemptionPacketDatabaseUrl, withRedemptionPacketDbRouting } from './redemption-packet-db-routing'

const existing = redemptionPacketDbContext[redemptionPacketDbContextKey]
const context = (existing as AsyncLocalStorage<object> | undefined) ?? new AsyncLocalStorage<object>()
redemptionPacketDbContext[redemptionPacketDbContextKey] = context

export function withRedemptionPacketDb<T, C extends object>(client: C, work: () => T): T {
  return context.run(client, work)
}

export function runWithRedemptionPacketDatabase<T>(work: () => T): T {
  const client = packetDatabaseForRequest()
  return client ? withRedemptionPacketDb(client, work) : work()
}
