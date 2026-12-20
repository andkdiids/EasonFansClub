import type { Prisma, PrismaClient } from '@prisma/client'
import { approveWebAccountWrite, digestWebAccountHandle, parseWebAccountViewGeneration } from './web-account-session-fence'

const containerSelect = { id: true, activeSlotId: true, generation: true, expiresAt: true, revokedAt: true } as const
const slotSelect = { id: true, userId: true, authenticatedAt: true, expiresAt: true, revokedAt: true } as const

type Container = Prisma.WebAccountContainerGetPayload<{ select: typeof containerSelect }>
type Slot = Prisma.WebAccountSlotGetPayload<{ select: typeof slotSelect }>
export type WebAccountActor = { containerId: string; slotId: string; userId: string; generation: number }
export type WebAccountSlotValidator = (tx: Prisma.TransactionClient, authentication: Pick<Slot, 'userId' | 'authenticatedAt'>) => Promise<boolean>

const maxGeneration = 2_147_483_647

function validAt(record: { expiresAt: Date; revokedAt: Date | null }, now: Date) {
  return !record.revokedAt && record.expiresAt > now
}

async function findSlot(tx: Prisma.TransactionClient, containerId: string, slotId: string | null) {
  if (!slotId) return null
  // The selector is always scoped by container, including for the active pointer.
  return tx.webAccountSlot.findFirst({ where: { id: slotId, containerId }, select: slotSelect })
}

function actorFor(container: Container, slot: Slot): WebAccountActor {
  return { containerId: container.id, slotId: slot.id, userId: slot.userId, generation: container.generation }
}

/** Not a route or an authentication fallback. Validators may throw on database outage. */
export function createWebAccountStore(db: PrismaClient, validateSlot: WebAccountSlotValidator, getNow = () => new Date()) {
  return {
    async resolve(handle: string): Promise<WebAccountActor | null> {
      const digest = digestWebAccountHandle(handle)
      if (!digest) return null
      return db.$transaction(async (tx) => {
        const now = getNow()
        const container = await tx.webAccountContainer.findUnique({ where: { handleDigest: digest }, select: containerSelect })
        if (!container || !validAt(container, now)) return null
        const slot = await findSlot(tx, container.id, container.activeSlotId)
        if (!slot || !validAt(slot, now) || !(await validateSlot(tx, slot))) return null
        return actorFor(container, slot)
      }, { isolationLevel: 'RepeatableRead' })
    },

    async switch(handle: string, generation: string | null, targetSlotId: string) {
      const digest = digestWebAccountHandle(handle)
      if (!digest) return { code: 'AUTH_REQUIRED' as const }
      if (parseWebAccountViewGeneration(generation) === null) return { code: 'STALE_ACCOUNT_VIEW' as const }
      return db.$transaction(async (tx) => {
        // Every future mutation of this group uses the same row lock before slot writes.
        const rows = await tx.$queryRaw<Container[]>`
          SELECT id, activeSlotId, generation, expiresAt, revokedAt FROM WebAccountContainer
          WHERE handleDigest = ${digest} FOR UPDATE
        `
        const container = rows[0]
        const now = getNow()
        if (!container || !validAt(container, now)) return { code: 'AUTH_REQUIRED' as const }
        if (container.generation !== parseWebAccountViewGeneration(generation)) return { code: 'STALE_ACCOUNT_VIEW' as const }
        // Recovery from an expired current slot is allowed via another verified slot in the same group.
        const target = await findSlot(tx, container.id, targetSlotId)
        if (!target || target.revokedAt) return { code: 'SLOT_NOT_AVAILABLE' as const }
        if (!validAt(target, now) || !(await validateSlot(tx, target))) return { code: 'REAUTH_REQUIRED' as const }
        const actor = actorFor(container, target)
        if (target.id === container.activeSlotId) return { code: 'SWITCHED' as const, actor }
        if (container.generation >= maxGeneration) return { code: 'REAUTH_REQUIRED' as const }
        const updated = await tx.webAccountContainer.updateMany({
          where: { id: container.id, generation: container.generation, revokedAt: null },
          data: { activeSlotId: target.id, generation: { increment: 1 } },
        })
        if (updated.count !== 1) return { code: 'STALE_ACCOUNT_VIEW' as const }
        await tx.webAccountSlot.update({ where: { id: target.id }, data: { lastUsedAt: now } })
        return { code: 'SWITCHED' as const, actor: { ...actor, generation: actor.generation + 1 } }
      }, { isolationLevel: 'ReadCommitted' })
    },

    async admitWrite(handle: string, generation: string | null) {
      const actor = await this.resolve(handle)
      const verdict = approveWebAccountWrite(actor, generation)
      if (verdict.code !== 'ADMITTED' || !actor) return { code: verdict.code }
      return { code: 'ADMITTED' as const, actor }
    },
  }
}
