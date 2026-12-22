import type { Prisma, PrismaClient } from '@prisma/client'
import { approveWebAccountWrite, createWebAccountHandle, digestWebAccountHandle, parseWebAccountViewGeneration } from './web-account-session-fence'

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

export type WebAccountView = Readonly<{ containerId: string; generation: string | null }>
export type WebAccountRecoveryView = Readonly<{ containerId: string; generation: number }>

type VerifiedWebLogin = Readonly<{ userId: string; authenticatedAt: Date; expiresAt: Date }>

const maxLifetimeSeconds = 90 * 86_400

function boundedInteger(input: number, maximum: number) {
  return Number.isSafeInteger(input) && input > 0 && input <= maximum
}

function loginIsCurrent(login: VerifiedWebLogin, now: Date) {
  return Boolean(login.userId && login.authenticatedAt <= now && login.expiresAt > now &&
    login.expiresAt.getTime() - login.authenticatedAt.getTime() <= maxLifetimeSeconds * 1000)
}

async function lockContainer(tx: Prisma.TransactionClient, digest: string) {
  const rows = await tx.$queryRaw<Container[]>`
    SELECT id, activeSlotId, generation, expiresAt, revokedAt FROM WebAccountContainer
    WHERE handleDigest = ${digest} FOR UPDATE
  `
  return rows[0]
}

async function advanceContainer(tx: Prisma.TransactionClient, container: Container, activeSlotId: string | null, revokedAt?: Date) {
  const updated = await tx.webAccountContainer.updateMany({
    where: { id: container.id, generation: container.generation, revokedAt: null },
    data: { activeSlotId, generation: { increment: 1 }, ...(revokedAt ? { revokedAt } : {}) },
  })
  if (updated.count !== 1) throw new Error('Web account transaction lost its container fence')
}


/** Not a route or an authentication fallback. Validators may throw on database outage. */
export function createWebAccountStore(db: PrismaClient, validateSlot: WebAccountSlotValidator, getNow = () => new Date()) {
  return {
    async hasEnrollmentHandle(handle:string){
      const digest=digestWebAccountHandle(handle)
      return digest?Boolean(await db.webAccountContainer.findUnique({where:{handleDigest:digest},select:{id:true}})):false
    },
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

    /** Recovery authenticates the browser container, never a user actor. */
    async resolveRecovery(handle: string): Promise<WebAccountRecoveryView | null> {
      const digest = digestWebAccountHandle(handle)
      if (!digest) return null
      return db.$transaction(async (tx) => {
        const now = getNow()
        const container = await tx.webAccountContainer.findUnique({ where: { handleDigest: digest }, select: containerSelect })
        if (!container || !validAt(container, now)) return null
        const slot = await findSlot(tx, container.id, container.activeSlotId)
        if (slot && validAt(slot, now) && await validateSlot(tx, slot)) return null
        return { containerId: container.id, generation: container.generation }
      }, { isolationLevel: 'RepeatableRead' })
    },

    async list(handle: string) {
      const digest = digestWebAccountHandle(handle)
      if (!digest) return null
      return db.$transaction(async (tx) => {
        const container = await tx.webAccountContainer.findUnique({ where: { handleDigest: digest }, select: containerSelect })
        const now = getNow()
        if (!container || !validAt(container, now)) return null
        const saved = await tx.webAccountSlot.findMany({
          where: { containerId: container.id, revokedAt: null },
          orderBy: [{ lastUsedAt: 'desc' }, { id: 'asc' }],
          take: 20,
          select: {
            ...slotSelect, lastUsedAt: true,
            user: { select: {
              id: true, uid: true, nickname: true, username: true, usernameModerationStatus: true, nicknameModerationStatus: true,
              Profile: { select: { displayName: true, displayNameModerationStatus: true, avatarUrl: true } },
              EquippedAvatarFrame: { select: { status: true, userId: true, expiresAt: true, AvatarFrame: {
                select: { id: true, name: true, imageUrl: true, status: true, avatarScale: true, avatarOffsetX: true, avatarOffsetY: true, frameScale: true },
              } } },
            } },
          },
        })
        const slots = []
        // Bounded by capacity; use the same snapshot as the represented active slot.
        for (const slot of saved) {
          const isValid = validAt(slot, now) && await validateSlot(tx, slot)
          slots.push({ ...slot, isValid })
        }
        slots.sort((a, b) => Number(b.id === container.activeSlotId) - Number(a.id === container.activeSlotId))
        return { container, slots }
      }, { isolationLevel: 'RepeatableRead' })
    },


    async switch(handle: string, view: WebAccountView, targetSlotId: string) {
      const digest = digestWebAccountHandle(handle)
      if (!digest) return { code: 'AUTH_REQUIRED' as const }
      if (parseWebAccountViewGeneration(view.generation) === null) return { code: 'STALE_ACCOUNT_VIEW' as const }
      return db.$transaction(async (tx) => {
        const container = await lockContainer(tx, digest)
        const now = getNow()
        if (!container || !validAt(container, now)) return { code: 'AUTH_REQUIRED' as const }
        if (container.id !== view.containerId || container.generation !== parseWebAccountViewGeneration(view.generation)) return { code: 'STALE_ACCOUNT_VIEW' as const }
        // Recovery from an expired current slot is allowed via another verified slot in the same group.
        const target = await findSlot(tx, container.id, targetSlotId)
        if (!target || target.revokedAt) return { code: 'SLOT_NOT_AVAILABLE' as const }
        if (!validAt(target, now) || !(await validateSlot(tx, target))) return { code: 'REAUTH_REQUIRED' as const }
        const actor = actorFor(container, target)
        if (target.id === container.activeSlotId) return { code: 'SWITCHED' as const, actor }
        if (container.generation >= maxGeneration) return { code: 'REAUTH_REQUIRED' as const }
        await advanceContainer(tx, container, target.id)
        await tx.webAccountSlot.update({ where: { id: target.id }, data: { lastUsedAt: now } })
        return { code: 'SWITCHED' as const, actor: { ...actor, generation: actor.generation + 1 } }
      }, { isolationLevel: 'ReadCommitted' })
    },

    /** Only call with proof obtained by the existing server-side authentication flow. */
    async establish(login: VerifiedWebLogin, lifetimeSeconds: number, stableHandle?: string) {
      if (!boundedInteger(lifetimeSeconds, maxLifetimeSeconds)) throw new RangeError('Invalid Web account container lifetime')
      const generated = stableHandle ? {handle:stableHandle,digest:digestWebAccountHandle(stableHandle)} : createWebAccountHandle()
      const {handle,digest}=generated
      if(!digest)return {code:'REAUTH_REQUIRED' as const}
      const establishOnce = () => db.$transaction(async (tx) => {
        const now = getNow()
        if (!loginIsCurrent(login, now) || !(await validateSlot(tx, login))) return { code: 'REAUTH_REQUIRED' as const }
        if(stableHandle){
          const existing=await lockContainer(tx,digest)
          if(existing){
            // An old login proof may recover the original enrollment response,
            // never a container that subsequently switched, added or revoked a slot.
            const slot=await findSlot(tx,existing.id,existing.activeSlotId)
            if(!validAt(existing,now)||existing.generation!==1||!slot||!validAt(slot,now)||slot.userId!==login.userId||slot.authenticatedAt.getTime()!==login.authenticatedAt.getTime())return {code:'STALE_ACCOUNT_VIEW' as const}
            return {code:'ESTABLISHED' as const,handle,actor:actorFor(existing,slot),expiresAt:existing.expiresAt}
          }
        }
        const expiresAt = new Date(now.getTime() + lifetimeSeconds * 1000)
        const container = await tx.webAccountContainer.create({ data: { handleDigest: digest, expiresAt }, select: containerSelect })
        const slot = await tx.webAccountSlot.create({
          data: { ...login, containerId: container.id, lastUsedAt: now, expiresAt: new Date(Math.min(login.expiresAt.getTime(), expiresAt.getTime())) },
          select: slotSelect,
        })
        await tx.webAccountContainer.update({ where: { id: container.id }, data: { activeSlotId: slot.id } })
        return { code: 'ESTABLISHED' as const, handle, actor: actorFor(container, slot), expiresAt }
      }, { isolationLevel: 'ReadCommitted' })
      try{return await establishOnce()}catch(error){
        // The unique digest may have been inserted by a racing process.
        // Retry the same transaction/key, never mint another container.
        if(!stableHandle||!error||typeof error!=='object'||!('code' in error)||!['P2002','P2034'].includes(String(error.code)))throw error
        return establishOnce()
      }
    },

    /** A new membership needs both current-account authentication and a fresh target login. */
    async addOrReverify(handle: string, view: WebAccountView, login: VerifiedWebLogin, maxSlots = 5, reverifySlotId?: string) {
      if (!boundedInteger(maxSlots, 20)) throw new RangeError('Invalid Web account limit')
      const digest = digestWebAccountHandle(handle)
      if (!digest) return { code: 'AUTH_REQUIRED' as const }
      const expected = parseWebAccountViewGeneration(view.generation)
      if (expected === null) return { code: 'STALE_ACCOUNT_VIEW' as const }
      return db.$transaction(async (tx) => {
        const container = await lockContainer(tx, digest)
        const now = getNow()
        if (!container || !validAt(container, now)) return { code: 'AUTH_REQUIRED' as const }
        if (container.id !== view.containerId || container.generation !== expected) return { code: 'STALE_ACCOUNT_VIEW' as const }
        if (expected >= maxGeneration || !loginIsCurrent(login, now) || !(await validateSlot(tx, login))) return { code: 'REAUTH_REQUIRED' as const }
        const current = await findSlot(tx, container.id, container.activeSlotId)
        const oldTarget = await tx.webAccountSlot.findUnique({
          where: { containerId_userId: { containerId: container.id, userId: login.userId } }, select: slotSelect,
        })
        const alreadySaved = Boolean(oldTarget && !oldTarget.revokedAt)
        if (reverifySlotId && (!alreadySaved || oldTarget?.id !== reverifySlotId)) return { code: 'SLOT_NOT_AVAILABLE' as const }
        if (!alreadySaved && (!current || !validAt(current, now) || !(await validateSlot(tx, current)))) {
          return { code: 'AUTH_REQUIRED' as const }
        }
        if (!alreadySaved && await tx.webAccountSlot.count({ where: { containerId: container.id, revokedAt: null } }) >= maxSlots) {
          return { code: 'LIMIT_REACHED' as const }
        }
        // Delayed authentication cannot replace newer proof or resurrect a removed slot.
        if (oldTarget && (oldTarget.authenticatedAt > login.authenticatedAt || (oldTarget.revokedAt && oldTarget.revokedAt >= login.authenticatedAt))) {
          return { code: 'REAUTH_REQUIRED' as const }
        }
        const update = {
          authenticatedAt: login.authenticatedAt,
          expiresAt: new Date(Math.min(login.expiresAt.getTime(), container.expiresAt.getTime())),
          lastUsedAt: now,
          revokedAt: null,
        }
        const slot = await tx.webAccountSlot.upsert({
          where: { containerId_userId: { containerId: container.id, userId: login.userId } },
          create: { containerId: container.id, userId: login.userId, ...update }, update, select: slotSelect,
        })
        await advanceContainer(tx, container, slot.id)
        return { code: 'SAVED' as const, actor: { ...actorFor(container, slot), generation: expected + 1 } }
      }, { isolationLevel: 'ReadCommitted' })
    },

    /** Never implicitly switch to a different account on removal. */
    async remove(handle: string, view: WebAccountView, targetSlotId: string) {
      const digest = digestWebAccountHandle(handle)
      if (!digest) return { code: 'AUTH_REQUIRED' as const }
      const expected = parseWebAccountViewGeneration(view.generation)
      if (expected === null) return { code: 'STALE_ACCOUNT_VIEW' as const }
      return db.$transaction(async (tx) => {
        const container = await lockContainer(tx, digest)
        const now = getNow()
        if (!container || !validAt(container, now)) return { code: 'AUTH_REQUIRED' as const }
        if (container.id !== view.containerId || container.generation !== expected) return { code: 'STALE_ACCOUNT_VIEW' as const }
        if (targetSlotId === 'all' || expected >= maxGeneration) {
          // At the version bound revoke without allowing the generation to wrap.
          await tx.webAccountContainer.update({ where: { id: container.id }, data: { revokedAt: now, activeSlotId: null } })
          await tx.webAccountSlot.updateMany({ where: { containerId: container.id, revokedAt: null }, data: { revokedAt: now } })
          return { code: 'LOGGED_OUT' as const }
        }
        const target = await findSlot(tx, container.id, targetSlotId === 'active' ? container.activeSlotId : targetSlotId)
        if (!target || target.revokedAt) return { code: 'SLOT_NOT_AVAILABLE' as const }
        await tx.webAccountSlot.update({ where: { id: target.id }, data: { revokedAt: now } })
        const remaining = await tx.webAccountSlot.count({ where: { containerId: container.id, revokedAt: null } })
        const activeSlotId = target.id === container.activeSlotId ? null : container.activeSlotId
        await advanceContainer(tx, container, activeSlotId, remaining ? undefined : now)
        return remaining ? { code: 'REMOVED' as const, generation: expected + 1, activeSlotId } : { code: 'LOGGED_OUT' as const }
      }, { isolationLevel: 'ReadCommitted' })
    },


    async admitWrite(handle: string, view: WebAccountView) {
      const actor = await this.resolve(handle)
      if (!actor) return { code: 'AUTH_REQUIRED' as const }
      if (actor.containerId !== view.containerId) return { code: 'STALE_ACCOUNT_VIEW' as const }
      const verdict = approveWebAccountWrite(actor, view.generation)
      if (verdict.code !== 'ADMITTED') return { code: verdict.code }
      return { code: 'ADMITTED' as const, actor }
    },
  }
}
