import type COS from 'cos-nodejs-sdk-v5'
import { lstat,open } from 'node:fs/promises'
import { isCosAclPermissionError } from './tencent-cos'
import { BADGE_GIF_MAX_SOURCE_BYTES } from './badge-gif-source-disk'

export type VerifiedCosFile={key:string;path:string;bytes:number;contentType:'image/gif';signal:AbortSignal}
type ObjectAddress=Omit<Parameters<COS['putObject']>[0],'Body'|'ContentLength'|'onTaskReady'>
type Transport=Pick<COS,'putObject'|'cancelTask'>

/** Existing pinned SDK 3.0.0 explicitly excludes streamed bodies from its
 * internal retry logic. The caller owns bounded retries; every ACL fallback
 * opens a distinct read stream. Only the private, previously SHA-verified
 * spool file is eligible; do not use this for a client-provided path. */
export async function putVerifiedCosFile(cos:Transport,address:ObjectAddress,file:Pick<VerifiedCosFile,'path'|'bytes'|'signal'>,timeoutMs=120_000){
  if(!Number.isSafeInteger(file.bytes)||file.bytes<1||file.bytes>BADGE_GIF_MAX_SOURCE_BYTES)throw Error('VERIFIED_FILE_SIZE_INVALID')
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>120_000)throw Error('UPLOAD_TIMEOUT_INVALID')
  const signal=AbortSignal.any([file.signal,AbortSignal.timeout(timeoutMs)])
  signal.throwIfAborted()
  const expected=await lstat(file.path)
  if(!expected.isFile()||expected.isSymbolicLink()||expected.size!==file.bytes)throw Error('VERIFIED_FILE_SIZE_INVALID')
  async function attempt(params:ObjectAddress){
    signal.throwIfAborted()
    const handle=await open(file.path,'r')
    try{
      const actual=await handle.stat()
      if(!actual.isFile()||actual.size!==expected.size||actual.dev!==expected.dev||actual.ino!==expected.ino||actual.mtimeMs!==expected.mtimeMs)throw Error('VERIFIED_FILE_CHANGED')
      signal.throwIfAborted()
      const stream=handle.createReadStream({start:0,end:file.bytes-1,highWaterMark:256*1024,autoClose:true})
      try{
        await new Promise<void>((resolve,reject)=>{
          let taskId:string|undefined,settled=false
          const finish=(error?:unknown)=>{
            if(settled)return
            settled=true
            signal.removeEventListener('abort',abort)
            if(error!==undefined)reject(error)
            else resolve()
          }
          const abort=()=>{
            if(taskId){try{cos.cancelTask(taskId)}catch{/* fd still destroyed below */}}
            stream.destroy()
            finish(signal.reason??Error('COS_UPLOAD_ABORTED'))
          }
          signal.addEventListener('abort',abort,{once:true})
          stream.once('error',error=>{if(taskId){try{cos.cancelTask(taskId)}catch{/* stream failed */}}finish(error)})
          if(signal.aborted){abort();return}
          try{
            cos.putObject({...params,Body:stream,ContentLength:file.bytes,onTaskReady:id=>{taskId=id;if(signal.aborted)queueMicrotask(abort)}},(error)=>{
              if(error)finish(error)
              else if(signal.aborted)abort()
              else if(stream.bytesRead!==file.bytes||!stream.readableEnded)finish(Error('COS_INCOMPLETE_STREAM'))
              else finish()
            })
          }catch(error){finish(error)}
        })
      }finally{stream.destroy()}
    }finally{await handle.close().catch(()=>{})}
  }
  try{await attempt(address)}
  catch(error){
    if(signal.aborted||address.ACL!=='public-read'||!isCosAclPermissionError(error))throw error
    const fallback={...address};delete fallback.ACL
    await attempt(fallback)
  }
}
