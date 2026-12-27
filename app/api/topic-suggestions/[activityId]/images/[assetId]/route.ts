import { requireRequestUser } from '@/lib/security'
import { getCosObject } from '@/lib/tencent-cos'
import { readSuggestionImage } from '@/lib/topic-suggestion'
import { suggestionJson,suggestionDark,invalidSuggestionId,suggestionError,suggestionHeaders } from '@/lib/topic-suggestion-http'
export const runtime='nodejs'
export const dynamic='force-dynamic'
type C={params:Promise<{activityId:string;assetId:string}>}
export async function GET(request:Request,{params}:C){
  const dark=suggestionDark();if(dark)return dark
  const guard=await requireRequestUser(request);if(!guard.user)return guard.response
  const {activityId,assetId}=await params
  const invalid=invalidSuggestionId(activityId)||invalidSuggestionId(assetId);if(invalid)return invalid
  try{
    const asset=await readSuggestionImage(activityId,assetId,guard.user.id,new URL(request.url).searchParams.get('admin')==='1')
    const bytes=await getCosObject(asset.storageKey)
    if(bytes.byteLength!==asset.size||bytes.byteLength>10*1024*1024)return suggestionJson({code:'IMAGE_UNAVAILABLE'},503)
    return new Response(new Uint8Array(bytes),{headers:{...suggestionHeaders,'Content-Type':asset.mimeType,'X-Content-Type-Options':'nosniff','Content-Length':String(bytes.byteLength)}})
  }catch(error){return suggestionError(error)}
}
