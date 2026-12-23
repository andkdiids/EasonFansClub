const PART=4*1024*1024
const endpoint='/api/admin/badges/motion/chunks'
type Status={assetId:string;state:string;partBytes:number;parts?:{index:number;sha256:string}[]}
const requestId=()=>crypto.randomUUID()
function resumeKey(badgeId:string,file:File){return 'badge-gif-upload-v1:'+badgeId+':'+JSON.stringify([file.name,file.size,file.lastModified])}
export async function uploadBadgeGifParts(badgeId:string,file:File,signal:AbortSignal,progress:(sent:number)=>void){
  const key=resumeKey(badgeId,file)
  let id=requestId()
  try{id=sessionStorage.getItem(key)||id;sessionStorage.setItem(key,id)}catch{}
  async function send(action:string,method:string,other:Record<string,string>={},body?:Blob){
    const response=await fetch(endpoint+'?'+new URLSearchParams({badgeId,id,action,...other}),{method,signal,cache:'no-store',body,headers:body?{'Content-Type':'application/octet-stream'}:undefined})
    const data=await response.json().catch(()=>null)
    if(!response.ok)throw new Error(data?.code||'UPLOAD')
    return data as Status
  }
  const saved=await send('init','POST',{bytes:String(file.size)})
  if(saved.partBytes!==PART)throw new Error('BADGE_GIF_PART_INVALID')
  if(saved.state!=='UPLOADING'){
    if(!['QUEUED','PROCESSING','READY','REJECTED','CANCELLED','FAILED'].includes(saved.state))throw new Error('UPLOAD')
    if(saved.state==='FAILED'){try{sessionStorage.removeItem(key)}catch{};throw new Error('SOURCE_STORE_UNCONFIRMED')}
    try{sessionStorage.removeItem(key)}catch{}
    return
  }
  const status=await send('status','GET')
  const received=new Map(status.parts?.map(part=>[part.index,part.sha256]))
  for(let offset=0,index=0;offset<file.size;offset+=PART,index++){
    signal.throwIfAborted()
    const part=file.slice(offset,Math.min(file.size,offset+PART))
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await part.arrayBuffer())),value=>value.toString(16).padStart(2,'0')).join('')
    const previous=received.get(index)
    if(previous&&previous!==hash){
      await send('cancel','POST')
      try{sessionStorage.removeItem(key)}catch{}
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
  await send('complete','POST')
  try{sessionStorage.removeItem(key)}catch{}
}
