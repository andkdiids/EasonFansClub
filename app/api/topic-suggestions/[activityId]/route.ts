import { requireRequestUser,rejectInvalidRequestOrigin,enforceApiRateLimit } from '@/lib/security'
import { readSuggestionProgram,submitSuggestion,suggestionIdPattern } from '@/lib/topic-suggestion'
import { suggestionJson,suggestionDark,invalidSuggestionId,suggestionError,suggestionBody } from '@/lib/topic-suggestion-http'
import { checkBannedWords, BANNED_WORD_MESSAGE } from '@/lib/content-moderation'

export const dynamic='force-dynamic'
type C={params:Promise<{activityId:string}>}
export async function GET(request:Request,{params}:C){
  const dark=suggestionDark();if(dark)return dark
  const guard=await requireRequestUser(request);if(!guard.user)return guard.response
  const {activityId}=await params
  const invalid=invalidSuggestionId(activityId);if(invalid)return invalid
  try{return suggestionJson(await readSuggestionProgram(activityId,guard.user.id,undefined,Number(new URL(request.url).searchParams.get("page")||"1")))}catch(error){return suggestionError(error)}
}
export async function POST(request:Request,{params}:C){
  const dark=suggestionDark();if(dark)return dark
  const invalidOrigin=rejectInvalidRequestOrigin(request);if(invalidOrigin)return invalidOrigin
  const guard=await requireRequestUser(request);if(!guard.user)return guard.response
  const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/topic-suggestions',ip:{limit:90,windowSeconds:3600},user:{limit:30,windowSeconds:3600}});if(limited)return limited
  const {activityId}=await params
  const invalid=invalidSuggestionId(activityId);if(invalid)return invalid
  const b=await suggestionBody(request)
  if(!b||Object.keys(b).some(k=>!['sectionId','version','requestKey','body','assetIds','confirmed'].includes(k))||
    typeof b.sectionId!=='string'||!suggestionIdPattern.test(b.sectionId)||typeof b.version!=='number'||typeof b.requestKey!=='string'||typeof b.body!=='string'||
    b.body.length>20000||b.confirmed!==true||!Array.isArray(b.assetIds)||b.assetIds.some(x=>typeof x!=='string'))
    return suggestionJson({code:'INVALID_SUBMISSION'},400)
  if((await checkBannedWords(b.body)).blocked)return suggestionJson({code:'CONTENT_CONTAINS_BANNED_WORD',message:BANNED_WORD_MESSAGE},400)
  try{const result=await submitSuggestion({activityId,userId:guard.user.id,sectionId:b.sectionId,version:b.version,requestKey:b.requestKey,body:b.body,assetIds:b.assetIds,confirmed:true});return suggestionJson(result,result.duplicate?200:201)}catch(error){return suggestionError(error)}
}
