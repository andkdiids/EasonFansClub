import { readFrameJson } from '@/lib/studio/frame-request'
import { frameMarketMessage } from '@/lib/frame-market-messages'
import { NextResponse } from 'next/server'
import { requireRequestUser, rejectInvalidRequestOrigin, enforceApiRateLimit } from '@/lib/security'
import { purchaseFrame, FrameMarketError } from '@/lib/avatar-frame-market'
export const runtime='nodejs'
export async function POST(request:Request,{params}:{params:Promise<{productId:string}>}){
 const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/market/avatar-frames/purchase',ip:{limit:90,windowSeconds:60},user:{limit:30,windowSeconds:60}});if(limited)return limited
 let body:Record<string,unknown>
 try{body=await readFrameJson(request,4096);if(!body||typeof body!=='object'||Array.isArray(body))throw Error()}catch{return NextResponse.json({code:'INVALID_REQUEST'},{status:400})}
 if(Object.keys(body).some(k=>!['durationDays','requestKey','ruleVersion'].includes(k))||![30,60].includes(Number(body.durationDays))||typeof body.durationDays!=='number'||!Number.isSafeInteger(body.ruleVersion))return NextResponse.json({code:'INVALID_PURCHASE_OPTIONS',message:'请选择30天或60天，不可自行指定价格或收益'},{status:400})
 const requestKey=request.headers.get('Idempotency-Key')||body.requestKey
 if(typeof requestKey!=='string'||(body.requestKey&&body.requestKey!==requestKey))return NextResponse.json({code:'INVALID_IDEMPOTENCY_KEY'},{status:400})
 try{
  const {productId}=await params
  const result=await purchaseFrame({buyerId:guard.user.id,productId,durationDays:body.durationDays as 30|60,requestKey,expectedRuleVersion:body.ruleVersion as number})
  return NextResponse.json(result,{status:result.duplicate?200:201,headers:{'Cache-Control':'private, no-store',Vary:'Cookie, Authorization'}})
 }catch(error){
  const insufficient=error instanceof RangeError&&error.message==='REGISTRATION_FEE_INSUFFICIENT'
  const code=error instanceof FrameMarketError?error.code:insufficient?'INSUFFICIENT_BALANCE':'PURCHASE_FAILED'
  return NextResponse.json({code,message:insufficient?'挂号费余额不足':error instanceof FrameMarketError?frameMarketMessage(error.code):'兑换暂时未完成，可使用同一请求重试'},{status:error instanceof FrameMarketError?error.status:insufficient?402:503})
 }
}
