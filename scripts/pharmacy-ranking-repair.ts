import { prisma } from '@/lib/prisma'
import { repairSealedPharmacyRankingUser } from '@/lib/pharmacy-ranking-repair'
async function main(){
 const mode=process.argv[2]
 const {ANGEL_GIFT_RANKING_REPAIR_OPERATOR:operatorId,ANGEL_GIFT_RANKING_REPAIR_USER:userId,ANGEL_GIFT_RANKING_REPAIR_CAMPAIGN:campaignId,ANGEL_GIFT_RANKING_REPAIR_REASON:reason,ANGEL_GIFT_RANKING_REPAIR_CONFIRMATION:confirmation}=process.env
 if(!operatorId||!userId||!campaignId||!reason||!(mode==='preview'||mode==='apply')||mode==='apply'&&!confirmation)throw Error('RANKING_REPAIR_INVALID_ARGS')
 const result=await repairSealedPharmacyRankingUser({operatorId,userId,campaignId,reason,...(mode==='apply'?{confirmation}:{})})
 console.info(JSON.stringify(result))
}
main().catch((error:unknown)=>{console.error('[angel-gift.ranking-repair.failed]',{name:error instanceof Error?error.name:'UNKNOWN',code:error instanceof Error&&/^RANKING_[A-Z_]+$/.test(error.message)?error.message:'UNKNOWN'});process.exitCode=1}).finally(()=>prisma.$disconnect())
