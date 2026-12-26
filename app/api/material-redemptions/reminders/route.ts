import { NextResponse } from 'next/server'
import { requireRequestUser, rejectInvalidRequestOrigin, enforceApiRateLimit } from '@/lib/security'
import {
  listMaterialReminderCandidates, claimMaterialReminders, materialReminderClaimStatus,
  recordMaterialReminderEvent, dismissMaterialReminders, attributeMaterialReminderOrder,
  MaterialReminderError, materialReminderRuntimeEnabled,
} from '@/lib/material-reminders'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
function fail(error:unknown){
  if(error instanceof MaterialReminderError)return NextResponse.json({ok:false,code:error.code,message:error.message},{status:error.status,headers})
  console.error('[material-reminder]',error instanceof Error?error.name:'unknown')
  return NextResponse.json({ok:false,message:'兑换提醒暂不可用'},{status:503,headers})
}
export async function GET(request:Request){
  const guard=await requireRequestUser(request)
  if(!guard.user)return guard.response
  const params=new URL(request.url).searchParams
  const ids=params.getAll('exposure')
  if(!materialReminderRuntimeEnabled())return NextResponse.json({ok:true,enabled:false,serverNow:new Date().toISOString(),nextCheckAt:null,candidates:[],items:[]},{headers})
  const limited=await enforceApiRateLimit(request,guard.user.id,{
    endpoint:'/api/material-redemptions/reminders:read',ip:{limit:1200,windowSeconds:60},user:{limit:60,windowSeconds:60},
  })
  if(limited)return limited
  try{
    const data=ids.length?await materialReminderClaimStatus(guard.user.id,ids):await listMaterialReminderCandidates(guard.user.id)
    return NextResponse.json({ok:true,...data},{headers})
  }catch(error){return fail(error)}
}
export async function POST(request:Request){
  const origin=rejectInvalidRequestOrigin(request)
  if(origin)return origin
  const guard=await requireRequestUser(request)
  if(!guard.user)return guard.response
  const length=Number(request.headers.get('content-length')||0)
  if(length>32_768)return NextResponse.json({ok:false,message:'提醒请求过大'},{status:413,headers})
  const limited=await enforceApiRateLimit(request,guard.user.id,{
    endpoint:'/api/material-redemptions/reminders:event',ip:{limit:1600,windowSeconds:60},user:{limit:120,windowSeconds:60},
  })
  if(limited)return limited
  const body=await request.json().catch(()=>null) as Record<string,unknown>|null
  if(!body||Array.isArray(body)||typeof body.action!=='string')return NextResponse.json({ok:false,message:'提醒操作无效'},{status:400,headers})
  try{
    if(body.action==='claim')return NextResponse.json({ok:true,enabled:materialReminderRuntimeEnabled(),serverNow:new Date().toISOString(),
      cards:await claimMaterialReminders(guard.user.id,body.nonce,body.candidates)},{headers})
    if(body.action==='shown'||body.action==='click')return NextResponse.json(await recordMaterialReminderEvent(guard.user.id,body.nonce,body.exposureId,body.action),{headers})
    if(body.action==='dismiss')return NextResponse.json(await dismissMaterialReminders(guard.user.id,body.nonce,body.exposureIds),{headers})
    if(body.action==='attribute')return NextResponse.json(await attributeMaterialReminderOrder(guard.user.id,body.exposureId,body.orderId),{headers})
    return NextResponse.json({ok:false,message:'提醒操作无效'},{status:400,headers})
  }catch(error){return fail(error)}
}
