import { randomUUID } from 'node:crypto'
import { requireRequestUser,rejectInvalidRequestOrigin,enforceApiRateLimit } from '@/lib/security'
import { prisma } from '@/lib/prisma'
import { uploadPrivateSiteImage } from '@/lib/site-media-storage'
import { deleteFromCos } from '@/lib/tencent-cos'
import { createTopicActivityImageDerivative } from '@/lib/topic-activity-image-original'
import { registerSuggestionImage } from '@/lib/topic-suggestion'
import { suggestionJson,suggestionDark,invalidSuggestionId,suggestionError } from '@/lib/topic-suggestion-http'
export const runtime='nodejs'
export const dynamic='force-dynamic'
type C={params:Promise<{activityId:string}>}
const maxSize=10*1024*1024
export async function POST(request:Request,{params}:C){
  const dark=suggestionDark();if(dark)return dark
  const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
  const guard=await requireRequestUser(request);if(!guard.user)return guard.response
  const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/topic-suggestion-images',ip:{limit:60,windowSeconds:3600},user:{limit:30,windowSeconds:3600}});if(limited)return limited
  const {activityId}=await params;const invalid=invalidSuggestionId(activityId);if(invalid)return invalid
  if(Number(request.headers.get('content-length'))>maxSize+1024*1024||!/^multipart\/form-data\s*(?:;|$)/i.test(request.headers.get('content-type')||''))return suggestionJson({code:'INVALID_IMAGE'},400)
  const program=await prisma.topicSuggestionProgram.findFirst({where:{activityId,enabled:true,Activity:{status:'PUBLISHED',activityPostId:null}},select:{activityId:true}})
  if(!program)return suggestionJson({code:'SUGGESTIONS_CLOSED'},409)
  const form=await request.formData().catch(()=>null)
  const file=form?.get('file')
  if(!file||typeof file==='string'||file.size<1||file.size>maxSize)return suggestionJson({code:'INVALID_IMAGE'},400)
  let body:Buffer,format:Awaited<ReturnType<typeof createTopicActivityImageDerivative>>
  try{body=Buffer.from(await file.arrayBuffer());format=await createTopicActivityImageDerivative(body,file.name,file.type)}catch{return suggestionJson({code:'INVALID_IMAGE'},400)}
  const ext=({ 'image/jpeg':'jpeg','image/png':'png','image/webp':'webp','image/gif':'gif','image/heic':'heic','image/heif':'heif' } as Record<string,string>)[format.mimeType]
  if(!ext)return suggestionJson({code:'INVALID_IMAGE'},400)
  const storageKey='topic-suggestions/'+activityId+'/'+randomUUID()+'.'+ext
  try{
    await uploadPrivateSiteImage({key:storageKey,body,contentType:format.mimeType})
    const image=await registerSuggestionImage({activityId,userId:guard.user.id,storageKey,mimeType:format.mimeType,size:body.byteLength})
    return suggestionJson({image},201)
  }catch(error){await deleteFromCos(storageKey).catch(()=>null);return suggestionError(error)}
}
