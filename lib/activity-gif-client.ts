import { uploadResumableGifParts } from './badge-gif-parts-client'
const endpoint='/api/uploads/activity-image/chunks'
export async function activityGifAsyncCapability(){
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
  const signal=AbortSignal.timeout(10*60*1000)
  return uploadResumableGifParts({endpoint,context:{},resumeNamespace:'activity-gif-upload-v1',file,signal,progress,
    finish:async(status,send,forget)=>{
      if(status.state==='FAILED'){
        try{status=await send('retry','POST')}catch{forget();throw new Error('原文件验证或存储失败，请重新选择')}
      }
      while(status.state==='QUEUED'||status.state==='PROCESSING'){
        await delay(signal)
        status=await send('status','GET')
      }
      if(status.state==='READY'&&status.url){forget();return status.url}
      if(status.state==='REJECTED'||status.state==='CANCELLED')forget()
      throw new Error(status.failureCode||'活动GIF暂时无法处理，重新选择同文件可继续')
    }})
}
