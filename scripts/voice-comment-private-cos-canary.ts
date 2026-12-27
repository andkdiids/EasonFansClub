import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {normalizeVoiceCommentAudio} from '../lib/voice-comment-audio'
import {uploadPrivateSiteImage} from '../lib/site-media-storage'
import {deleteFromCos,getCosObject,getCosUrl,headCosObject} from '../lib/tencent-cos'
import {buildPublicMediaUrl} from '../lib/media-url'

// One procedural neutral audio-test signal, never user voice or music.
function signal(){
 const rate=16000,n=20000,header=Buffer.alloc(44),samples=Buffer.alloc(n*2)
 for(let i=0;i<n;i++)samples.writeInt16LE(Math.round(6000*Math.sin(i*2*Math.PI*440/rate)),i*2)
 header.write('RIFF');header.writeUInt32LE(36+samples.length,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(samples.length,40)
 return Buffer.concat([header,samples])
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
async function denied(url:string){
 const response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(10000),cache:'no-store'})
 await response.body?.cancel()
 return response.status
}
async function main(){
 const id=process.env.VOICE_COS_CANARY_ID||''
 if(process.env.VOICE_COS_CANARY_APPROVED!=='1'||!uuid.test(id)||['VOICE_COMMENT_RUNTIME_ENABLED','VOICE_COMMENT_WORKER_ENABLED','VOICE_COMMENT_RELEASE_READY','VOICE_COMMENT_TRANSCRIPTION_READY'].some(key=>process.env[key]!=='0'))throw Error('VOICE_CANARY_NOT_APPROVED_OR_DARK')
 const key='voice-comment/v1/qa-'+id+'/'+id+'.m4a'
 // Never accept a URL or path from the caller. Use only the existing official
 // bucket and gateway and this exact new non-business, non-resource key.
 const raw=getCosUrl(key),publicMedia=buildPublicMediaUrl(key)
 assert.equal(new URL(raw).origin,'https://ecfc-1306412725.cos.ap-guangzhou.myqcloud.com')
 assert.equal(new URL(publicMedia).origin,'https://media.ecfc.fans')
 assert.equal(await headCosObject(key),false,'VOICE_CANARY_KEY_ALREADY_EXISTS')
 const audio=await normalizeVoiceCommentAudio({bytes:signal(),declaredMime:'audio/wav',maxSeconds:15,maxBytes:2*1024*1024})
 assert.ok(audio.hasAudibleSignal&&audio.durationMs>=1200&&audio.durationMs<=1300)
 let uploadStarted=false,acknowledged=false
 try{
  uploadStarted=true
  await uploadPrivateSiteImage({key,body:audio.bytes,contentType:audio.contentType,timeoutMs:12000,hardTimeout:true})
  acknowledged=true
  assert.equal(await headCosObject(key),true)
  const actual=await getCosObject(key,12000)
  assert.ok(actual.equals(audio.bytes)&&createHash('sha256').update(actual).digest('hex')===audio.sha256,'VOICE_CANARY_BYTES_MISMATCH')
  const statuses={raw:await denied(raw),gateway:await denied(publicMedia)}
  assert.ok([401,403,404].includes(statuses.raw)&&[401,403,404].includes(statuses.gateway),'VOICE_CANARY_PUBLIC_ACCESS_NOT_DENIED')
  console.info(JSON.stringify({verified:true,format:audio.contentType,durationMs:audio.durationMs,bytes:actual.length,sha256:audio.sha256,...statuses}))
 }finally{
  if(uploadStarted){
   // For an ambiguous SDK timeout, allow the hard transport deadline to
   // settle before touching this exact, previously absent synthetic object.
   if(!acknowledged)await wait(25000)
   if(await headCosObject(key))await deleteFromCos(key)
   assert.equal(await headCosObject(key),false,'VOICE_CANARY_CLEANUP_FAILED')
   console.info(JSON.stringify({exactCanaryCleanup:true}))
  }
 }
}
main().catch((error:unknown)=>{
 // Do not emit object URLs, signatures or raw SDK exceptions.
 console.error('[voice-cos-canary.failed]',{name:error instanceof Error?error.name:'UNKNOWN'})
 process.exitCode=1
})
