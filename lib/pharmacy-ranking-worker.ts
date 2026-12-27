import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isDeploymentDbMaintenanceHeld } from '@/lib/deployment-db-maintenance-hold'
import { runUnlessDeploymentHeld } from '@/lib/instagram/worker-hold'
import { projectPharmacyRankingBatch } from '@/lib/pharmacy-ranking-projection'
import { settlePharmacyRankingPeriod } from '@/lib/pharmacy-ranking-settlement'

const SWEEP_INTERVAL_MS=5000
const MAX_READY=16
const MAX_WAKE_MS=2000
const SETTLEMENT_INTERVAL_MS=60_000

/** Bounded ready selection. A gap or a not-yet-audited period cannot starve unrelated users. */
export async function readyPharmacyRankingBatches(limit=MAX_READY) {
  if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_READY) throw new Error('RANKING_INVALID_BATCH_LIMIT')
  return prisma.$queryRaw<{id:string}[]>(Prisma.sql`
    SELECT b.id FROM PharmacyRankingDrawBatch b
    JOIN PharmacyRankingPeriod p ON p.campaignId=b.campaignId
    LEFT JOIN PharmacyRankingUserPeriod u ON u.campaignId=b.campaignId AND u.userId=b.userId
    WHERE b.processedAt IS NULL AND p.backfillComplete=TRUE AND p.sealedAt IS NULL
      AND b.firstOrdinal=COALESCE(u.actualDraws,0)+1
    ORDER BY b.createdAt,b.id LIMIT ${limit}
  `)
}

/** Separate opt-in, no requests or production data writes while disabled.
 * Uses the existing worker's shutdown and DB maintenance gate; never executes a draw. */
export function startPharmacyRankingWorker() {
  if(process.env.ANGEL_GIFT_RANKING_WORKER_ENABLED!=='1')return async()=>{}
  let stopped=false
  let running:Promise<void>|null=null
  let lastSettlementCheck=0
  const wake=()=>{
    if(stopped||running||isDeploymentDbMaintenanceHeld())return
    running=(async()=>{
      const started=Date.now()
      try {
        const ready=await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld,()=>readyPharmacyRankingBatches())
        if(ready.held)return
        for(const row of ready.result){
          if(stopped||isDeploymentDbMaintenanceHeld()||Date.now()-started>MAX_WAKE_MS)break
          try { await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld,()=>projectPharmacyRankingBatch(row.id)) }
          catch(error){console.warn('[angel-gift.ranking-projection.failed]',{name:error instanceof Error?error.name:'UNKNOWN'})}
        }
        if(!stopped&&!isDeploymentDbMaintenanceHeld()&&process.env.ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED==='1'&&Date.now()-lastSettlementCheck>=SETTLEMENT_INTERVAL_MS){
          lastSettlementCheck=Date.now()
          const cutoff=new Date(lastSettlementCheck-SETTLEMENT_INTERVAL_MS)
          const candidates=await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld,()=>prisma.pharmacyRankingPeriod.findMany({
            where:{sealedAt:null,backfillComplete:true,Campaign:{status:{not:'DRAFT'},OR:[{endsAt:{lte:cutoff}},{status:'ENDED',updatedAt:{lte:cutoff}}]}},
            orderBy:[{endsAt:'asc'},{campaignId:'asc'}],take:4,select:{campaignId:true},
          }))
          if(!candidates.held){
            for(const period of candidates.result){
              if(stopped||isDeploymentDbMaintenanceHeld())break
              try { const result=await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld,()=>settlePharmacyRankingPeriod(period.campaignId)); if(!result.held&&result.result==='SETTLED')break }
              catch(error){console.warn('[angel-gift.ranking-settlement.failed]',{name:error instanceof Error?error.name:'UNKNOWN'})}
            }
          }
        }
      }catch(error){console.warn('[angel-gift.ranking-worker.failed]',{name:error instanceof Error?error.name:'UNKNOWN'})}
    })().finally(()=>{running=null})
  }
  const timer=setInterval(wake,SWEEP_INTERVAL_MS)
  timer.unref?.()
  wake()
  return async()=>{stopped=true;clearInterval(timer);await running}
}
