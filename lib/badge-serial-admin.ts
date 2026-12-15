import { activeUserBadgeWhere } from '@/lib/badge-validity'
import { getPublicUserDisplayName } from '@/lib/friend-display'
import { lockBadgeSerialEdition, planBadgeSerialGrant, bindBadgeSerialGrant } from '@/lib/badge-serial-service'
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

type HistoricalOwner = { id: string; userId: string; obtainedAt: Date }

async function missingSerialOwners(tx: Prisma.TransactionClient, badgeId: string, size: number) {
  return tx.$queryRaw<HistoricalOwner[]>`
    WITH earliest AS (
      SELECT ub.id, ub.userId, ub.obtainedAt, ROW_NUMBER() OVER (
        PARTITION BY ub.userId ORDER BY ub.obtainedAt ASC, ub.id ASC
      ) AS rankOrder
      FROM UserBadge ub
      WHERE ub.badgeId = ${badgeId}
        AND NOT EXISTS (SELECT 1 FROM BadgeSerialSlot s
          WHERE s.badgeId = ub.badgeId AND s.ownerKey = SHA2(CONCAT('badge-owner-v1:',ub.userId),256))
    )
    SELECT id,userId,obtainedAt FROM earliest
    WHERE rankOrder=1 ORDER BY obtainedAt,id LIMIT ${size}`
}

function verifiedHistoricalDate(date: Date) {
  return Number.isFinite(date.getTime()) && date.getTime() > 0 && date.getTime() <= Date.now()
}

async function historicalBinding(tx: Prisma.TransactionClient, badgeId: string, owner: HistoricalOwner) {
  const current = await tx.userBadge.findFirst({ where: { badgeId, userId: owner.userId, ...activeUserBadgeWhere() },
    orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }], select: { id: true } })
  return current?.id ?? owner.id
}

function editionWriteError(reason: string) {
  return new BadgeEditionConfigError(reason === 'SERIAL_EDITION_SOLD_OUT' ? '可分配编号不足，请核对预留和发行量'
    : reason === 'SERIAL_MANUAL_REQUIRED' ? '管理员指定模式需逐个输入编号'
    : '指定编号不可用、已使用或超出范围')
}

export async function backfillBadgeSerialPage(badgeId: string, actorId: string, expectedUpdatedAt: string) {
  return prisma.$transaction(async tx => {
    await lockBadgeForMutation(tx, badgeId)
    const edition = await lockBadgeSerialEdition(tx, badgeId)
    if (!edition?.enabled) throw new BadgeEditionConfigError('请先保存并启用收藏编号')
    if (edition.updatedAt.toISOString() !== expectedUpdatedAt) throw new BadgeEditionConfigError('配置已变化，请重新读取补发预览')
    if (edition.method === 'MANUAL') throw editionWriteError('SERIAL_MANUAL_REQUIRED')
    const owners = await missingSerialOwners(tx, badgeId, 13)
    const selected = owners.slice(0, 12)
    const badTime = selected.some(owner => !verifiedHistoricalDate(owner.obtainedAt))
    if (badTime) throw new BadgeEditionConfigError('本批出现无法确认的获得时间，未分配任何编号；请核实后使用指定补发')
    const assigned: number[] = []
    for (const owner of selected) {
      const plan = await planBadgeSerialGrant(tx,{badgeId,userId:owner.userId,obtainedAt:owner.obtainedAt,explicitlyBackfill:true},edition)
      if (plan.type === 'deny') throw editionWriteError(plan.reason)
      if (plan.type !== 'assign') continue
      await bindBadgeSerialGrant(tx, plan, await historicalBinding(tx,badgeId,owner))
      if (plan.ceiling !== null) edition.randomCeiling = plan.ceiling
      assigned.push(plan.serial)
    }
    if (assigned.length) await writeBadgeAdminAction(tx,{actorId,badgeId,action:'BADGE_SERIAL_BACKFILL',detail:{assigned,count:assigned.length}})
    const revision = await tx.badgeSerialEdition.findUniqueOrThrow({where:{badgeId},select:{updatedAt:true}})
    return { assigned: assigned.length, hasMore: owners.length > 12, revision: revision.updatedAt.toISOString() }
  }, { timeout:30_000 })
}

export async function assignHistoricalBadgeSerial(badgeId: string, actorId: string, uid: number, serial: number) {
  if (!integer(uid,1,99999) || !integer(serial,1,MAX_BADGE_SERIAL)) throw new BadgeEditionConfigError('请输入有效的 UID 和收藏编号')
  return prisma.$transaction(async tx=>{
    await lockBadgeForMutation(tx,badgeId)
    const edition=await lockBadgeSerialEdition(tx,badgeId)
    if(!edition?.enabled) throw new BadgeEditionConfigError('请先启用收藏编号')
    const target=await tx.user.findFirst({where:{uid,isDeleted:false},select:{id:true}})
    if(!target) throw new BadgeEditionConfigError('未找到该用户')
    const old=await tx.userBadge.findFirst({where:{badgeId,userId:target.id},orderBy:[{obtainedAt:'asc'},{id:'asc'}],select:{id:true,userId:true,obtainedAt:true}})
    if(!old) throw new BadgeEditionConfigError('该用户未获得这枚勋章，请使用原有勋章发放入口')
    if(!verifiedHistoricalDate(old.obtainedAt)) throw new BadgeEditionConfigError('历史获得时间异常，不能给该记录写入编号')
    const plan=await planBadgeSerialGrant(tx,{badgeId,userId:target.id,obtainedAt:old.obtainedAt,specifiedSerial:serial,explicitlyBackfill:true},edition)
    if(plan.type==='deny') throw editionWriteError(plan.reason)
    if(plan.type==='rebind')return {serial,alreadyAssigned:true}
    if(plan.type!=='assign')throw editionWriteError('SERIAL_UNAVAILABLE')
    await bindBadgeSerialGrant(tx,plan,await historicalBinding(tx,badgeId,old))
    await writeBadgeAdminAction(tx,{actorId,badgeId,targetUserId:target.id,action:'BADGE_SERIAL_ASSIGN_HISTORICAL',detail:{serial,uid}})
    return {serial,alreadyAssigned:false}
  })
}

export async function listBadgeSerials(badgeId: string, after: number, query: string, take=30) {
  const q = query.trim().slice(0,64)
  const n = /^[0-9]{1,12}$/.test(q) ? Number(q) : null
  const rows = await prisma.badgeSerialSlot.findMany({
    where:{badgeId,serial:{gt:after},ownerKey:{not:null},...(q?{OR:[
      ...(n !== null && n > 0 && n <= MAX_BADGE_SERIAL ? [{serial:n}] : []),
      { currentUserBadge: { is:{ User: { is: { OR:[
        ...(n !== null && n > 0 && n <= 99999 ? [{uid:n}] : []),
        {nickname:{contains:q}}, {nicknameViolationDisplay:{contains:q}},
      ] } } } } },
    ]}: {})},
    orderBy:{serial:'asc'},take:take+1,
    select:{serial:true,assignedMethod:true,assignedAt:true,firstObtainedAt:true,currentUserBadge:{select:{
      status:true,expiresAt:true,revokedAt:true,User:{select:{uid:true,nickname:true,nicknameModerationStatus:true,nicknameViolationDisplay:true,isDeleted:true}}}}},
  })
  const now=new Date()
  const page=rows.slice(0,take)
  return {records:page.map(({currentUserBadge:holding,...row})=>({
    ...row,uid:holding?.User && !holding.User.isDeleted ? holding.User.uid : null,
    nickname:holding?.User && !holding.User.isDeleted ? getPublicUserDisplayName(holding.User) : null,
    held:holding?.status==='ACTIVE' && !holding.revokedAt && (!holding.expiresAt || holding.expiresAt>now),
  })),nextAfter:rows.length>take ? page.at(-1)!.serial : null}
}

function serialCsvCell(input: unknown) {
  const text=String(input ?? '')
  const safe=/^\s*[=+\-@\t\r]/.test(text)?"'"+text:text
  return '"'+safe.replace(/"/g,'""')+'"'
}

export async function exportBadgeSerials(badgeId: string, actorId: string) {
  const badge=await prisma.badge.findUnique({where:{id:badgeId},select:{name:true,serialEdition:{select:{kind:true,digits:true,total:true}}}})
  if(!badge?.serialEdition)throw new BadgeEditionConfigError('此勋章没有收藏编号')
  const edition=badge.serialEdition
  await prisma.$transaction(tx=>writeBadgeAdminAction(tx,{actorId,badgeId,action:'BADGE_SERIAL_EXPORT',detail:{format:'CSV'}}))
  const encoder=new TextEncoder()
  let after: number|null=0
  let first=true
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if(first){first=false;controller.enqueue(encoder.encode('\ufeff勋章,收藏编号,用户昵称,UID,实际获得时间,分配时间,分配方式,持有状态\r\n'));return}
      if(after===null){controller.close();return}
      const page=await listBadgeSerials(badgeId,after,'',100)
      after=page.nextAfter
      if (page.records.length) controller.enqueue(encoder.encode(page.records.map(row=>[
        badge.name,formatBadgeCollectionNumber(row.serial,edition.digits,edition.kind==='LIMITED'?edition.total:null),row.nickname,row.uid,
        row.firstObtainedAt?.toISOString(),row.assignedAt?.toISOString(),row.assignedMethod,row.held?'持有中':'目前未持有',
      ].map(serialCsvCell).join(',')).join('\r\n')+'\r\n'))
      else controller.close()
    },
  })
}
