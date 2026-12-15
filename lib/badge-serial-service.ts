import { createHash } from 'node:crypto'
import type { BadgeSerialEdition, BadgeSerialSlot, Prisma } from '@prisma/client'
import { editionGrantAllowed } from './badge-serial-capacity'
import { MAX_BADGE_SERIAL, selectBadgeSerial } from './badge-serial-policy'

type Tx = Prisma.TransactionClient
type Plan = {type:'none'} | {type:'deny'; reason:'SERIAL_EDITION_SOLD_OUT'|'SERIAL_MANUAL_REQUIRED'|'SERIAL_UNAVAILABLE'} | {type:'rebind'; badgeId:string; serial:number} | {type:'assign'; badgeId:string; serial:number; ownerKey:string; method:'SEQUENTIAL'|'RANDOM'|'MANUAL'; originalDate:Date; reserved:boolean; ceiling:number | null}
export const badgeSerialOwnerKey = (userId: string) => createHash('sha256').update('badge-owner-v1:').update(userId).digest('hex')

type RawEdition = Omit<BadgeSerialEdition, 'total'|'randomCeiling'> & {total:number|bigint|null; randomCeiling:number|bigint}
export async function lockBadgeSerialEdition(tx:Tx, badgeId:string): Promise<BadgeSerialEdition | null> {
  await tx.$queryRaw`SELECT id FROM Badge WHERE id = ${badgeId} FOR SHARE`
  const [raw] = await tx.$queryRaw<RawEdition[]>`SELECT * FROM BadgeSerialEdition WHERE badgeId = ${badgeId} FOR UPDATE`
  return raw ? {...raw, total:raw.total === null ? null : Number(raw.total), randomCeiling:Number(raw.randomCeiling)} : null
}

/** Caller locks the edition before taking ownership/source write locks. */
export async function planBadgeSerialGrant(tx: Tx, input: { badgeId:string; userId:string; obtainedAt:Date; specifiedSerial?:number; explicitlyBackfill?:boolean }, edition:BadgeSerialEdition | null): Promise<Plan> {
  const { badgeId, userId } = input
  if (!edition) return input.specifiedSerial === undefined ? {type:'none'} : {type:'deny',reason:'SERIAL_UNAVAILABLE'}
  const ownerKey = badgeSerialOwnerKey(userId)
  const [prior] = await tx.$queryRaw<{serial:number|bigint}[]>`SELECT * FROM BadgeSerialSlot WHERE badgeId = ${badgeId} AND ownerKey = ${ownerKey} FOR UPDATE`
  if (prior) return input.specifiedSerial === undefined || input.specifiedSerial === Number(prior.serial) ? {type:'rebind', badgeId, serial:Number(prior.serial)} : {type:'deny',reason:'SERIAL_UNAVAILABLE'}
  if (!edition.enabled) return input.specifiedSerial === undefined ? {type:'none'} : {type:'deny',reason:'SERIAL_UNAVAILABLE'}
  const [historical] = await tx.$queryRaw<Array<{obtainedAt: Date}>>`SELECT obtainedAt FROM UserBadge WHERE userId = ${userId} AND badgeId = ${badgeId} ORDER BY obtainedAt ASC, id ASC LIMIT 1 FOR UPDATE`
  if (historical && !input.explicitlyBackfill && input.specifiedSerial === undefined) return {type:'none'}
  if (edition.method === 'MANUAL' && input.specifiedSerial === undefined) return {type:'deny',reason:'SERIAL_MANUAL_REQUIRED'}
  const rawSlots = await tx.$queryRaw<(Pick<BadgeSerialSlot, "ownerKey"> & {serial:number|bigint})[]>`SELECT ownerKey, serial FROM BadgeSerialSlot WHERE badgeId = ${badgeId} ORDER BY serial ASC FOR UPDATE`
  const slots = rawSlots.map(slot => ({...slot, serial:Number(slot.serial)}))
  const specified = input.specifiedSerial
  const assigned = specified === undefined ? null : slots.find(slot => slot.serial === specified)
  const total = edition.kind === 'LIMITED' ? edition.total : null
  if (edition.kind === 'LIMITED' && (!total || total < 1)) throw new Error('Invalid badge edition size')
  if (specified !== undefined && (!Number.isInteger(specified) || specified < 1 || specified > (total ?? MAX_BADGE_SERIAL) || assigned?.ownerKey)) return {type:'deny',reason:'SERIAL_UNAVAILABLE'}
  if (total !== null) {
    // Current reads, not the REPEATABLE READ snapshot possibly opened by an earlier outer activity transaction.
    const legacyRows = await tx.$queryRaw<Array<{userId: string}>>`SELECT userId FROM UserBadge WHERE badgeId = ${badgeId} FOR SHARE`
    const issued = new Set(slots.flatMap(s => s.ownerKey ? [s.ownerKey] : []))
    const legacyUsers = new Set(legacyRows.map(row => row.userId))
    let unnumbered = 0
    for (const id of legacyUsers) if (!issued.has(badgeSerialOwnerKey(id))) unnumbered += 1
    if (!editionGrantAllowed({total,issued:issued.size,reserved:slots.length-issued.size,unnumbered}, {issued:false,reserved:Boolean(assigned),historicalOwner:Boolean(historical)})) return {type:'deny',reason:'SERIAL_EDITION_SOLD_OUT'}
  }
  const pick = specified === undefined ? selectBadgeSerial({total, randomCeiling:edition.randomCeiling, blockedAscending:slots.map(slot => slot.serial), method: edition.method === 'RANDOM' ? 'RANDOM' : 'SEQUENTIAL'}) : {serial:specified, randomCeiling:edition.randomCeiling}
  if (!pick.serial) return {type:'deny',reason:'SERIAL_EDITION_SOLD_OUT'}
  return {type:'assign', badgeId, ownerKey, method:specified === undefined ? edition.method : 'MANUAL', serial:pick.serial, originalDate: historical?.obtainedAt ?? input.obtainedAt, reserved:Boolean(assigned), ceiling:pick.randomCeiling !== edition.randomCeiling ? pick.randomCeiling : null}
}

/** Bind only after the ownership write, using the same transaction as that write. */
export async function bindBadgeSerialGrant(tx:Tx, plan:Exclude<Plan,{type:'deny'}>, userBadgeId:string) {
  if (plan.type === 'none') return
  const key = {badgeId_serial:{badgeId:plan.badgeId,serial:plan.serial}}
  if (plan.type === 'rebind') {
    await tx.badgeSerialSlot.update({where:key,data:{currentUserBadgeId:userBadgeId}})
    return
  }
  const data = { ownerKey:plan.ownerKey, currentUserBadgeId:userBadgeId, assignedMethod:plan.method, assignedAt:new Date(), firstObtainedAt:plan.originalDate }
  if (plan.reserved) {
    const result = await tx.badgeSerialSlot.updateMany({where:{badgeId:plan.badgeId,serial:plan.serial,ownerKey:null}, data})
    if (result.count !== 1) throw new Error('Badge serial reservation changed during grant')
  } else {
    await tx.badgeSerialSlot.create({data:{badgeId:plan.badgeId,serial:plan.serial,...data}})
  }
  if (plan.ceiling !== null) await tx.badgeSerialEdition.update({where:{badgeId:plan.badgeId},data:{randomCeiling:plan.ceiling}})
}
