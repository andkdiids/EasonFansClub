import test from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { createHash,randomUUID } from 'node:crypto'
import { mkdtemp,realpath,rm,readFile,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { BADGE_GIF_PART_BYTES,createBadgeGifPartStore } from '../lib/badge-gif-parts'
type Row={key:string;group:string;value:string;updatedAt:Date}
test('actual large activity GIF route resumes and separate normal worker verifies every original frame before COS publication',async()=>{
 const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown},load=loader._load
 const root=await realpath(await mkdtemp(join(tmpdir(),'ecfc-activity-gif-')))
 const rows=new Map<string,Row>(),actor={id:'admin-a',role:'ADMIN'}
 const permitted=new Set(['activity_manage','avatar_frame_manage','site_config_manage','home_manage','angel_gift_manage','user_reward_manage'])
 const table={
   findUnique:async({where}:{where:{key:string}})=>rows.get(where.key)||null,
   findMany:async({where}:{where:{group:string;OR?:{value:{contains:string}}[]}})=>[...rows.values()].filter(row=>row.group===where.group&&(!where.OR||where.OR.some(x=>row.value.includes(x.value.contains)))),
   create:async({data}:{data:Row})=>{const row={...data,updatedAt:new Date()};rows.set(row.key,row);return row},
   updateMany:async({where,data}:{where:{key:string;group:string;updatedAt:Date};data:{value:string;updatedAt:Date}})=>{const row=rows.get(where.key);if(!row||row.updatedAt.getTime()!==where.updatedAt.getTime()||row.group!==where.group)return {count:0};rows.set(row.key,{...row,...data});return {count:1}},
 }
 const self={id:'admin-a',nickname:'Fixture',role:'ADMIN',status:'ACTIVE',isDeleted:false,avatarUrl:null as string|null,backgroundUrl:null as string|null,Profile:{avatarUrl:null as string|null,backgroundUrl:null as string|null}}
 let writes=0
 const user={findUnique:async()=>({...self,Profile:{...self.Profile}}),update:async({data}:{data:Partial<typeof self>})=>{Object.assign(self,data);writes++;return self}}
 const profile={upsert:async({update}:{update:Partial<typeof self.Profile>})=>{Object.assign(self.Profile,update);return self.Profile}}
 const tx={siteSetting:table,user,profile}
 const db={...tx,$transaction:async(fn:(client:typeof tx)=>unknown)=>fn(tx)}
 try{
   process.env.BADGE_GIF_SOURCE_DIR=root
   loader._load=function(req,parent,isMain){
     if(req==='@/lib/prisma'||req==='./prisma')return {prisma:db}
     if(req==='@/lib/security')return {rejectInvalidRequestOrigin:()=>null,requireUser:async()=>({user:actor}),requireRequestUser:async()=>({user:actor}),requireAdmin:async(permission:string)=>actor.role==='ADMIN'&&permitted.has(permission)?{user:actor}:{response:new Response(null,{status:403})},enforceApiRateLimit:async()=>null}
     if(req==='@/lib/auth')return {invalidateCurrentUserCache:()=>{}}
     if(req==='@/lib/tencent-cos')return {getCosUrl:(key:string)=>'https://media.fixture.invalid/'+key}
     if(req==='./admin-permissions')return {hasAdminPermission:async(_owner:unknown,permission:string)=>permitted.has(permission)}
     return load.call(this,req,parent,isMain)
   }
   const route=await import('../app/api/uploads/activity-image/chunks/route')
   const id=randomUUID(),gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
   const comments=Buffer.concat([Buffer.from([0x21,0xfe]),...Array.from({length:22000},()=>Buffer.concat([Buffer.from([255]),Buffer.alloc(255,32)])),Buffer.from([0])])
   const raw=Buffer.concat([gif.subarray(0,-1),comments,Buffer.from([0x3b])])
   assert.ok(raw.length>5*1024*1024)
   const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
   async function send(action:string,method:'POST'|'PUT'|'GET'='POST',other:Record<string,string>={},part?:Buffer){
     return route[method](new Request('https://ecfc.invalid/api/uploads/activity-image/chunks?'+new URLSearchParams({action,id,...other}),{method,body:part?new Uint8Array(part):undefined,headers:part?{'Content-Type':'application/octet-stream'}:undefined}))
   }
   delete process.env.ACTIVITY_GIF_ASYNC_ENABLED
   assert.equal((await send('init','POST',{bytes:String(raw.length)})).status,404)
   process.env.ACTIVITY_GIF_ASYNC_ENABLED='1'
   actor.role='USER';assert.equal((await send('init','POST',{bytes:String(raw.length)})).status,403);actor.role='ADMIN'
   assert.equal((await send('init','POST',{bytes:String(raw.length)})).status,200)
   actor.id='admin-b';assert.equal((await send('status','GET')).status,404);actor.id='admin-a'
   const first=raw.subarray(0,BADGE_GIF_PART_BYTES),second=raw.subarray(BADGE_GIF_PART_BYTES)
   assert.equal((await send('part','PUT',{index:'0',sha256:digest(first)},first)).status,200)
   assert.equal((await send('complete')).status,409)
   assert.deepEqual((await (await send('status','GET')).json()).parts,[{index:0,sha256:digest(first)}])
   assert.equal((await send('part','PUT',{index:'1',sha256:digest(second)},second)).status,200)
   assert.equal((await send('complete')).status,202)
   assert.equal((await send('complete')).status,202)
   const before=await (await send('status','GET')).json()
   assert.equal(before.state,'QUEUED');assert.equal(before.url,null)
   const {processOneActivityGifJob}=await import('../lib/activity-gif-worker')
   let uploadCount=0
   const url='https://media.fixture.invalid/activities/'+id+'/motion-original.gif'
   const workerUpload=async(p:{key:string;path:string;bytes:number;contentType?:string})=>{
     assert.equal(p.key,'activities/'+id+'/motion-original.gif');assert.equal(p.contentType,'image/gif');assert.equal(p.bytes,raw.length);assert.deepEqual(await readFile(p.path),raw);uploadCount++
     if(uploadCount===1)throw new Error('fixture network failure')
     return url
   }
   assert.equal(await processOneActivityGifJob(ffmpeg.path,new AbortController().signal,workerUpload),'retry')
   assert.equal(await processOneActivityGifJob(ffmpeg.path,new AbortController().signal,workerUpload),'ready')
   assert.equal(await processOneActivityGifJob(ffmpeg.path,new AbortController().signal,workerUpload),'idle')
   const after=await (await send('status','GET')).json()
   assert.equal(after.state,'READY');assert.equal(after.url,url);assert.equal(uploadCount,2)
   assert.deepEqual(await readFile(join(root,'activity-'+id+'.gif')),raw)
   assert.equal(rows.size,1)
   // Same queue and disk, distinct server-owned purpose and signed receipt.
   process.env.JWT_SECRET='synthetic-only-avatar-frame-receipt-secret-123456789'
   const frameRoute=await import('../app/api/admin/avatar-frames/upload/chunks/route')
   let frameId=randomUUID()
   const transparentGif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024401003b','hex')
   const frameRaw=Buffer.concat([transparentGif.subarray(0,-1),comments,comments,Buffer.from([0x3b])])
   assert.ok(frameRaw.length>10*1024*1024)
   const frameSend=(action:string,method:'POST'|'PUT'|'GET'='POST',other:Record<string,string>={},part?:Buffer)=>frameRoute[method](new Request('https://ecfc.invalid/api/admin/avatar-frames/upload/chunks?'+new URLSearchParams({action,id:frameId,...other}),{method,body:part?new Uint8Array(part):undefined,headers:part?{'Content-Type':'application/octet-stream'}:undefined}))
   actor.role='USER';assert.equal((await frameSend('init','POST',{bytes:String(frameRaw.length)})).status,403);actor.role='ADMIN'
   assert.equal((await frameSend('init','POST',{bytes:String(frameRaw.length)})).status,200)
   assert.equal((await frameRoute.GET(new Request('https://ecfc.invalid/api/admin/avatar-frames/upload/chunks?'+new URLSearchParams({action:'status',id})))).status,404)
   actor.id='admin-b';assert.equal((await frameSend('status','GET')).status,404);actor.id='admin-a'
   for(let offset=0,index=0;offset<frameRaw.length;offset+=BADGE_GIF_PART_BYTES,index++){
     const part=frameRaw.subarray(offset,offset+BADGE_GIF_PART_BYTES)
     assert.equal((await frameSend('part','PUT',{index:String(index),sha256:digest(part)},part)).status,200)
   }
   assert.equal((await frameSend('complete')).status,202)
   const frameKey='avatar-frames/admin-a/'+frameId+'/motion-original.gif',frameUrl='https://media.fixture.invalid/'+frameKey
   assert.equal(await processOneActivityGifJob(ffmpeg.path,new AbortController().signal,async p=>{assert.equal(p.key,frameKey);assert.equal(p.bytes,frameRaw.length);assert.deepEqual(await readFile(p.path),frameRaw);return frameUrl}),'ready')
   const frameReady=await (await frameSend('status','GET')).json()
   assert.equal(frameReady.storageKey,frameKey);assert.equal(frameReady.url,frameUrl)
   const {verifyAvatarFrameGifReceipt}=await import('../lib/avatar-frame-gif-receipt')
   assert.equal(verifyAvatarFrameGifReceipt(frameReady.motionReceipt,{owner:'admin-a',key:frameKey,url:frameUrl}),true)
   assert.equal(verifyAvatarFrameGifReceipt(frameReady.motionReceipt,{owner:'admin-b',key:frameKey,url:frameUrl}),false)
   // Same owner cannot use a valid activity job ID to obtain a frame receipt.
   assert.equal((await frameRoute.POST(new Request('https://ecfc.invalid/api/admin/avatar-frames/upload/chunks?'+new URLSearchParams({action:'init',id,bytes:String(raw.length)}),{method:'POST'}))).status,404)
   // One fully opaque frame is sufficient to reject the original, without public COS.
   frameId=randomUUID()
   assert.equal((await frameSend('init','POST',{bytes:String(raw.length)})).status,200)
   for(let offset=0,index=0;offset<raw.length;offset+=BADGE_GIF_PART_BYTES,index++){
     const part=raw.subarray(offset,offset+BADGE_GIF_PART_BYTES)
     assert.equal((await frameSend('part','PUT',{index:String(index),sha256:digest(part)},part)).status,200)
   }
   assert.equal((await frameSend('complete')).status,202)
   assert.equal(await processOneActivityGifJob(ffmpeg.path,new AbortController().signal,async()=>{throw Error('opaque frame must not publish')}),'rejected')
   assert.equal((await (await frameSend('status','GET')).json()).state,'REJECTED')
   delete process.env.JWT_SECRET
   for(const [module,handler,path,required] of [
     ['site',await import('../app/api/uploads/site-image/chunks/route'),'site/','site_config_manage'],
     ['hero',await import('../app/api/uploads/hero-media/chunks/route'),'page-visuals/admin-gif/original/','home_manage'],
     ['angel',await import('../app/api/admin/angel-gift/visual-image/chunks/route'),'angel-gift/','angel_gift_manage'],
   ] as const){
     const jobId=randomUUID(),routeSend=(action:string,method:'POST'|'PUT'|'GET'='POST',other:Record<string,string>={},part?:Buffer)=>handler[method](new Request('https://ecfc.invalid/'+module+'?'+new URLSearchParams({action,id:jobId,...other}),{method,body:part?new Uint8Array(part):undefined,headers:part?{'Content-Type':'application/octet-stream'}:undefined}))
     permitted.clear();permitted.add('avatar_frame_manage')
     assert.equal((await routeSend('init','POST',{bytes:String(frameRaw.length)})).status,403)
     permitted.add(required)
     assert.equal((await routeSend('init','POST',{bytes:String(frameRaw.length)})).status,200)
     for(let offset=0,index=0;offset<frameRaw.length;offset+=BADGE_GIF_PART_BYTES,index++){
       const part=frameRaw.subarray(offset,offset+BADGE_GIF_PART_BYTES)
       assert.equal((await routeSend('part','PUT',{index:String(index),sha256:digest(part)},part)).status,200)
     }
     assert.equal((await routeSend('complete')).status,202)
     const key=path+jobId+(module==='hero'?'.gif':'/motion-original.gif'),url='https://media.fixture.invalid/'+key
     assert.equal(await processOneActivityGifJob(ffmpeg.path,new AbortController().signal,async p=>{assert.equal(p.key,key);assert.equal(p.bytes,frameRaw.length);assert.deepEqual(await readFile(p.path),frameRaw);return url}),'ready')
     assert.equal((await (await routeSend('status','GET')).json()).url,url)
     assert.equal((await frameRoute.GET(new Request('https://ecfc.invalid/api/admin/avatar-frames/upload/chunks?'+new URLSearchParams({action:'status',id:jobId})))).status,404)
   }
   const {buildPublicMediaUrl}=await import('../lib/media-url')
   for(const [kind,handler] of [['avatar',await import('../app/api/uploads/profile-image/avatar/chunks/route')],['background',await import('../app/api/uploads/profile-image/background/chunks/route')]] as const){
     const jobId=randomUUID(),field=kind==='avatar'?'avatarUrl':'backgroundUrl'
     const profileSend=(action:string,method:'POST'|'PUT'|'GET'='POST',other:Record<string,string>={},part?:Buffer)=>handler[method](new Request('https://ecfc.invalid/profile/'+kind+'?'+new URLSearchParams({action,id:jobId,...other}),{method,body:part?new Uint8Array(part):undefined,headers:part?{'Content-Type':'application/octet-stream'}:undefined}))
     actor.role='USER';assert.equal((await profileSend('init','POST',{bytes:String(frameRaw.length)})).status,403);actor.role='ADMIN'
     assert.equal((await profileSend('init','POST',{bytes:String(frameRaw.length)})).status,200)
     assert.equal((await profileSend('commit')).status,409)
     for(let offset=0,index=0;offset<frameRaw.length;offset+=BADGE_GIF_PART_BYTES,index++){
       const part=frameRaw.subarray(offset,offset+BADGE_GIF_PART_BYTES)
       assert.equal((await profileSend('part','PUT',{index:String(index),sha256:digest(part)},part)).status,200)
     }
     assert.equal((await profileSend('complete')).status,202)
     const key=kind==='avatar'?'avatars/admin-a/'+jobId+'/motion-original.gif':'profiles/admin-a/background-'+jobId+'/motion-original.gif',url=buildPublicMediaUrl(key)
     const before=writes
     assert.equal(await processOneActivityGifJob(ffmpeg.path,new AbortController().signal,async p=>{assert.equal(p.key,key);assert.equal(p.bytes,frameRaw.length);assert.deepEqual(await readFile(p.path),frameRaw);return url}),'ready')
     assert.equal(self[field],null);assert.equal(writes,before)
     actor.id='admin-b';assert.equal((await profileSend('commit')).status,404);actor.id='admin-a'
     if(kind==='background'){
       self.backgroundUrl='https://fixture.invalid/replaced.gif'
       assert.equal((await profileSend('commit')).status,409);assert.equal(writes,before)
       self.backgroundUrl=null
     }
     assert.equal((await profileSend('commit')).status,200);assert.equal(self[field],url);assert.equal(self.Profile[field],url);assert.equal(writes,before+1)
     assert.equal((await profileSend('commit')).status,200);assert.equal(writes,before+1)
     self[field]='https://fixture.invalid/newer.gif';assert.equal((await profileSend('commit')).status,409);assert.equal(writes,before+1)
   }
   const {asyncFeedbackReferencesOwned}=await import('../lib/feedback')
   const {storedTodayImageUrl}=await import('../lib/today-image-url')
   const {validateScopedDynamicReferences}=await import('../lib/scoped-dynamic-content')
   for(const [kind,handler] of [
     ['post',await import('../app/api/uploads/post-gif/chunks/route')],
     ['feedback',await import('../app/api/uploads/feedback-image/chunks/route')],
     ['today',await import('../app/api/uploads/today-image/chunks/route')],
     ['today-admin',await import('../app/api/uploads/today-image/admin/chunks/route')],
   ] as const){
     const jobId=randomUUID(),rawLarge=kind==='post'?Buffer.concat([frameRaw.subarray(0,-1),comments,comments,Buffer.from([0x3b])]):frameRaw
     const sendScoped=(action:string,method:'POST'|'PUT'|'GET'='POST',other:Record<string,string>={},part?:Buffer)=>handler[method](new Request('https://ecfc.invalid/'+kind+'?'+new URLSearchParams({action,id:jobId,...other}),{method,body:part?new Uint8Array(part):undefined,headers:part?{'Content-Type':'application/octet-stream'}:undefined}))
     permitted.delete('today_manage')
     if(kind==='today-admin'){assert.equal((await sendScoped('init','POST',{bytes:String(rawLarge.length)})).status,403);permitted.add('today_manage')}
     actor.role='USER';assert.equal((await sendScoped('init','POST',{bytes:String(rawLarge.length)})).status,403);actor.role='ADMIN'
     assert.equal((await sendScoped('init','POST',{bytes:String(rawLarge.length)})).status,200)
     actor.id='admin-b';assert.equal((await sendScoped('status','GET')).status,404);actor.id='admin-a'
     for(let offset=0,index=0;offset<rawLarge.length;offset+=BADGE_GIF_PART_BYTES,index++){
       const part=rawLarge.subarray(offset,offset+BADGE_GIF_PART_BYTES)
       assert.equal((await sendScoped('part','PUT',{index:String(index),sha256:digest(part)},part)).status,200)
     }
     assert.equal((await sendScoped('complete')).status,202)
     const key=kind==='post'?'content/admin-a/post-gif/'+jobId+'/motion-original.gif':kind==='feedback'?'feedback/admin-a/feedback-async-'+jobId+'/motion-original.gif':'today/admin-a/'+jobId+'/motion-original.gif'
     const url=buildPublicMediaUrl(key)
     assert.equal(await processOneActivityGifJob(ffmpeg.path,new AbortController().signal,async p=>{assert.equal(p.key,key);assert.equal(p.bytes,rawLarge.length);assert.deepEqual(await readFile(p.path),rawLarge);return url}),'ready')
     assert.equal((await (await sendScoped('status','GET')).json()).url,url)
     if(kind==='post'){assert.equal(validateScopedDynamicReferences([url],{kind:'post',ownerId:'admin-a'}),true);assert.equal(validateScopedDynamicReferences([url],{kind:'post',ownerId:'admin-b'}),false)}
     if(kind==='feedback'){assert.equal(asyncFeedbackReferencesOwned([{url}], 'admin-a'),true);assert.equal(asyncFeedbackReferencesOwned([{url}], 'admin-b'),false)}
     if(kind.startsWith('today')){assert.ok(storedTodayImageUrl(url,'admin-a'));assert.equal(storedTodayImageUrl(url,'admin-b'),null)}
   }
   permitted.add('activity_manage')
   const expired=randomUUID(),unknown=randomUUID(),active=randomUUID()
   const {initActivityGifJob,leaseActivityGifUpload}=await import('../lib/activity-gif-jobs')
   const parts=createBadgeGifPartStore(root,'activity-parts-')!
   for(const tempId of [expired,active]){
     await initActivityGifJob(tempId,'admin-a',gif.length)
     await parts.ensure(tempId)
     await parts.put(tempId,gif.length,0,digest(gif),new Request('http://localhost',{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:new Uint8Array(gif)}))
     await writeFile(join(root,'activity-'+tempId+'.gif'),gif)
   }
   await leaseActivityGifUpload(active,'admin-a')
   for(const tempId of [expired,active]){const row=rows.get('media.activityGifJob.'+tempId)!;row.value=JSON.stringify({...JSON.parse(row.value),created:Date.now()-26*60*60*1000})}
   await parts.ensure(unknown)
   const {sweepExpiredActivityGifParts}=await import('../lib/activity-gif-maintenance')
   assert.equal(await sweepExpiredActivityGifParts(parts),1)
   assert.equal(await parts.contains(expired),false);assert.equal(await parts.contains(active),true);assert.equal(await parts.contains(unknown),true)
   assert.deepEqual(await readFile(join(root,'activity-'+expired+'.gif')),gif)
   assert.deepEqual(await readFile(join(root,'activity-'+id+'.gif')),raw)
 }finally{
   loader._load=load;delete process.env.BADGE_GIF_SOURCE_DIR;delete process.env.ACTIVITY_GIF_ASYNC_ENABLED
   await rm(root,{recursive:true,force:true})
 }
})
