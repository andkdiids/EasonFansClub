import { NextResponse } from 'next/server'
import { resolveRequestAuth } from '@/lib/security'
import { getHomeMarketRecommendations } from '@/lib/home-market-recommendations'
import { safeDb } from '@/lib/db-timeout'
import { createPostNextAdmission } from '@/lib/post-next-admission'

// Optional read-only module: no new DB write/queue and no contention with
// actual post navigation. Keep the permit until the underlying read settles.
const gate=createPostNextAdmission({maxActive:6,maxAccounts:4096,maxAccountActive:1,burst:4,perMinute:12})

export const dynamic='force-dynamic'
export const revalidate=0

export async function GET(request:Request){
  const auth=await resolveRequestAuth(request)
  if(auth.response)return auth.response
  const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
  if(!auth.user)return NextResponse.json({items:[]},{headers})
  const permit=await gate.acquire(auth.user.id,request.signal)
  if(!('release' in permit))return NextResponse.json({items:[]},{status:429,headers:{...headers,'Retry-After':String(permit.retryAfter)}})
  const items=await safeDb('FrameMarketProduct.findMany home.marketRecommendations',getHomeMarketRecommendations().finally(permit.release),[],2500)
  return NextResponse.json({items},{headers})
}
