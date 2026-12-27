import { rejectInvalidRequestOrigin,requireAdmin } from '@/lib/security'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { readSuggestionAdmin,saveSuggestionSection,setSuggestionProgramEnabled,suggestionIdPattern } from '@/lib/topic-suggestion'
import { suggestionJson,suggestionDark,invalidSuggestionId,suggestionError,suggestionBody } from '@/lib/topic-suggestion-http'
export const dynamic='force-dynamic'
type C={params:Promise<{activityId:string}>}
export async function GET(request:Request,{params}:C){
  const dark=suggestionDark();if(dark)return dark
  const guard=await requireAdmin('activity_manage',request);if(!guard.user)return guard.response
  const {activityId}=await params;const invalid=invalidSuggestionId(activityId);if(invalid)return invalid
  try{return suggestionJson(await readSuggestionAdmin(activityId,guard.user.id,undefined,Number(new URL(request.url).searchParams.get("page")||"1")))}catch(error){return suggestionError(error)}
}
export async function PATCH(request:Request,{params}:C){
  const dark=suggestionDark();if(dark)return dark
  const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
  const guard=await requireAdmin('activity_manage',request);if(!guard.user)return guard.response
  if(!await hasAdminPermission(guard.user,'user_reward_manage'))return suggestionJson({code:'FORBIDDEN'},403)
  const {activityId}=await params;const invalid=invalidSuggestionId(activityId);if(invalid)return invalid
  const b=await suggestionBody(request)
  if(!b)return suggestionJson({code:'INVALID_INPUT'},400)
  try{
    if(b.action==='toggle'&&Object.keys(b).every(k=>['action','enabled'].includes(k))&&typeof b.enabled==='boolean')
      return suggestionJson(await setSuggestionProgramEnabled(guard.user.id,activityId,b.enabled))
    if(b.action==='section'&&Object.keys(b).every(k=>['action','sectionId','version','name','description','enabled','rewardPoints','badgeId','sortOrder'].includes(k))&&
      (b.sectionId===undefined||(typeof b.sectionId==='string'&&suggestionIdPattern.test(b.sectionId)&&typeof b.version==='number'))&&
      typeof b.name==='string'&&typeof b.description==='string'&&typeof b.enabled==='boolean'&&typeof b.rewardPoints==='number'&&typeof b.sortOrder==='number'&&
      (b.badgeId===null||typeof b.badgeId==='string'))
      return suggestionJson(await saveSuggestionSection(guard.user.id,activityId,{sectionId:typeof b.sectionId==='string'?b.sectionId:undefined,version:typeof b.version==='number'?b.version:undefined,name:b.name,description:b.description,enabled:b.enabled,rewardPoints:b.rewardPoints,badgeId:b.badgeId,sortOrder:b.sortOrder}))
    return suggestionJson({code:'INVALID_SECTION'},400)
  }catch(error){return suggestionError(error)}
}
