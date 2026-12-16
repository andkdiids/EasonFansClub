import {rewardNoticeLink} from '@/lib/reward-notice-link'
import { type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { awardRegistrationFee } from '@/lib/registration-fee'
import { upsertNotificationWithDb } from '@/lib/notification-write'
import { completedFrameRevenueWeek, frameSettlementAmount } from '@/lib/avatar-frame-market-rules'
import { FrameMarketError, withFrameTransactionRetry } from '@/lib/avatar-frame-market'

const formatUnits=(value:bigint)=>`${value/BigInt(1000)}.${String(value%BigInt(1000)).padStart(3,'0')}`
/** Periods are fixed Monday Shanghai boundaries, not client-selected date ranges. */
export async function settleFrameCreator(creatorId:string,weekStart:Date,options:{db?:PrismaClient;clock?:()=>Date}={}) {
  const db=options.db??prisma,now=options.clock?.()??new Date()
  const expected=completedFrameRevenueWeek(new Date(weekStart.getTime()+7*86400000+10*60000))
  if(!Number.isFinite(weekStart.getTime())||expected.start.getTime()!==weekStart.getTime())throw new FrameMarketError('INVALID_SETTLEMENT_PERIOD',400)
  if(now<expected.dueAt)throw new FrameMarketError('SETTLEMENT_NOT_DUE')
  const where={creatorId_weekStart:{creatorId,weekStart}}
  try {
    return await withFrameTransactionRetry(()=>db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM User WHERE id=${creatorId} FOR UPDATE`
      const run=await tx.frameRevenueSettlement.upsert({where,create:{creatorId,weekStart,weekEnd:expected.end},update:{}})
      if(run.status==='COMPLETED')return {run,duplicate:true}
      const earlier=await tx.frameRevenueEntry.findFirst({where:{Month:{creatorId},weekStart:{lt:weekStart},settlementId:null},select:{id:true}})
      if(earlier)throw new FrameMarketError('EARLIER_PERIOD_PENDING')
      const account=await tx.frameRevenueAccount.upsert({where:{creatorId},create:{creatorId},update:{}})
      const entryWhere={Month:{creatorId},weekStart,settlementId:null}
      const aggregate=await tx.frameRevenueEntry.aggregate({where:entryWhere,_sum:{effectiveUnits:true},_count:{_all:true}})
      const effective=aggregate._sum.effectiveUnits??BigInt(0)
      const count=aggregate._count._all
      const amount=frameSettlementAmount(effective,account.carryUnits)
      if(amount.payable>BigInt(2147483647))throw new FrameMarketError('SETTLEMENT_BALANCE_RANGE')
      let pointLogId:string|null=null
      if(amount.payable>BigInt(0)){
        const businessKey=`avatar-frame-settlement:${run.id}`
        const credit=await awardRegistrationFee(tx,{userId:creatorId,requestedAmount:Number(amount.payable),action:'AVATAR_FRAME_CREATOR_SETTLEMENT',reason:'跳蚤市场 · 每周创作收益',businessKey,now})
        if(credit.duplicate||credit.awardedAmount!==Number(amount.payable))throw new FrameMarketError('SETTLEMENT_LEDGER_RECONCILIATION_REQUIRED')
        pointLogId=(await tx.pointLog.findUniqueOrThrow({where:{businessKey},select:{id:true}})).id
      }
      const claimed=await tx.frameRevenueEntry.updateMany({where:entryWhere,data:{settlementId:run.id}})
      if(claimed.count!==count)throw new FrameMarketError('SETTLEMENT_ENTRIES_CHANGED')
      await tx.frameRevenueAccount.update({where:{creatorId},data:{carryUnits:amount.carry,lifetimePaid:{increment:amount.payable}}})
      const settled=await tx.frameRevenueSettlement.update({where:{id:run.id},data:{status:'COMPLETED',effectiveExchangeCount:count,effectiveUnits:effective,carryBefore:account.carryUnits,paidPoints:Number(amount.payable),carryAfter:amount.carry,pointLogId,completedAt:now,lastError:null,attempts:{increment:1}}})
      if(amount.payable>BigInt(0)){
        const key=`avatar-frame-settlement:${run.id}`
        await upsertNotificationWithDb(tx,{where:{recipientId_key:{recipientId:creatorId,key}},create:{recipientId:creatorId,type:'SYSTEM',key,title:'跳蚤市场 · 创作收益到账',content:`上一周有效兑换${count}次，有效收益${formatUnits(effective)}挂号费，本次到账${amount.payable}挂号费，剩余小数结余${formatUnits(amount.carry)}挂号费。`,link:rewardNoticeLink(pointLogId)},update:{}},{operation:'avatar-frame.weekly-settlement'})
      }
      return {run:settled,duplicate:false}
    },{timeout:30000,maxWait:15000}))
  }catch(error){
    // A failure row is metadata only, never a substitute for a committed payment.
    // Conditional update cannot overwrite another instance's completed settlement.
    const failure=error instanceof Error?error.message.slice(0,1000):'SETTLEMENT_FAILED'
    await db.frameRevenueSettlement.upsert({where,create:{creatorId,weekStart,weekEnd:expected.end,status:'FAILED',lastError:failure,attempts:0},update:{}})
    await db.frameRevenueSettlement.updateMany({where:{creatorId,weekStart,status:{not:'COMPLETED'}},data:{status:'FAILED',lastError:failure,attempts:{increment:1}}})
    throw error
  }
}
/** Catch up every missing period represented by unsettled earnings, oldest first. */
export async function settleDueFrameRevenue(options:{db?:PrismaClient;clock?:()=>Date}={}) {
  const db=options.db??prisma,now=options.clock?.()??new Date(),period=completedFrameRevenueWeek(now)
  const latest=now>=period.dueAt?period.end:period.start
  let cursorWeek=new Date(0),cursorCreator=''
  const results=[]
  for(;;){
    const due=await db.$queryRaw<Array<{creatorId:string;weekStart:Date}>>`SELECT m.creatorId,e.weekStart FROM FrameRevenueEntry e JOIN FrameRevenueMonth m ON m.id=e.monthId WHERE e.settlementId IS NULL AND e.weekStart<${latest} AND (e.weekStart>${cursorWeek} OR (e.weekStart=${cursorWeek} AND m.creatorId>${cursorCreator})) GROUP BY m.creatorId,e.weekStart ORDER BY e.weekStart,m.creatorId LIMIT 100`
    if(!due.length)break
    for(const e of due){
      try{const result=await settleFrameCreator(e.creatorId,e.weekStart,options);results.push({creatorId:e.creatorId,weekStart:e.weekStart,result:'PASS',settlementId:result.run.id})}
      catch{results.push({creatorId:e.creatorId,weekStart:e.weekStart,result:'FAIL'})}
    }
    cursorWeek=due[due.length-1].weekStart;cursorCreator=due[due.length-1].creatorId
  }
  return results
}
