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
async function uploadLargeAdminGif<T>(file:File,endpoint:string,progress:(sent:number)=>void,result:(status:{url?:string|null;storageKey?:string;motionReceipt?:string})=>T){
  const signal=AbortSignal.timeout(10*60*1000)
  return uploadResumableGifParts({endpoint,context:{},resumeNamespace:endpoint===activityEndpoint?'activity-gif-upload-v1':'avatar-frame-gif-upload-v1',file,signal,progress,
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
