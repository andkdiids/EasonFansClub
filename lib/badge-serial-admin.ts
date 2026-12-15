import { prisma } from '@/lib/prisma'
import { lockBadgeForMutation, writeBadgeAdminAction } from '@/lib/badge-service'
import { editionCapacity } from '@/lib/badge-serial-capacity'
import { formatBadgeCollectionNumber, MAX_BADGE_SERIAL } from '@/lib/badge-serial-policy'
import type { Prisma } from '@prisma/client'

type Config = { enabled:boolean; kind:'TIMED'|'LIMITED'; total:number|null; digits:number; method:'SEQUENTIAL'|'RANDOM'|'MANUAL'; reserved:number[] }
export class BadgeEditionConfigError extends Error {}
const integer = (n:unknown, min:number, max:number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n>=min && n<=max

export function parseBadgeEditionConfig(input: unknown): Config {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadgeEditionConfigError('收藏编号配置无效')
  const {enabled, kind, total, digits, method, reserved} = input as Record<string,unknown>
  if (typeof enabled !== 'boolean' || (kind !== 'TIMED' && kind !== 'LIMITED') ||
      !integer(digits,1,12) || (method !== 'SEQUENTIAL' && method !== 'RANDOM' && method !== 'MANUAL') ||
      (kind === 'LIMITED' && !integer(total,1,MAX_BADGE_SERIAL)) || !Array.isArray(reserved) || new Set(reserved).size !== reserved.length ||
      !reserved.every(n=>integer(n,1,kind === 'LIMITED' ? total as number : MAX_BADGE_SERIAL))) {
    throw new BadgeEditionConfigError('发行量、编号位数或预留编号无效，请检查是否重复或超出发行范围')
  }
  return {enabled, kind, total:kind === 'LIMITED' ? total as number : null, digits, method, reserved:[...reserved].sort((a,b)=>a-b)}
}

async function inventory(tx:Prisma.TransactionClient,badgeId:string) {
  const [counts] = await tx.$queryRaw<Array<{owners:bigint; unnumbered:bigint}>>`
    SELECT COUNT(DISTINCT ub.userId) AS owners,
      COUNT(DISTINCT CASE WHEN slot.serial IS NULL THEN ub.userId END) AS unnumbered
    FROM UserBadge ub
    LEFT JOIN BadgeSerialSlot slot ON slot.badgeId = ub.badgeId
      AND slot.ownerKey = SHA2(CONCAT('badge-owner-v1:',ub.userId),256)
    WHERE ub.badgeId = ${badgeId}`
  const [issued, held] = await Promise.all([
    tx.badgeSerialSlot.count({where:{badgeId,ownerKey:{not:null}}}),
    tx.badgeSerialSlot.findMany({where:{badgeId,ownerKey:null},orderBy:{serial:'asc'},select:{serial:true}}),
  ])
  return {owners:Number(counts?.owners??0),unnumbered:Number(counts?.unnumbered??0),issued,reserved:held.map(row=>row.serial)}
}

export async function loadBadgeEdition(badgeId:string) {
  return prisma.$transaction(async tx=>{
    const badge=await tx.badge.findUnique({where:{id:badgeId},select:{id:true,name:true,serialEdition:true}})
    if(!badge) return null
    const {serialEdition:edition,...identity}=badge
    const counts=await inventory(tx,badgeId)
    const total=edition?.kind==='LIMITED'?edition.total:null
    return {badge:identity,edition,counts,remaining:total===null?null:Math.max(0,total-counts.issued-counts.reserved.length),preview:edition?formatBadgeCollectionNumber(1,edition.digits,total):null}
  })
}

export async function saveBadgeEdition(badgeId:string,actorId:string,raw:unknown) {
  const config=parseBadgeEditionConfig(raw)
  return prisma.$transaction(async tx=>{
    // Same parent lock order as regular grants. Count after acquiring the lock,
    // before opening a REPEATABLE READ snapshot with an ordinary SELECT.
    await lockBadgeForMutation(tx,badgeId)
    const previous=await tx.badgeSerialEdition.findUnique({where:{badgeId}})
    const counts=await inventory(tx,badgeId)
    if (counts.issued && previous && (previous.kind!==config.kind || previous.total!==config.total || previous.digits!==config.digits)) {
      throw new BadgeEditionConfigError('已有收藏编号，不能更改发行类型、总量或编号位数')
    }
    const reservedSet=new Set(config.reserved)
    if(config.reserved.length && await tx.badgeSerialSlot.count({where:{badgeId,serial:{in:config.reserved},ownerKey:{not:null}}})) {
      throw new BadgeEditionConfigError('已发行的编号不能设为预留')
    }
    if (config.total!==null && (counts.issued+counts.unnumbered+config.reserved.length>config.total ||
      !editionCapacity({total:config.total,issued:counts.issued,reserved:config.reserved.length,unnumbered:counts.unnumbered}).preservesExisting)) {
      throw new BadgeEditionConfigError('发行总量不足以覆盖已获得用户和预留编号')
    }
    const {reserved,...data}=config
    const edition=await tx.badgeSerialEdition.upsert({where:{badgeId},create:{badgeId,...data},update:data})
    const oldSet=new Set(counts.reserved)
    const added=reserved.filter(n=>!oldSet.has(n))
    const removed=counts.reserved.filter(n=>!reservedSet.has(n))
    if(removed.length) await tx.badgeSerialSlot.deleteMany({where:{badgeId,ownerKey:null,serial:{in:removed}}})
    if(added.length) await tx.badgeSerialSlot.createMany({data:added.map(serial=>({badgeId,serial,reservedAt:new Date()}))})
    await writeBadgeAdminAction(tx,{actorId,badgeId,action:'BADGE_SERIAL_EDITION_CONFIGURE',detail:{...data,reservationsAdded:added,reservationsRemoved:removed}})
    return edition
  })
}
