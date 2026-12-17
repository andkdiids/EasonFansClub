import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { RedemptionPacketAdmission, RedemptionPacketAdmissionBusyError } from '@/lib/redemption-packet-admission'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { claimPacket, lookupPacket, packetHistory, readOwnedPacketClaimDetails, readPacketClaimDetails } from '@/lib/redemption-packets'

import { authoritativePacketReceipt, packetRequestKeyPattern, packetViewerScope } from '@/lib/redemption-packet-receipt'
import { packetReceiptPilotEnabled } from '@/lib/redemption-packet-receipt-pilot'

export const dynamic = 'force-dynamic'
const packetReadAdmission = new RedemptionPacketAdmission({maxConcurrent:6,maxQueued:192,maxQueuedPerPacket:1,waitMs:4_000})
const busyMessage='活动火爆，请稍后再试'
function busy() {
  return NextResponse.json({ok:false,code:'PACKET_BUSY',message:busyMessage},{status:503,headers:{...redemptionNoStoreHeaders,'Retry-After':'3'}})
}
function pilotDisabled() {
  return NextResponse.json({state:'UNKNOWN',message:'领取确认已停用，请重新进入红包页面'},{status:409,headers:redemptionNoStoreHeaders})
}
function handleError(error:unknown,scope:string) {
  if (error instanceof Response) return error
  if (error instanceof RedemptionPacketAdmissionBusyError ||
      (error && typeof error==='object' && 'code' in error && ['P2024','P2028','P2034'].includes(String(error.code)))) return busy()
  const response=redemptionErrorResponse(error,scope)
  return response.status>=500 ? busy() : response
}
export async function GET(request: Request) {
  try {
    return await packetReadAdmission.run(randomUUID(),async()=>{
      const guard=await requireRequestUser(request)
      if(!guard.user) return guard.response
      const params = new URL(request.url).searchParams
      const pilot = params.get('receiptProtocol') === '1'
      if (pilot && (!packetReceiptPilotEnabled(guard.user.id) || params.get('viewerScope') !== packetViewerScope(guard.user.id))) return pilotDisabled()
      const packetId = params.get('packetId'), requestKey = params.get('requestKey'), proofId = params.get('proofId')
      if (pilot && (packetId !== null || requestKey !== null || proofId !== null)) {
        if (proofId !== null ? packetId !== null || requestKey !== null || !/^[a-z0-9-]{10,64}$/i.test(proofId)
          : !packetId || !/^[a-z0-9-]{10,64}$/i.test(packetId) || !requestKey || !packetRequestKeyPattern.test(requestKey)) {
          return NextResponse.json({state:'UNKNOWN'},{status:400,headers:redemptionNoStoreHeaders})
        }
        const limited = await enforceApiRateLimit(request,guard.user.id,{endpoint:'redemption-packet-receipt-check',ip:{limit:90,windowSeconds:60},user:{limit:30,windowSeconds:60}},busyMessage)
        if (limited) return limited
        const result = await authoritativePacketReceipt(guard.user.id, proofId !== null ? {id:proofId} : {packetId:packetId!,requestKey:requestKey!})
        return NextResponse.json(result,{headers:redemptionNoStoreHeaders})
      }
      const receiptId = params.get('receiptId')
      if (receiptId !== null) {
        const cursor = params.get('cursor')
        if (!/^[a-z0-9-]{10,64}$/i.test(receiptId) || (cursor !== null && cursor.length > 128)) {
          return NextResponse.json({ message:'领取详情参数无效' },{status:400,headers:redemptionNoStoreHeaders})
        }
        const limited = await enforceApiRateLimit(request,guard.user.id,{endpoint:'redemption-packet-history-details',ip:{limit:90,windowSeconds:60},user:{limit:30,windowSeconds:60}},busyMessage)
        if (limited) return limited
        if (pilot && (await authoritativePacketReceipt(guard.user.id, {id:receiptId})).state !== 'CONFIRMED') {
          return NextResponse.json({state:'UNKNOWN',message:'领取结果暂未确认'},{status:409,headers:redemptionNoStoreHeaders})
        }
        return NextResponse.json(await readOwnedPacketClaimDetails(guard.user.id,receiptId,cursor),{headers:redemptionNoStoreHeaders})
      }
      const records = await packetHistory(guard.user.id)
      return NextResponse.json({records:pilot ? records.map(({id,createdAt,packet}) => ({id,createdAt,packet})) : records},{headers:redemptionNoStoreHeaders})
    })
  } catch(error){return handleError(error,'redemption-packet.history')}
}
export async function POST(request: Request) {
  const invalid=rejectInvalidRequestOrigin(request)
  if(invalid) return invalid
  try {
    const guard=await packetReadAdmission.run(randomUUID(),()=>requireRequestUser(request))
    if(!guard.user) return guard.response
    const userId=guard.user.id
    const confirmRate=async()=>{
      const limited=await enforceApiRateLimit(request,userId,{endpoint:'/api/redemption-codes/packets',ip:{limit:40,windowSeconds:60},user:{limit:15,windowSeconds:60}},busyMessage)
      if(limited)throw limited
    }
    const body=await request.json().catch(()=>null)
    if(typeof body?.password!=='string'||!['LOOKUP','CLAIM','DETAILS'].includes(body?.action)||(body.action==='CLAIM'&&typeof body.requestKey!=='string')){
      return NextResponse.json({message:'请求内容不正确'},{status:400,headers:redemptionNoStoreHeaders})
    }
    if(body.action==='DETAILS'&&body.order==='PERSONAL'&&body.cursor!=null&&(typeof body.cursor!=='string'||body.cursor.length>128)){
      return NextResponse.json({message:'领取详情参数无效'},{status:400,headers:redemptionNoStoreHeaders})
    }
    if (body.packetId !== undefined && (typeof body.packetId !== 'string' || !/^[a-z0-9-]{10,64}$/i.test(body.packetId))) {
      return NextResponse.json({message:'红包编号无效'},{status:400,headers:redemptionNoStoreHeaders})
    }
    const pilot = body.receiptProtocol === 1
    if (pilot && (!packetReceiptPilotEnabled(userId) || body.viewerScope !== packetViewerScope(userId))) return pilotDisabled()
    if (pilot && body.action === 'CLAIM' && (!body.packetId || !packetRequestKeyPattern.test(body.requestKey))) {
      return NextResponse.json({state:'UNKNOWN'},{status:400,headers:redemptionNoStoreHeaders})
    }
    const data=body.action==='CLAIM' ? await claimPacket(userId,body.password,body.requestKey,confirmRate,body.packetId)
      : await packetReadAdmission.run(randomUUID(),async()=>{
          await confirmRate()
          if(body.action==='LOOKUP') {
            const found = await lookupPacket(userId,body.password)
            return pilot ? {...found,mine:found.mine.map(({id})=>({id})),recentClaims:[]} : found
          }
          if (pilot && body.action === 'DETAILS') {
            const proof = typeof body.proofId === 'string' && /^[a-z0-9-]{10,64}$/i.test(body.proofId)
              ? await authoritativePacketReceipt(userId,{id:body.proofId}) : null
            if (!proof || proof.state !== 'CONFIRMED' || proof.packetId !== body.packetId) {
              throw NextResponse.json({state:'UNKNOWN',message:'领取结果暂未确认'},{status:409,headers:redemptionNoStoreHeaders})
            }
          }
          return readPacketClaimDetails(userId,body.password,body.before??null,body.order==='PERSONAL'?(body.cursor??null):undefined,body.packetId)
        })
    if (pilot && body.action === 'CLAIM') {
      const proof = await packetReadAdmission.run(randomUUID(),()=>authoritativePacketReceipt(userId,{packetId:body.packetId,requestKey:body.requestKey}))
      return NextResponse.json(proof.state === 'CONFIRMED' ? {...data,...proof} : proof,{headers:redemptionNoStoreHeaders})
    }
    return NextResponse.json(data,{headers:redemptionNoStoreHeaders})
  } catch(error) {return handleError(error,'redemption-packet.request')}
}
