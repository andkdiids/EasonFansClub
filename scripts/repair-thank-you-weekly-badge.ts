import type { Prisma } from '@prisma/client'
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { prisma } from '../lib/prisma'
import { revokeBadgeAcquisitionSource } from '../lib/badge-service'
import { createMySqlAdvisoryLockName, withMySqlAdvisoryLocks } from '../lib/mysql-advisory-lock'

const BADGE = '谢谢侬'
const BOARD = 'comment:main'
const SOURCE = 'LEADERBOARD_REWARD'
const MARK = 'THANK_YOU_WEEKLY_BADGE_REWARD_V2'
const period = process.argv.find(arg => arg.startsWith('--period='))?.slice(9)
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9)
const expected = process.argv.find(arg => arg.startsWith('--approve-sha256='))?.slice(17)
const apply = process.argv.includes('--apply')

function checksum(value: object) { return createHash('sha256').update(JSON.stringify(value)).digest('hex') }

async function buildPlan(db: Prisma.TransactionClient = prisma) {
  const runs = await db.leaderboardSettlementRun.findMany({ where: { kind:'weekly', ...(period ? { periodKey:period } : {}) }, orderBy: { periodKey:'asc' }, select: { id:true, periodKey:true, status:true, finishedAt:true, attempts:true } })
  const badges = await db.badge.findMany({ where: { name:BADGE }, select: { id:true } })
  if (badges.length !== 1) throw new Error('The thank-you badge is not uniquely identified; no action.')
  const badgeId = badges[0].id
  const allGrants = await db.leaderboardBadgeGrant.findMany({ where: { runId:{in:runs.map(r => r.id)}, badgeKey:'thankYou' }, orderBy:[{rank:'asc'},{id:'asc'}] })
  const wallet = await db.leaderboardRewardGrant.findMany({ where: { runId:{in:runs.map(r => r.id)}, category:'comment', boardKey:BOARD }, orderBy:[{rank:'asc'},{id:'asc'}], select: {runId:true,rank:true,userId:true,originalAmount:true,actualAmount:true} })
  const uidRows = await db.user.findMany({ where:{id:{in:Array.from(new Set(wallet.map(w=>w.userId))) }}, select:{id:true,uid:true} })
  const uids = new Map(uidRows.map(row=>[row.id,row.uid]))
  const now = new Date()
  const candidateRows = []
  const summaries = []
  const affected = new Set<string>()
  for (const run of runs) {
    const weekly = allGrants.filter(grant => grant.runId === run.id)
    const walletRows = wallet.filter(row => row.runId === run.id)
    const sourceId = run.periodKey + ':' + BOARD
    let unconfirmed = 0, missing = 0, wrong = 0, activeWrong = 0, repeated = 0
    const seen = new Set<string>()
    for (const grant of weekly) {
      if (seen.has(grant.userId)) repeated++
      seen.add(grant.userId)
      const ranked = walletRows.filter(row=>row.userId === grant.userId || row.rank === grant.rank)
      if (run.status !== 'COMPLETED' || !run.finishedAt || grant.badgeId !== badgeId || grant.boardKey !== BOARD
        || ranked.length !== 1 || ranked[0].userId !== grant.userId || ranked[0].rank !== grant.rank || !uids.has(grant.userId)) { unconfirmed++; continue }
      if (grant.rank >= 1 && grant.rank <= 3) continue
      if (grant.rank < 1) { unconfirmed++; continue }
      wrong++; affected.add(grant.userId)
      const rows = await db.userBadgeSource.findMany({ where: {userId:grant.userId,badgeId}, orderBy:{id:'asc'} })
      const exact = rows.filter(row => row.sourceType === SOURCE && row.sourceId === sourceId)
      if (exact.length !== 1) { unconfirmed++; continue }
      const source = exact[0]
      if (!source.isActive || (source.expiresAt && source.expiresAt <= now)) continue
      activeWrong++
      const aggregate = await db.userBadge.findUnique({ where:{id:source.userBadgeId} })
      if (!aggregate || aggregate.userId !== grant.userId || aggregate.badgeId !== badgeId || !['ACTIVE','GRAYED'].includes(aggregate.status)) { unconfirmed++; continue }
      const other = rows.filter(row=>row.id!==source.id && row.isActive && (!row.expiresAt || row.expiresAt>now))
      candidateRows.push({ periodKey:run.periodKey, rank:grant.rank, uid:uids.get(grant.userId)!, userId:grant.userId, badgeId, grantId:grant.id, sourceId,
        exactSourceId:source.id, updatedAt:source.updatedAt.toISOString(), expiresAt:source.expiresAt?.toISOString()??null, otherSourceIds:other.map(row=>row.id), aggregateId:aggregate.id })
    }
    for (const walletRow of walletRows.filter(row=>row.rank>=1&&row.rank<=3)) {
      if (walletRows.filter(row=>row.rank===walletRow.rank || row.userId===walletRow.userId).length !== 1 || !run.finishedAt || run.status!=='COMPLETED') { unconfirmed++; continue }
      if (weekly.some(g=>g.userId===walletRow.userId&&g.rank===walletRow.rank&&g.badgeId===badgeId)) continue
      const at=run.finishedAt
      const legallyOwned=await db.userBadgeSource.findFirst({where:{
        userId:walletRow.userId,badgeId,grantedAt:{lte:at},AND:[{OR:[{expiresAt:null},{expiresAt:{gt:at}}]},{OR:[{revokedAt:null},{revokedAt:{gt:at}}]}],
      },select:{id:true}})
      if(!legallyOwned) missing++
    }
    if (run.status==='COMPLETED' && walletRows.length === 0) unconfirmed++
    summaries.push({ periodKey:run.periodKey, status:run.status, attempts:run.attempts, allBadgeGrants:weekly.length, wrong, activeWrong, missing, repeated, unconfirmed,
      walletBreakdown: walletRows.map(({rank,originalAmount,actualAmount})=>({rank,originalAmount,actualAmount})) })
  }
  const ordered = candidateRows.sort((a,b)=>a.periodKey.localeCompare(b.periodKey)||a.rank-b.rank||a.uid-b.uid)
  return { scope:MARK, badgeId, periods:summaries, affectedUsers:affected.size, candidateRows:ordered, sha256:checksum({scope:MARK,badgeId,rows:ordered}) }
}

async function run() {
  if (period && !/^week:\d{4}-\d{2}-\d{2}$/.test(period)) throw new Error('Expected an explicit weekly period key.')
  if (apply && (!period || !output || !expected || !/^[a-f0-9]{64}$/.test(expected))) throw new Error('Apply needs a single period, a private backup path, and the checksum of an explicitly approved dry run.')
  if (!apply) {
    const plan=await buildPlan()
    const { candidateRows, ...rest } = plan
    const report = { ...rest, candidates:candidateRows.map(({periodKey,rank,uid,expiresAt,otherSourceIds})=>({periodKey,rank,uid,expiresAt,otherActiveSources:otherSourceIds.length})), changed:0, dryRun:true }
    if(output) await writeFile(output, JSON.stringify(report,null,2)+'\n', { flag:'wx',mode:0o600 })
    console.log(JSON.stringify(report,null,2))
    return
  }
  const outcomes = await prisma.$transaction(async tx => withMySqlAdvisoryLocks(tx,[createMySqlAdvisoryLockName(MARK,period!)],async()=>{
    const plan=await buildPlan(tx)
    if (plan.sha256!==expected) throw new Error('Live plan no longer matches the approved snapshot. Re-run dry-run; no action taken.')
    if (!plan.candidateRows.length) return []
    const backups=[]
    for(const row of plan.candidateRows){
      const source=await tx.userBadgeSource.findUnique({where:{id:row.exactSourceId}})
      const aggregate=await tx.userBadge.findUnique({where:{id:row.aggregateId}})
      if(!source||!source.isActive||source.updatedAt.toISOString()!==row.updatedAt||!aggregate) throw new Error('Source changed before safety snapshot.')
      backups.push({row,source,aggregate})
    }
    await writeFile(output!,JSON.stringify({scope:MARK,sha256:plan.sha256,backups},null,2)+'\n',{flag:'wx',mode:0o600})
    const applied = []
    for (const row of plan.candidateRows) {
      // Existing per-user/badge transaction locks and source rechecks apply.
      // Leave the immutable leaderboard grant and its original notification in place.
      const result=await revokeBadgeAcquisitionSource({userId:row.userId,badgeId:row.badgeId,sourceType:SOURCE,sourceId:row.sourceId,
        revokeReason:'SYSTEM_REVOKED',deferOwnershipRecheck:true,transaction:tx,expectedSource:{id:row.exactSourceId,updatedAt:new Date(row.updatedAt)}})
      if (!result.revoked) throw new Error('Approved badge source not revoked; rolling back entire plan')
      applied.push({periodKey:row.periodKey,rank:row.rank,uid:row.uid,revoked:true})
    }
    return applied
  }),{timeout:120000,maxWait:10000,isolationLevel:'ReadCommitted'})
  console.log(JSON.stringify({scope:MARK,periodKey:period,sha256:expected,changed:outcomes.length,dryRun:false,candidates:outcomes}))
}

run().catch((error:unknown)=>{console.error(error instanceof Error ? error.message : 'Audit/repair failed');process.exitCode=1}).finally(()=>prisma.$disconnect())
