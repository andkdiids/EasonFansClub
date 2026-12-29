import {createHash} from 'node:crypto'
import {prisma} from '@/lib/prisma'
import {repairActiveLegacyPharmacyRankingUser} from '@/lib/pharmacy-ranking-repair'
import {readPharmacyRankingSnapshot} from '@/lib/pharmacy-ranking-projection'

async function main(){
 const mode=process.argv[2]
 const {ANGEL_GIFT_RANKING_REPAIR_OPERATOR:operatorId,ANGEL_GIFT_RANKING_REPAIR_USER:userId,ANGEL_GIFT_RANKING_REPAIR_CAMPAIGN:campaignId,
  ANGEL_GIFT_RANKING_REPAIR_REASON:reason,ANGEL_GIFT_RANKING_REPAIR_CONFIRMATION:confirmation,
  ANGEL_GIFT_RANKING_REPAIR_CURSOR:cursor=''}=process.env
 if(process.env.ANGEL_GIFT_RANKING_REPAIR_ENABLED!=='1'||!operatorId||!campaignId||!reason)throw Error('RANKING_REPAIR_INVALID_ARGS')
 if(mode==='preview'||mode==='apply'){
  if(!userId||mode==='apply'&&!confirmation)throw Error('RANKING_REPAIR_INVALID_ARGS')
  console.info(JSON.stringify(await repairActiveLegacyPharmacyRankingUser({operatorId,userId,campaignId,reason,...(mode==='apply'?{confirmation}:{})})))
  return
 }
 const limit=Number(process.env.ANGEL_GIFT_RANKING_REPAIR_LIMIT??10)
 if(!['preview-batch','apply-batch'].includes(mode)||!Number.isSafeInteger(limit)||limit<1||limit>25||mode==='apply-batch'&&!confirmation)throw Error('RANKING_REPAIR_INVALID_ARGS')
 const period=await prisma.pharmacyRankingPeriod.findUniqueOrThrow({where:{campaignId}})
 const snapshot=readPharmacyRankingSnapshot(period)
 if(period.sealedAt||!period.backfillComplete||snapshot.evidence!=='VERIFIED'||!snapshot.targets.length)throw Error('RANKING_ACTIVE_REPAIR_PERIOD_INVALID')
 const candidates=await prisma.pharmacyRankingUserPeriod.findMany({where:{campaignId,evidence:'HISTORICAL_INCOMPLETE',completionOrdinal:null,collected:snapshot.targets.length,...(cursor?{userId:{gt:cursor}}:{})},
  orderBy:{userId:'asc'},take:limit,select:{userId:true}})
 const previews=[]
 for(const candidate of candidates)previews.push({userId:candidate.userId,result:await repairActiveLegacyPharmacyRankingUser({operatorId,userId:candidate.userId,campaignId,reason})})
 const expected=createHash('sha256').update(JSON.stringify({operatorId,campaignId,reason,cursor,previews})).digest('hex')
 const counts:Record<string,number>={}
 for(const preview of previews)counts[preview.result.status]=(counts[preview.result.status]??0)+1
 const nextCursor=candidates.at(-1)?.userId??cursor
 if(mode==='preview-batch'){console.info(JSON.stringify({status:'PREVIEW_BATCH',confirmation:expected,candidates:candidates.length,counts,nextCursor,complete:candidates.length<limit}));return}
 if(expected!==confirmation)throw Error('RANKING_REPAIR_CONFIRMATION_CHANGED')
 const applied:Record<string,number>={}
 for(const p of previews){
  if(p.result.status!=='PREVIEW')continue
  let status:string
  try{status=(await repairActiveLegacyPharmacyRankingUser({operatorId,userId:p.userId,campaignId,reason,confirmation:p.result.confirmation})).status}
  catch(e){if(!(e instanceof Error)||e.message!=='RANKING_REPAIR_CONFIRMATION_CHANGED')throw e;status='CHANGED_RETRY'}
  applied[status]=(applied[status]??0)+1
 }
 console.info(JSON.stringify({status:'APPLY_BATCH',candidates:candidates.length,counts,applied,nextCursor,complete:candidates.length<limit}))
}
main().catch((e:unknown)=>{console.error('[angel-gift.active-legacy-repair.failed]',{name:e instanceof Error?e.name:'UNKNOWN',code:e instanceof Error&&/^RANKING_[A-Z_]+$/.test(e.message)?e.message:'UNKNOWN'});process.exitCode=1}).finally(()=>prisma.$disconnect())
