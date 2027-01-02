import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { enforceApiRateLimit, requireRequestUser } from '@/lib/security'
import { directVisibleAfterClear } from '@/lib/direct-conversation-read'

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' }
const PAGE_SIZE=30
export async function GET(request: Request, {params}: {params: Promise<{conversationId:string}>}) {
  const guard=await requireRequestUser(request)
  if(!guard.user)return guard.response
  const userId=guard.user.id
  const limited=await enforceApiRateLimit(request,userId,{endpoint:'/api/direct-conversations/search',user:{limit:60,windowSeconds:60}})
  if(limited)return limited
  const {conversationId}=await params
  const url=new URL(request.url), q=(url.searchParams.get('q')??'').trim(), raw=url.searchParams.get('page')??'1'
  if(!conversationId||conversationId.length>191||q.length>64||!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>100)return NextResponse.json({message:'搜索条件无效'},{status:400,headers:privateHeaders})
  const page=Number(raw)
  const rows=await prisma.$transaction(async tx=>{
    const conversation=await tx.conversation.findFirst({where:{id:conversationId,ConversationParticipant:{some:{userId,isDeleted:false}}},select:{ConversationParticipant:{select:{userId:true,isDeleted:true,clearedAt:true,clearedSequence:true}}}})
    if(!conversation||conversation.ConversationParticipant.length!==2)return null
    const viewer=conversation.ConversationParticipant.find(row=>row.userId===userId&&!row.isDeleted)
    if(!viewer)return null
    return tx.directMessage.findMany({where:{conversationId,isDeleted:false,type:'TEXT',moderationStatus:'NORMAL',...(q?{content:{contains:q}}:{}),AND:[directVisibleAfterClear(viewer),{Conversation:{ConversationParticipant:{some:{userId,isDeleted:false}}}}]},orderBy:[{createdAt:'desc'},{id:'desc'}],skip:(page-1)*PAGE_SIZE,take:PAGE_SIZE+1,select:{id:true,senderId:true,content:true,createdAt:true}})
  })
  if(!rows)return NextResponse.json({message:'会话不存在或无权查看'},{status:404,headers:privateHeaders})
  return NextResponse.json({messages:rows.slice(0,PAGE_SIZE),page,hasMore:rows.length>PAGE_SIZE&&page<100},{headers:privateHeaders})
}
