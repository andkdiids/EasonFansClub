import { runWithRedemptionPacketDatabase } from '@/lib/redemption-packet-db-context'
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { redemptionErrorResponse, redemptionNoStoreHeaders } from '@/lib/redemption-api'
import { RedemptionPacketAdmission, RedemptionPacketAdmissionBusyError } from '@/lib/redemption-packet-admission'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { claimPacket, lookupPacket, packetHistory, readOwnedPacketClaimDetails, readPacketClaimDetails } from '@/lib/redemption-packets'

export const dynamic = 'force-dynamic'
const packetReadAdmission = new RedemptionPacketAdmission({maxConcurrent:6,maxQueued:192,maxQueuedPerPacket:1,waitMs:4_000})
const busyMessage='活动火爆，请稍后再试'
function busy() {
  return NextResponse.json({ok:false,code:'PACKET_BUSY',message:busyMessage},{status:503,headers:{...redemptionNoStoreHeaders,'Retry-After':'3'}})
}
function handleError(error:unknown,scope:string) {
  if (error instanceof Response) return error
  if (error instanceof RedemptionPacketAdmissionBusyError ||
      (error && typeof error==='object' && 'code' in error && ['P2024','P2028','P2034'].includes(String(error.code)))) return busy()
  const response=redemptionErrorResponse(error,scope)
  return response.status>=500 ? busy() : response
}
async function readPacketRequest(request: Request) {
  try {
    return await packetReadAdmission.run(randomUUID(),async()=>{
      const guard=await requireRequestUser(request)
      if(!guard.user) return guard.response
      const params = new URL(request.url).searchParams
      const receiptId = params.get('receiptId')
      if (receiptId !== null) {
        const cursor = params.get('cursor')
        if (!/^[a-z0-9-]{10,64}$/i.test(receiptId) || (cursor !== null && cursor.length > 128)) {
          return NextResponse.json({ message:'领取详情参数无效' },{status:400,headers:redemptionNoStoreHeaders})
        }
        const limited = await enforceApiRateLimit(request,guard.user.id,{endpoint:'redemption-packet-history-details',ip:{limit:90,windowSeconds:60},user:{limit:30,windowSeconds:60}},busyMessage)
        if (limited) return limited
        return NextResponse.json(await readOwnedPacketClaimDetails(guard.user.id,receiptId,cursor),{headers:redemptionNoStoreHeaders})
      }
      return NextResponse.json({records:await packetHistory(guard.user.id)},{headers:redemptionNoStoreHeaders})
    })
  } catch(error){return handleError(error,'redemption-packet.history')}
}
async function writePacketRequest(request: Request) {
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
    const data=body.action==='CLAIM' ? await claimPacket(userId,body.password,body.requestKey,confirmRate,body.packetId)
      : await packetReadAdmission.run(randomUUID(),async()=>{
          await confirmRate()
          if(body.action==='LOOKUP')return lookupPacket(userId,body.password)
          return readPacketClaimDetails(userId,body.password,body.before??null,body.order==='PERSONAL'?(body.cursor??null):undefined,body.packetId)
        })
    return NextResponse.json(data,{headers:redemptionNoStoreHeaders})
  } catch(error) {return handleError(error,'redemption-packet.request')}
}

export async function GET(request: Request) {
  try { return await runWithRedemptionPacketDatabase(() => readPacketRequest(request)) }
  catch (error) { return handleError(error, 'redemption-packet.database') }
}

export async function POST(request: Request) {
  try { return await runWithRedemptionPacketDatabase(() => writePacketRequest(request)) }
  catch (error) { return handleError(error, 'redemption-packet.database') }
}
