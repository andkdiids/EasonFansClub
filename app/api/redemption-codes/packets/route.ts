import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { claimPacket, lookupPacket, packetHistory, readPacketClaimDetails } from '@/lib/redemption-packets'

export const dynamic = 'force-dynamic'
export async function GET(request: Request) {
  const guard=await requireRequestUser(request)
  if(!guard.user) return guard.response
  try { return NextResponse.json({records:await packetHistory(guard.user.id)},{headers:redemptionNoStoreHeaders}) }
  catch(error){return redemptionErrorResponse(error,'redemption-packet.history')}
}
export async function POST(request: Request) {
  const invalid=rejectInvalidRequestOrigin(request)
  if(invalid) return invalid
  const guard=await requireRequestUser(request)
  if(!guard.user) return guard.response
  const limit=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/redemption-codes/packets',ip:{limit:40,windowSeconds:60},user:{limit:15,windowSeconds:60}},'红包请求太频繁，请稍后再试')
  if(limit) return limit
  const body=await request.json().catch(()=>null)
  if(typeof body?.password!=='string' || !['LOOKUP','CLAIM','DETAILS'].includes(body?.action) || (body.action==='CLAIM' && typeof body.requestKey!=='string')) {
    return NextResponse.json({message:'红包请求不正确'},{status:400,headers:redemptionNoStoreHeaders})
  }
  try {
    const data = body.action === 'DETAILS' ? await readPacketClaimDetails(guard.user.id, body.password, body.before ?? null)
      : body.action === 'LOOKUP' ? await lookupPacket(guard.user.id,body.password) : await claimPacket(guard.user.id,body.password,body.requestKey)
    return NextResponse.json(data,{headers:redemptionNoStoreHeaders})
  } catch(error) {return redemptionErrorResponse(error,'redemption-packet.request')}
}
