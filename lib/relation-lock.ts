import { Prisma } from '@prisma/client'

/** All relationship writers lock the same existing user rows, in ID order. */
export async function lockRelationPair(tx: Prisma.TransactionClient, a: string, b: string) {
  for (const id of [...new Set([a, b])].sort()) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM User WHERE id = ${id} FOR UPDATE`)
    if (rows.length !== 1) throw new Error('RELATION_USER_NOT_FOUND')
  }
}

/** MySQL may choose a relationship writer as the victim of a notification FK deadlock. */
export async function withRelationRetry<T>(work: () => Promise<T>, onRetry?: (reason: 'conflict' | 'deadlock' | 'timeout') => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await work() } catch (error) {
      const known = error as { code?: string; meta?: { code?: string | number } }
      const retryable = known.code === 'P2034' || (known.code === 'P2010' && ['1213', '1205'].includes(String(known.meta?.code)))
      if (!retryable || attempt >= 3) throw error
      onRetry?.(known.code === 'P2034' ? 'conflict' : String(known.meta?.code) === '1213' ? 'deadlock' : 'timeout')
      await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)))
    }
  }
}
