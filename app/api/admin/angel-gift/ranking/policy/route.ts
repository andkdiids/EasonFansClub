import { NextResponse } from 'next/server'
import { rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { createRankingPolicy, readRankingPolicy } from '@/lib/pharmacy-ranking-policy'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function GET(){
  if(process.env.ANGEL_GIFT_RANKING_READ_ENABLED!=='1')return NextResponse.json({ok:false,code:'RANKING_DISABLED'},{status:404,headers})
  const guard=await requireAdmin('angel_gift_manage');if(!guard.user)return guard.response
  return NextResponse.json({ok:true,data:await readRankingPolicy()},{headers})
}
export async function POST(request:Request){
  const originError=rejectInvalidRequestOrigin(request);if(originError)return originError
  if(process.env.ANGEL_GIFT_RANKING_READ_ENABLED!=='1')return NextResponse.json({ok:false,code:'RANKING_DISABLED'},{status:404,headers})
  const guard=await requireAdmin('angel_gift_manage');if(!guard.user)return guard.response
  const body=await request.json().catch(()=>null)
  if(!body||!Array.isArray(body.pointBands)||!Number.isSafeInteger(body.expectedVersion))return NextResponse.json({ok:false,code:'INVALID_RANKING_POLICY'},{status:400,headers})
  try{
    const data=await createRankingPolicy({operatorId:guard.user.id,expectedVersion:body.expectedVersion,pointBands:body.pointBands})
    if(!data)return NextResponse.json({ok:false,code:'RANKING_POLICY_CHANGED',message:'积分规则已变更，请刷新后重试'},{status:409,headers})
    return NextResponse.json({ok:true,data},{status:201,headers})
  }catch(error){
    if(error instanceof Error&&['RANKING_INVALID_POINTS','RANKING_INVALID_VERSION'].includes(error.message))return NextResponse.json({ok:false,code:error.message},{status:400,headers})
    console.error('[admin.angel-gift.ranking.policy]',{name:error instanceof Error?error.name:'UNKNOWN'})
    return NextResponse.json({ok:false,code:'RANKING_POLICY_UNAVAILABLE'},{status:503,headers})
  }
}
