import { FrameMarketError } from '@/lib/avatar-frame-market'
/** Bounded streaming read: Content-Length is neither trusted nor required. */
export async function readBoundedFrameBody(request:Request,maxBytes:number){
 const reader=request.body?.getReader();if(!reader)throw new FrameMarketError('BODY_REQUIRED',400)
 const chunks:Uint8Array[]=[];let size=0
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw new FrameMarketError('BODY_TOO_LARGE',413)}chunks.push(value)}}finally{reader.releaseLock()}
 return Buffer.concat(chunks.map(chunk=>Buffer.from(chunk)),size)
}
export async function readFrameJson(request:Request,maxBytes=8192){const body=await readBoundedFrameBody(request,maxBytes);try{return JSON.parse(body.toString('utf8'))}catch{throw new FrameMarketError('INVALID_JSON',400)}}
