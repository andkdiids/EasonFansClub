import { prisma } from '@/lib/prisma'
import { settlePharmacyRankingPeriod } from '@/lib/pharmacy-ranking-settlement'
import { initializeHistoricalPharmacyRankingPeriod, backfillPharmacyRankingPeriod, rollbackHistoricalPharmacyRankingPrefix } from '@/lib/pharmacy-ranking-backfill'
async function main(){
  const mode=process.argv[2],campaignId=process.argv[3]?.trim()
  const batches=Number(process.env.ANGEL_GIFT_RANKING_BACKFILL_BATCHES??1)
  if(!campaignId||!['initialize','backfill','rollback-prefix','settle'].includes(mode)||!Number.isSafeInteger(batches)||batches<1||batches>10)throw new Error('RANKING_BACKFILL_INVALID_ARGS')
  if(mode==='settle'){
    if(process.env.ANGEL_GIFT_RANKING_BACKFILL_ENABLED!=='1'||process.env.ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED!=='1')throw Error('RANKING_SETTLEMENT_SCOPE_DISABLED')
    console.info(JSON.stringify({status:await settlePharmacyRankingPeriod(campaignId)}));return
  }
  if(mode==='initialize'){console.info(JSON.stringify(await initializeHistoricalPharmacyRankingPeriod(campaignId)));return}
  let processed=0,complete=false
  for(let n=0;n<batches;n++){const result=mode==='rollback-prefix'?await rollbackHistoricalPharmacyRankingPrefix(campaignId):await backfillPharmacyRankingPeriod(campaignId);processed+=result.processed;complete=result.complete;if(complete)break}
  console.info(JSON.stringify({processed,complete}))
}
main().catch((error:unknown)=>{console.error('[angel-gift.ranking-backfill.failed]',{name:error instanceof Error?error.name:'UNKNOWN'});process.exitCode=1}).finally(()=>prisma.$disconnect())
