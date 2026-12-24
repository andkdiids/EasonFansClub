const PART=4*1024*1024
type Status={assetId:string;state:string;partBytes:number;url?:string|null;storageKey?:string;motionReceipt?:string;failureCode?:string|null;parts?:{index:number;sha256:string}[]}
type Send=(action:string,method:string,other?:Record<string,string>,body?:Blob)=>Promise<Status>
type Options<T>={endpoint:string;context:Record<string,string>;resumeNamespace:string;file:File;signal:AbortSignal;progress:(sent:number)=>void;finish:(status:Status,send:Send,forget:()=>void)=>Promise<T>}
export async function uploadResumableGifParts<T>({endpoint,context,resumeNamespace,file,signal,progress,finish}:Options<T>):Promise<T>{
  const key=resumeNamespace+':'+JSON.stringify([file.name,file.size,file.lastModified])
  let id=crypto.randomUUID()
  const forget=()=>{try{sessionStorage.removeItem(key)}catch{}}
  try{id=sessionStorage.getItem(key)||id;sessionStorage.setItem(key,id)}catch{}
  const send:Send=async(action,method,other={},body)=>{
    const response=await fetch(endpoint+'?'+new URLSearchParams({...context,id,action,...other}),{method,signal,cache:'no-store',body,headers:body?{'Content-Type':'application/octet-stream'}:undefined})
    const data=await response.json().catch(()=>null)
    if(!response.ok)throw new Error(data?.code||'UPLOAD')
    return data as Status
  }
  const saved=await send('init','POST',{bytes:String(file.size)})
  if(saved.partBytes!==PART)throw new Error('BADGE_GIF_PART_INVALID')
  if(saved.state!=='UPLOADING')return finish(saved,send,forget)
  const status=await send('status','GET')
  const received=new Map(status.parts?.map(part=>[part.index,part.sha256]))
  for(let offset=0,index=0;offset<file.size;offset+=PART,index++){
    signal.throwIfAborted()
    const part=file.slice(offset,Math.min(file.size,offset+PART))
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await part.arrayBuffer())),value=>value.toString(16).padStart(2,'0')).join('')
    const previous=received.get(index)
    if(previous&&previous!==hash){
      await send('cancel','POST');forget()
      throw new Error('BADGE_GIF_PART_CONFLICT')
    }
    if(!previous){
      let remaining=3
      while(true){
        try{await send('part','PUT',{index:String(index),sha256:hash},part);break}
        catch(error){if(signal.aborted||--remaining===0||error instanceof Error&&/PART_INVALID|PART_CONFLICT|ACTION_UNAVAILABLE|NOT_FOUND/.test(error.message))throw error}
      }
    }
    progress(Math.min(file.size,offset+PART))
  }
  return finish(await send('complete','POST'),send,forget)
}
export async function uploadBadgeGifParts(badgeId:string,file:File,signal:AbortSignal,progress:(sent:number)=>void){
  return uploadResumableGifParts({endpoint:'/api/admin/badges/motion/chunks',context:{badgeId},resumeNamespace:'badge-gif-upload-v1:'+badgeId,file,signal,progress,
    finish:async(saved,_send,forget)=>{
      if(!['QUEUED','PROCESSING','READY','REJECTED','CANCELLED','FAILED'].includes(saved.state))throw new Error('UPLOAD')
      forget()
      if(saved.state==='FAILED')throw new Error('SOURCE_STORE_UNCONFIRMED')
    }})
}
