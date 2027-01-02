import {musicRevisionKey,signMusicLease} from './music-native-stream-lease'
const ID=/^[A-Za-z0-9_-]{1,80}$/
export const NATIVE_QUEUE_MAX=100
export type QueueRequestItem={id:string;requiresFull:boolean}
export type CatalogQueueSong={id:string;previewUrl:string|null;previewDuration:number;sourceAudioPath:string|null;sourceAudioRevision:string|null}
export type NativeQueueItem = {id:string;mode:'FULL';url:string;lease:string;expiresAt:string}|{id:string;mode:'PREVIEW';url:string;maxDuration:number}|{id:string;mode:'UNAVAILABLE';reason:'NOT_PUBLISHED'|'FULL_VERSION_UNAVAILABLE'|'PREVIEW_NOT_IMMUTABLE'}
export function parseQueueRequest(raw:unknown):QueueRequestItem[]|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null
 const items=(raw as {items?:unknown}).items;if(!Array.isArray(items)||!items.length||items.length>NATIVE_QUEUE_MAX)return null
 const seen=new Set<string>(),parsed:QueueRequestItem[]=[]
 for(const item of items){if(!item||typeof item!=='object'||typeof item.id!=='string'||!ID.test(item.id)||typeof item.requiresFull!=='boolean'||seen.has(item.id))return null;seen.add(item.id);parsed.push({id:item.id,requiresFull:item.requiresFull})}
 return parsed
}
export async function readQueueRequestBody(request:Request):Promise<QueueRequestItem[]|null>{
 const contentLength=request.headers.get('content-length');if(contentLength&&(!/^\d+$/.test(contentLength)||Number(contentLength)>16384))return null
 const reader=request.body?.getReader();if(!reader)return null
 const decoder=new TextDecoder('utf-8',{fatal:true});let value='',bytes=0
 try{for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>16384){await reader.cancel();return null}value+=decoder.decode(part.value,{stream:true})}value+=decoder.decode();return parseQueueRequest(JSON.parse(value))}catch{return null}finally{reader.releaseLock()}
}
export function immutablePublicPreview(songId:string,url:string|null):string|null{
 if(!url)return null
 try{const uri=new URL(url);const match=/^\/media\/music-preview\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_-]{1,80})\.mp3$/.exec(uri.pathname);return uri.protocol==='https:'&&uri.host==='media.ecfc.fans'&&!uri.username&&!uri.password&&!uri.search&&!uri.hash&&match?.[2]===songId?uri.href:null}catch{return null}
}
export async function planNativeQueue(input:{items:QueueRequestItem[];rows:CatalogQueueSong[];canPlayFull:boolean;userId:string;sessionId:string;installationHash:string;sessionExpiresAt:Date;secret:string;now:Date;publicUrl:(value:string|null)=>string|null}):Promise<NativeQueueItem[]>{
 const byId=new Map(input.rows.map(row=>[row.id,row]));return Promise.all(input.items.map(async (selected):Promise<NativeQueueItem>=>{
  const song=byId.get(selected.id);if(!song)return {id:selected.id,mode:'UNAVAILABLE',reason:'NOT_PUBLISHED'}
  const full=input.canPlayFull&&Boolean(song.sourceAudioPath)
  if(full){const revisionKey=musicRevisionKey(song.sourceAudioPath,song.sourceAudioRevision);if(!revisionKey)return {id:song.id,mode:'UNAVAILABLE',reason:'FULL_VERSION_UNAVAILABLE'}
   const lease=await signMusicLease(input.secret,{userId:input.userId,sessionId:input.sessionId,songId:song.id,revisionKey,installationHash:input.installationHash},input.sessionExpiresAt,input.now)
   return {id:song.id,mode:'FULL',url:`/api/music/songs/${encodeURIComponent(song.id)}/playback/audio`,lease:lease.token,expiresAt:lease.expiresAt}
  }
  if(selected.requiresFull)return {id:song.id,mode:'UNAVAILABLE',reason:'FULL_VERSION_UNAVAILABLE'}
  const url=immutablePublicPreview(song.id,input.publicUrl(song.previewUrl));if(!url)return {id:song.id,mode:'UNAVAILABLE',reason:'PREVIEW_NOT_IMMUTABLE'}
  return {id:song.id,mode:'PREVIEW',url,maxDuration:Math.max(1,Math.min(60,song.previewDuration||60))}
 }))
}
