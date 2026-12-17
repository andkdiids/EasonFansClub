import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { consumeRateLimit, requireAdmin, rejectInvalidRequestOrigin } from '@/lib/security'
import { adminPackets, adminPacketRecords, createPacket, editPacketPresentation, transitionPacket, exportPacketRecords, packetUsesShun, previewPacketAllocation } from '@/lib/redemption-packets'

export const dynamic = 'force-dynamic'
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:redemptionNoStoreHeaders})
export async function GET(request: Request) {
 const guard=await requireAdmin('redemption_code_manage')
 if(!guard.user)return guard.response
 const url=new URL(request.url)
 const id=url.searchParams.get('id')
 try {
  const exportId=url.searchParams.get('export')
  if(exportId){
   const stream=await exportPacketRecords(guard.user.id,exportId)
   return new Response(stream,{headers:{...redemptionNoStoreHeaders,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="packet-records.csv"'}})
  }
  if (!id) return reply({packets:await adminPackets()})
  const page=Math.max(0,Math.min(100000,Math.trunc(Number(url.searchParams.get('page')))||0))
  return reply(await adminPacketRecords(id,page*30))
 } catch(e){return redemptionErrorResponse(e,'admin.redemption-packet.list')}
}
export async function POST(request:Request){
 const invalid=rejectInvalidRequestOrigin(request)
 if(invalid)return invalid
 const guard=await requireAdmin('redemption_code_manage')
 if(!guard.user)return guard.response
 try{
  const body=await request.json().catch(()=>null)
  if(new URL(request.url).searchParams.get('preview')==='1'){
   const budget=await consumeRateLimit(guard.user.id,'red-packet-distribution-preview',20,30)
   if(budget.limited)return reply({message:'预览过于频繁，请稍后再试'},429)
   return reply(previewPacketAllocation(body))
  }
  if(body?.reward?.type==='SHUN_ITEM' || (body?.reward?.type==='COMBINED_V1' &&
    Array.isArray(body.reward.groups) && body.reward.groups.some((group: { bonuses?: unknown }) => Array.isArray(group?.bonuses) &&
      group.bonuses.some((bonus: { type?: unknown }) => bonus?.type === 'SHUN_ITEM')))){
   const assetGuard=await requireAdmin('user_reward_manage')
   if(!assetGuard.user)return assetGuard.response
  }
  if ((body?.reward?.type==='RANDOM_POINTS' || body?.reward?.type==='MIXED_BADGE') && body.reward.allocationMode==null) {
   body.reward.allocationMode='UNIFORM'
  }
  return reply({packet:await createPacket(guard.user.id,body)},201)
 }
 catch(e){return redemptionErrorResponse(e,'admin.redemption-packet.create')}
}
export async function PATCH(request:Request){
 const invalid=rejectInvalidRequestOrigin(request)
 if(invalid)return invalid
 const guard=await requireAdmin('redemption_code_manage')
 if(!guard.user)return guard.response
 const body=await request.json().catch(()=>null)
 if(typeof body?.id!=='string'||(!['PUBLISH','END','CANCEL','EDIT_PRESENTATION'].includes(body?.action)))return reply({message:'操作不正确'},400)
 try{
  if(body.action==='END' && body.confirmed!==true)return reply({message:'请确认提前结束红包'},400)
  if(body.action==='EDIT_PRESENTATION')return reply({packet:await editPacketPresentation(guard.user.id,body.id,body.presentation)})
  if(body.action==='PUBLISH'&&await packetUsesShun(body.id)){
   const assetGuard=await requireAdmin('user_reward_manage')
   if(!assetGuard.user)return assetGuard.response
  }
  return reply({packet:await transitionPacket(guard.user.id,body.id,body.action)})
 }
 catch(e){return redemptionErrorResponse(e,'admin.redemption-packet.transition')}
}
