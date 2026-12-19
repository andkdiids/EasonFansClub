import { NextResponse } from 'next/server'
import { requireRequestUser } from '@/lib/security'
import { creatorFrameRevenue } from '@/lib/frame-creator-revenue'
import { FrameMarketError } from '@/lib/avatar-frame-market'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function GET(request:Request){
 const guard=await requireRequestUser(request)
 if(!guard.user)return guard.response
 const q=new URL(request.url).searchParams
 if(q.has('creatorId')||q.has('userId'))return NextResponse.json({code:'OWNER_SCOPE_ONLY'},{status:403,headers})
 try{
  const result=await creatorFrameRevenue(guard.user.id,{month:q.get('month')||undefined,productId:q.get('productId')||undefined,
   date:q.get('date')||undefined,page:Number(q.get('page')||1),productPage:Number(q.get('productPage')||1),
   settlementPage:Number(q.get('settlementPage')||1)})
  return NextResponse.json(result,{headers})
 }catch(error){
  return NextResponse.json({code:error instanceof FrameMarketError?error.code:'REVENUE_UNAVAILABLE'},
   {status:error instanceof FrameMarketError?error.status:503,headers})
 }
}
