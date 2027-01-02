import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { emitRealtime } from '@/lib/realtime'
import { enforceApiRateLimit, requireRequestUser } from '@/lib/security'

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' }

export async function POST(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const userId = guard.user.id
  const limited = await enforceApiRateLimit(request,userId,{endpoint:'/api/direct-conversations/mute',user:{limit:60,windowSeconds:60}})
  if(limited) return limited
  const {conversationId}=await params
  const body=await request.json().catch(()=>null)
  if(!conversationId || conversationId.length>191 || typeof body?.muted!=='boolean') return NextResponse.json({message:'免打扰状态无效'},{status:400,headers:privateHeaders})
  const result=await prisma.$transaction(async tx=>{
    const conversation=await tx.conversation.findFirst({where:{id:conversationId,ConversationParticipant:{some:{userId,isDeleted:false}}},select:{ConversationParticipant:{select:{userId:true,isDeleted:true}}}})
    if(!conversation || conversation.ConversationParticipant.length!==2 || conversation.ConversationParticipant.some(row=>row.isDeleted))return null
    const changed=await tx.conversationParticipant.updateMany({where:{conversationId,userId,isDeleted:false},data:{isMuted:body.muted}})
    return changed.count===1?{muted:body.muted}:null
  })
  if(!result)return NextResponse.json({message:'会话不存在或无权操作'},{status:404,headers:privateHeaders})
  // Private preference: never broadcast this to the other participant.
  emitRealtime(userId,'message',{conversationId})
  return NextResponse.json(result,{headers:privateHeaders})
}
