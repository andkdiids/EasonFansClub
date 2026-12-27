import { rejectInvalidRequestOrigin,requireAdmin } from '@/lib/security'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { prisma } from '@/lib/prisma'
import { createSuggestionProgram } from '@/lib/topic-suggestion'
import { suggestionJson,suggestionDark,suggestionError,suggestionBody } from '@/lib/topic-suggestion-http'
export const dynamic='force-dynamic'
export async function GET(request:Request){
  const dark=suggestionDark();if(dark)return dark
  const guard=await requireAdmin('activity_manage',request);if(!guard.user)return guard.response
  return suggestionJson({programs:await prisma.topicSuggestionProgram.findMany({select:{activityId:true,enabled:true,Activity:{select:{title:true,description:true}}},orderBy:{createdAt:'desc'},take:100})})
}
export async function POST(request:Request){
  const dark=suggestionDark();if(dark)return dark
  const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
  const guard=await requireAdmin('activity_manage',request);if(!guard.user)return guard.response
  if(!await hasAdminPermission(guard.user,'user_reward_manage'))return suggestionJson({code:'FORBIDDEN'},403)
  const b=await suggestionBody(request)
  if(!b||Object.keys(b).some(k=>!['title','description'].includes(k))||typeof b.title!=='string'||typeof b.description!=='string')return suggestionJson({code:'INVALID_PROGRAM'},400)
  try{return suggestionJson(await createSuggestionProgram(guard.user.id,{title:b.title,description:b.description}),201)}catch(error){return suggestionError(error)}
}
