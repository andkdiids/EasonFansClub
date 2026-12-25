import { uploadResumableGifParts } from './badge-gif-parts-client'
const activityEndpoint='/api/uploads/activity-image/chunks'
const frameEndpoint='/api/admin/avatar-frames/upload/chunks'
export async function activityGifAsyncCapability(endpoint=activityEndpoint){
  if(!globalThis.crypto?.subtle||typeof globalThis.crypto?.randomUUID!=='function')return null
  try{
    const response=await fetch(endpoint,{cache:'no-store',credentials:'same-origin'})
    if(!response.ok)return null
    const data=await response.json()
    return data?.enabled===true&&Number.isSafeInteger(data.maxBytes)?data.maxBytes as number:null
  }catch{return null}
}
async function delay(signal:AbortSignal){
  await new Promise<void>((resolve,reject)=>{
    if(signal.aborted){reject(signal.reason);return}
    const abort=()=>{clearTimeout(timer);reject(signal.reason)}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},2000)
    signal.addEventListener('abort',abort,{once:true})
  })
}
export async function uploadLargeActivityGif(file:File,progress:((sent:number)=>void)=()=>{}){
  return uploadLargeAdminGif(file,activityEndpoint,progress,status=>status.url!)
}
export async function uploadLargeAvatarFrameGif(file:File){
  return uploadLargeAdminGif(file,frameEndpoint,()=>{},status=>{if(!status.storageKey||!status.motionReceipt)throw new Error('DYNAMIC_RECEIPT_UNAVAILABLE');return {imageUrl:status.url!,storageKey:status.storageKey,motionReceipt:status.motionReceipt}})
}
export async function uploadLargeAdminVisualGif(file:File,endpoint:'/api/uploads/site-image/chunks'|'/api/uploads/hero-media/chunks'|'/api/admin/angel-gift/visual-image/chunks',legacyLargeAllowed=false){
  if(file.size<=10*1024*1024)return null
  const head=String.fromCharCode(...new Uint8Array(await file.slice(0,6).arrayBuffer()))
  if(head!=='GIF87a'&&head!=='GIF89a')return null
  const cap=await activityGifAsyncCapability(endpoint)
  if(!cap||file.size>cap){if(legacyLargeAllowed)return null;throw new Error('GIF 超出当前原图上传安全预算')}
  return uploadLargeAdminGif(file,endpoint,()=>{},status=>status.url!)
}
const profileEndpoint=(kind:'avatar'|'background')=>'/api/uploads/profile-image/'+kind+'/chunks'
export async function profileLargeGifEligible(file:File,kind:'avatar'|'background'){
  const head=String.fromCharCode(...new Uint8Array(await file.slice(0,6).arrayBuffer()))
  if(head!=='GIF87a'&&head!=='GIF89a')return false
  const cap=await activityGifAsyncCapability(profileEndpoint(kind))
  return Boolean(cap&&file.size<=cap)
}
export async function uploadLargeProfileGif(file:File,kind:'avatar'|'background'){
  if(!await profileLargeGifEligible(file,kind))return null
  const endpoint=profileEndpoint(kind)
  return uploadResumableGifParts({endpoint,context:{},resumeNamespace:'profile-original-gif-v1:'+kind,file,signal:AbortSignal.timeout(10*60*1000),progress:()=>{},finish:async(status,send,forget)=>{
    const signal=AbortSignal.timeout(10*60*1000)
    if(status.state==='FAILED')status=await send('retry','POST')
    while(status.state==='QUEUED'||status.state==='PROCESSING'){await delay(signal);status=await send('status','GET')}
    if(status.state==='READY'){const committed=await send('commit','POST');if(!committed.url)throw Error('PROFILE_GIF_COMMIT_UNCONFIRMED');forget();return committed.url}
    if(status.state==='REJECTED'||status.state==='CANCELLED')forget()
    throw Error(status.failureCode||'PROFILE_GIF_NOT_READY')
  }})
}
export type ScopedLargeGifEndpoint='/api/uploads/post-gif/chunks'|'/api/uploads/feedback-image/chunks'|'/api/uploads/today-image/chunks'|'/api/uploads/today-image/admin/chunks'
export async function canUploadScopedLargeGif(file:File,endpoint:ScopedLargeGifEndpoint){
  try{const head=String.fromCharCode(...new Uint8Array(await file.slice(0,6).arrayBuffer()))
  if(head!=='GIF87a'&&head!=='GIF89a')return false
  const cap=await activityGifAsyncCapability(endpoint)
  return Boolean(cap&&file.size<=cap)}catch{return false}
}
export async function uploadScopedLargeGif(file:File,endpoint:ScopedLargeGifEndpoint,signal?:AbortSignal,progress:(sent:number)=>void=()=>{}){
  if(!await canUploadScopedLargeGif(file,endpoint))return null
  return uploadLargeAdminGif(file,endpoint,progress,status=>status.url!,signal)
}
async function uploadLargeAdminGif<T>(file:File,endpoint:string,progress:(sent:number)=>void,result:(status:{url?:string|null;storageKey?:string;motionReceipt?:string})=>T,cancel?:AbortSignal){
  const signal=cancel?AbortSignal.any([cancel,AbortSignal.timeout(10*60*1000)]):AbortSignal.timeout(10*60*1000)
  return uploadResumableGifParts({endpoint,context:{},resumeNamespace:endpoint===activityEndpoint?'activity-gif-upload-v1':endpoint===frameEndpoint?'avatar-frame-gif-upload-v1':'admin-visual-gif-upload-v1:'+endpoint,file,signal,progress,
    finish:async(status,send,forget)=>{
      if(status.state==='FAILED'){
        try{status=await send('retry','POST')}catch{forget();throw new Error('原文件验证或存储失败，请重新选择')}
      }
      while(status.state==='QUEUED'||status.state==='PROCESSING'){
        await delay(signal)
        status=await send('status','GET')
      }
      if(status.state==='READY'&&status.url){const value=result(status);forget();return value}
      if(status.state==='REJECTED'||status.state==='CANCELLED')forget()
      throw new Error(status.failureCode||'活动GIF暂时无法处理，重新选择同文件可继续')
    }})
}
