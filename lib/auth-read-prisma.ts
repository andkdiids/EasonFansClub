import { PrismaClient } from '@prisma/client'
import { prisma } from './prisma'

/** Reserve a small pool for authoritative identity reads, never for payment,
 * application writes, media or background jobs. The packet process retains
 * its existing hard four-connection envelope even if a flag leaks into it.
 */
export function authReadPoolEnabled(env: Readonly<Record<string, string | undefined>> = process.env) {
  return env.WEB_AUTH_READ_POOL_V1 === '1' && env.REDEMPTION_PACKET_HTTP_RUNTIME !== '1'
}

export function authReadDatabaseUrl(raw: string | undefined) {
  try {
    if (!raw) throw new Error()
    const url = new URL(raw)
    if (url.protocol !== 'mysql:' || !url.hostname || !url.username || !url.pathname.slice(1)) throw new Error()
    // Keep host, identity, database, TLS, certificates and all unrelated options.
    url.searchParams.set('connection_limit', '3')
    url.searchParams.set('pool_timeout', '2')
    return url.toString()
  } catch {
    // Avoid exposing an invalid DSN in startup logs.
    throw new Error('Invalid authentication read database configuration')
  }
}

const key = Symbol.for('ecfc.auth.read-prisma.v1')
const shared = globalThis as typeof globalThis & { [key]?: PrismaClient }

/** One lazy engine per Web process, shared across the custom server and Next. */
export function getAuthReadPrisma(): PrismaClient {
  if (!authReadPoolEnabled()) return prisma
  return shared[key] ??= new PrismaClient({
    log: ['error'],
    datasources: { db: { url: authReadDatabaseUrl(process.env.DATABASE_URL) } },
  })
}
