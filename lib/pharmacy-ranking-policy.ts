import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { createAdminActionAudit, adminAuditOperations } from '@/lib/admin-audit'
import { DEFAULT_PHARMACY_RANK_POINTS } from '@/lib/pharmacy-ranking-core'
import { readPharmacyRankingPointBands } from '@/lib/pharmacy-ranking-settlement'

export async function readRankingPolicy(){
  const latest=await prisma.pharmacyRankingPointPolicy.findFirst({orderBy:{version:'desc'}})
  return latest?{version:latest.version,pointBands:readPharmacyRankingPointBands(latest.pointBands),effectiveAt:latest.effectiveAt}:{version:1,pointBands:DEFAULT_PHARMACY_RANK_POINTS,effectiveAt:null}
}

/** Create a future-period template. Never mutate or recalculate existing period snapshots. */
export async function createRankingPolicy(input:{operatorId:string;expectedVersion:number;pointBands:Prisma.JsonValue}){
  if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||input.expectedVersion>=2147483647)throw new Error('RANKING_INVALID_VERSION')
  const pointBands=readPharmacyRankingPointBands(input.pointBands)
  return prisma.$transaction(async tx=>{
    const latest=(await tx.$queryRaw<{version:number;pointBands:Prisma.JsonValue}[]>`SELECT version,pointBands FROM PharmacyRankingPointPolicy ORDER BY version DESC LIMIT 1 FOR UPDATE`)[0]
    if((latest?.version??1)!==input.expectedVersion)return null
    const now=new Date(),version=input.expectedVersion+1
    const policy=await tx.pharmacyRankingPointPolicy.create({data:{version,pointBands,effectiveAt:now,createdAt:now,createdById:input.operatorId}})
    await createAdminActionAudit(tx,{operatorId:input.operatorId,action:'UPDATE_SETTING',operationType:adminAuditOperations.ANGEL_GIFT_CAMPAIGN_UPDATE,targetType:'PHARMACY_RANKING_POINT_POLICY',targetId:String(version),metadata:{scope:'RANKING_POINT_POLICY',beforeVersion:latest?.version??1,before:latest?.pointBands??DEFAULT_PHARMACY_RANK_POINTS.map(x=>({...x})),after:pointBands,effectiveAt:now.toISOString()} as Prisma.InputJsonValue})
    return {version:policy.version,pointBands,effectiveAt:policy.effectiveAt}
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,maxWait:3000,timeout:8000})
}
