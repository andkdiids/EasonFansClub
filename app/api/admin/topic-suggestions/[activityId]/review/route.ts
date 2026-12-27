import { rejectInvalidRequestOrigin,requireAdmin } from '@/lib/security'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { reviewSuggestion,suggestionIdPattern } from '@/lib/topic-suggestion'
import { suggestionJson,suggestionDark,invalidSuggestionId,suggestionError,suggestionBody } from '@/lib/topic-suggestion-http'
export const dynamic='force-dynamic'
type C={params:Promise<{activityId:string}>}
export async function POST(request:Request,{params}:C){
  const dark=suggestionDark();if(dark)return dark
  const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
  const guard=await requireAdmin('activity_manage',request);if(!guard.user)return guard.response
  if(!await hasAdminPermission(guard.user,'user_reward_manage'))return suggestionJson({code:'FORBIDDEN'},403)
  const {activityId}=await params;const invalid=invalidSuggestionId(activityId);if(invalid)return invalid
  const b=await suggestionBody(request)
  if(!b||Object.keys(b).some(k=>!['submissionId','decision','reason'].includes(k))||typeof b.submissionId!=='string'||!suggestionIdPattern.test(b.submissionId)||
    (b.decision!=='APPROVE'&&b.decision!=='REJECT')||(b.reason!==undefined&&typeof b.reason!=='string'))return suggestionJson({code:'INVALID_REVIEW'},400)
  try{return suggestionJson(await reviewSuggestion(guard.user.id,activityId,b.submissionId,b.decision,typeof b.reason==='string'?b.reason:''))}catch(error){return suggestionError(error)}
}
