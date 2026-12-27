import { test } from 'node:test'
import assert from 'node:assert/strict'
import { acquireVoiceUploadSlot,readVoiceBody,voiceAttachmentHash,voiceByteRange,VoiceResourceError } from '../lib/voice-comment-resource'
test('byte ranges are single, bounded and validated before returning audio',()=>{
 assert.equal(voiceByteRange(null,100),null)
 assert.deepEqual(voiceByteRange('bytes=10-19',100),{start:10,end:19})
 assert.deepEqual(voiceByteRange('bytes=98-',100),{start:98,end:99})
 assert.deepEqual(voiceByteRange('bytes=-5',100),{start:95,end:99})
 assert.deepEqual(voiceByteRange('bytes=90-900',100),{start:90,end:99})
 for(const range of ['bytes=100-','bytes=1-0','bytes=-0','bytes=1-2,5-6','bytes=','items=1-2','bytes=9007199254740993-'])assert.throws(()=>voiceByteRange(range,100),(e:unknown)=>e instanceof VoiceResourceError&&e.status===416)
})
test('voice attachment idempotency binds immutable account, resource, post, parent, text and mentions',()=>{
 const original={ownerId:'a',postId:'post',resourceId:'voice',parentId:null,text:'hello',mentions:[{userId:'friend2',startIndex:0,endIndex:1,displayText:'2'},{userId:'friend1',startIndex:1,endIndex:2,displayText:'1'}]}
 const h=voiceAttachmentHash(original)
 assert.equal(h,voiceAttachmentHash({...original,mentions:original.mentions.toReversed()}))
 for(const changed of [{ownerId:'b'},{postId:'other'},{resourceId:'other'},{parentId:'parent'},{text:'different'},{mentions:[]}])assert.notEqual(h,voiceAttachmentHash({...original,...changed}))
})
test('bounded streaming body rejects actual oversized input even without content length',async()=>{
 const chunk=new Uint8Array(16)
 const request=new Request('http://localhost/upload',{method:'POST',body:chunk})
 assert.equal((await readVoiceBody(request,16)).length,16)
 await assert.rejects(readVoiceBody(new Request('http://localhost/upload',{method:'POST',body:chunk}),15),(e:unknown)=>e instanceof VoiceResourceError&&e.status===413)
 await assert.rejects(readVoiceBody(new Request('http://localhost/upload',{method:'POST',body:chunk,headers:{'content-length':'17'}}),16),(e:unknown)=>e instanceof VoiceResourceError&&e.status===413)
})
test('per-process upload admission rejects duplicate account and caps parallel decoding',()=>{
 const a=acquireVoiceUploadSlot('a')
 try{assert.throws(()=>acquireVoiceUploadSlot('a'),VoiceResourceError);const b=acquireVoiceUploadSlot('b');try{assert.throws(()=>acquireVoiceUploadSlot('c'),VoiceResourceError)}finally{b()};const c=acquireVoiceUploadSlot('c');c()}finally{a()}
})
