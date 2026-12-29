import assert from 'node:assert/strict'
import { randomBytes,randomUUID,createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import Module from 'node:module'
import test from 'node:test'
import sharp from 'sharp'
import {spawnSync} from 'node:child_process'
import {mkdtemp,readFile,realpath,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {first,jpeg} from '@/tests/fixtures/apple-live-photo-media'

test('native content, feedback, topic proof, concert photos, live photo and voice cross the real authenticated HTTP routes in isolated MySQL', {timeout:180_000},async t=>{
  assert.equal(process.env.NATIVE_REMAINING_UPLOAD_HTTP_QA,'1')
  const database=new URL(process.env.DATABASE_URL||'')
  assert.deepEqual([database.protocol,database.hostname,database.port,database.pathname,database.search],['mysql:','127.0.0.1','33437','/ecfc_remaining_upload_qa',''])
  assert.equal((globalThis as {prisma?:unknown}).prisma,undefined)
  process.env.JWT_SECRET=randomBytes(48).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
  process.env.VOICE_COMMENT_RUNTIME_ENABLED='1'
  process.env.VOICE_COMMENT_RELEASE_READY='1'
  const objects=new Map<string,{body:Buffer;type:string;private:boolean}>()
  const livePhotoQueued:string[]=[]
  const mediaPut=({key,body,contentType}:{key:string;body:Buffer;contentType:string},isPrivate:boolean)=>{
    assert.ok(Buffer.isBuffer(body) && body.length>0)
    assert.equal(objects.has(key),false);objects.set(key,{body:Buffer.from(body),type:contentType,private:isPrivate})
    return 'https://media.fixture.invalid/'+key
  }
  const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown}
  const previous=loader._load
  class FixtureMediaError extends Error {detail?:string}
  loader._load=function(request,parent,isMain){
    if(request==='@/lib/site-media-storage')return {SiteMediaStorageError:FixtureMediaError,
      uploadPrivateSiteImage:async(input:Parameters<typeof mediaPut>[0])=>mediaPut(input,true),
      uploadSiteImage:async(input:Parameters<typeof mediaPut>[0])=>mediaPut(input,false)}
    if(request==='@/lib/live-photo-storage')return {uploadPrivateLivePhotoObject:async(input:Parameters<typeof mediaPut>[0])=>mediaPut(input,true),deleteLivePhotoObjects:async(keys:string[])=>{for(const key of keys)objects.delete(key)}}
    if(request==='@/lib/live-photo-transcode')return {activeLivePhotoAssetIds:()=>new Set<string>(),enqueueLivePhotoTranscode:(id:string)=>{livePhotoQueued.push(id)},recoverUnfinishedLivePhotos:async()=>{}}
    if(request==='@/lib/tencent-cos'||request==='./tencent-cos')return {deleteFromCos:async(key:string)=>{objects.delete(key)},getCosObject:async(key:string)=>{const v=objects.get(key);assert.ok(v);return v.body},headCosObject:async(key:string)=>objects.has(key),getCosUrl:(key:string)=>'https://media.fixture.invalid/'+key,getSignedCosObjectUrl:(key:string,ttl:number)=>{assert.ok(objects.get(key)?.private);assert.equal(ttl,300);return 'https://media.fixture.invalid/'+key+'?synthetic-signature=1'},missingCosConfig:()=>[],describeCosError:()=> 'fixture'}
    return previous.call(this,request,parent,isMain)
  }
  t.after(()=>{loader._load=previous})
  const {prisma:db}=await import('@/lib/prisma');t.after(()=>db.$disconnect())
  assert.equal(await db.user.count(),0)
  const {createMobileAccessToken}=await import('@/lib/mobile-auth')
  const {setBetaAccessRequired}=await import('@/lib/mobile-beta');await setBetaAccessRequired(false)
  const {middleware}=await import('../middleware'),{NextRequest}=await import('next/server')
  const {POST:content}=await import('../app/api/uploads/content-image/route')
  const {POST:feedback}=await import('../app/api/uploads/feedback-image/route')
  const {POST:topic}=await import('../app/api/uploads/topic-activity-image/route')
  const concert=await import('../app/api/music/live/attendance/[attendanceId]/photos/route')
  const {POST:voice}=await import('../app/api/voice-comment/upload/route')
  const livePhoto=await import('../app/api/media/live-photo/route')
  const livePhotoDetail=await import('../app/api/media/live-photo/[assetId]/route')
  const {getFfmpegExecutable}=await import('@/lib/live-photo-ffmpeg')
  const {DEFAULT_VOICE_COMMENT_POLICY}=await import('@/lib/voice-comment-config')
  const seed=async(createdAt=new Date())=>{const name='native-media-qa-'+randomUUID();const u=await db.user.create({data:{createdAt,username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture-only',status:'ACTIVE',role:'USER',points:1000,Profile:{create:{displayName:name}}}});const s=await db.mobileAuthSession.create({data:{userId:u.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}});return {...u,sessionId:s.id,token:await createMobileAccessToken(u.id,s.id)}}
  const a=await seed(new Date(Date.now()-40*86400_000)),b=await seed()
  await db.voiceCommentConfig.create({data:{id:'VOICE_COMMENT_V1',enabled:true,activatedAt:new Date(Date.now()-86400_000),policy:JSON.parse(JSON.stringify(DEFAULT_VOICE_COMMENT_POLICY))}})
  for(let i=20;i>=11;i--){const dayKey=new Date(Date.now()-i*86400_000).toISOString().slice(0,10);await db.checkIn.create({data:{userId:a.id,checkinDateKey:dayKey,checkDate:new Date(dayKey+'T00:00:00+08:00'),createdAt:new Date(dayKey+'T12:00:00+08:00'),type:'NORMAL',isMakeUp:false}})}
  const board=await db.board.create({data:{slug:'native-media-'+randomUUID(),name:'isolated voice upload'}})
  const voicePost=await db.post.create({data:{boardId:board.id,authorId:b.id,title:'synthetic voice',content:'isolated voice fixture',publishedAt:new Date()}})
  const active=await db.activity.create({data:{title:'synthetic proof',description:'fixture',type:'TOPIC_ACTIVITY',status:'PUBLISHED',participationMode:'FORM',allowImageAttachments:true,startsAt:new Date(Date.now()-60_000),endsAt:new Date(Date.now()+60*60_000)}})
  const disabled=await db.activity.create({data:{title:'disabled proof',description:'fixture',type:'TOPIC_ACTIVITY',status:'PUBLISHED',participationMode:'COMMENT',allowImageAttachments:false}})
  const tour=await db.musicTour.create({data:{name:'synthetic tour',status:'PUBLISHED'}})
  const show=await db.musicConcert.create({data:{tourId:tour.id,concertDate:new Date(),city:'fixture',status:'PUBLISHED'}})
  const ownA=await db.userMusicConcert.create({data:{userId:a.id,concertId:show.id,isPublic:false}})
  const ownB=await db.userMusicConcert.create({data:{userId:b.id,concertId:show.id,isPublic:false}})
  let local=''
  const server=createServer(async(req,res)=>{try{
    const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
    const url=local+req.url,path=new URL(url).pathname,method=req.method||'GET'
    const send=async(r:Response)=>{res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}
    const ingress=await middleware(new NextRequest(url,{method,headers}))
    if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
    const request=new Request(url,{method,headers,...(method==='POST'?{body:Readable.toWeb(req) as ReadableStream,duplex:'half'}:{})} as RequestInit)
    if(method==='POST'&&path==='/api/uploads/content-image')await send(await content(request))
    else if(method==='POST'&&path==='/api/uploads/feedback-image')await send(await feedback(request))
    else if(method==='POST'&&path==='/api/uploads/topic-activity-image')await send(await topic(request))
    else if(method==='POST'&&path==='/api/voice-comment/upload')await send(await voice(request))
    else if(method==='POST'&&path==='/api/media/live-photo')await send(await livePhoto.POST(request))
    else if(method==='GET'&&/^\/api\/media\/live-photo\/[^/]+$/.test(path))await send(await livePhotoDetail.GET(request,{params:Promise.resolve({assetId:path.split('/')[4]!})}))
    else if(/^\/api\/music\/live\/attendance\/[^/]+\/photos$/.test(path)){
      const params=Promise.resolve({attendanceId:path.split('/')[5]!})
      if(method==='POST')await send(await concert.POST(request,{params}))
      else if(method==='GET')await send(await concert.GET(request,{params}))
      else await send(new Response(null,{status:405}))
    }else await send(new Response(null,{status:404}))
  }catch(error){console.error('isolated remaining upload failure',error);res.destroy()}})
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()})
  const address=server.address();assert.ok(address&&typeof address==='object');local='http://127.0.0.1:'+address.port
  const png=await sharp({create:{width:64,height:48,channels:4,background:{r:18,g:80,b:150,alpha:1}}}).png().toBuffer()
  const image=()=>new File([new Uint8Array(png)],'fixture.png',{type:'image/png'})
  const header=(token?:string,extra:Record<string,string>={})=>({'X-ECFC-Client':'android',...(token?{Authorization:'Bearer '+token}:{}),...extra})
  const upload=(path:string,form:FormData,token?:string,extra:Record<string,string>={})=>fetch(local+path,{method:'POST',headers:header(token,extra),body:form,signal:AbortSignal.timeout(30_000)})
  const imageForm=()=>{const form=new FormData();form.set('file',image());form.set('userId',b.id);return form}
  for(const path of ['/api/uploads/content-image','/api/uploads/feedback-image']){
    const before=objects.size
    assert.equal((await upload(path,imageForm())).status,401)
    assert.equal(objects.size,before)
    const r=await upload(path,imageForm(),a.token);assert.equal(r.status,200,await r.clone().text());assert.equal(typeof (await r.json()).url,'string')
    assert.ok(objects.size>before)
    const keys=[...objects.keys()].slice(before)
    assert.ok(keys.every(key=>key.includes('/'+a.id+'/')),JSON.stringify(keys))
  }
  const topicPath='/api/uploads/topic-activity-image'
  const proof=(activityId=active.id,purpose='FORM_ANSWER')=>{const form=imageForm();form.set('activityId',activityId);form.set('purpose',purpose);return form}
  const preTopic=objects.size
  assert.equal((await upload(topicPath,proof(),undefined)).status,401)
  assert.equal((await upload(topicPath,proof(disabled.id),a.token)).status,403)
  assert.equal((await upload(topicPath,proof(active.id,'ADMIN_REPLY'),a.token)).status,403)
  assert.equal((await upload(topicPath,proof(),a.token,{origin:'https://other.invalid','sec-fetch-site':'cross-site'})).status,403)
  assert.equal(objects.size,preTopic)
  let r=await upload(topicPath,proof(),a.token);assert.equal(r.status,201,await r.clone().text())
  assert.match(r.headers.get('cache-control')||'',/private.*no-store/)
  const asset=(await r.json()).asset;const row=await db.topicActivityImageAsset.findUniqueOrThrow({where:{id:asset.assetId}})
  assert.equal(row.uploadedByUserId,a.id);assert.equal(row.activityId,active.id)
  const original=objects.get(row.storageKey);assert.ok(original?.private);assert.equal(createHash('sha256').update(original.body).digest('hex'),createHash('sha256').update(png).digest('hex'))
  assert.equal(objects.size-preTopic,3)
  const photos=(count=2)=>{const form=new FormData();form.set('category','LIVE');form.set('watermark','false');for(let i=0;i<count;i++)form.append('files',image());return form}
  const pathA='/api/music/live/attendance/'+ownA.id+'/photos',pathB='/api/music/live/attendance/'+ownB.id+'/photos'
  const preConcert=objects.size
  assert.equal((await upload(pathA,photos(),undefined)).status,401)
  assert.equal((await upload(pathA,photos(),b.token)).status,404)
  assert.equal((await upload(pathA,photos(),a.token,{origin:'https://other.invalid','sec-fetch-site':'cross-site'})).status,403)
  assert.equal(objects.size,preConcert)
  r=await upload(pathA,photos(),a.token);assert.equal(r.status,201,await r.clone().text())
  const firstConcert=await r.json();assert.equal(firstConcert.addedCount,2);assert.equal(firstConcert.photos.length,2)
  assert.match(r.headers.get('cache-control')||'',/private.*no-store/)
  r=await upload(pathB,photos(1),b.token);assert.equal(r.status,201,await r.clone().text());assert.equal((await r.json()).addedCount,1)
  const rows=await db.myLivePhoto.findMany();assert.equal(rows.length,3);assert.equal(rows.filter(x=>x.userId===a.id&&x.attendanceId===ownA.id).length,2);assert.equal(rows.filter(x=>x.userId===b.id&&x.attendanceId===ownB.id).length,1)
  assert.ok(rows.every(x=>x.storageKey.startsWith('my-live/'+x.userId+'/'+x.attendanceId+'/')))
  assert.equal((await fetch(local+pathA,{headers:header(b.token)})).status,404)
  r=await fetch(local+pathA,{headers:header(a.token)});assert.equal(r.status,200);assert.equal((await r.json()).photos.length,2)
  // Generate valid original JPEG and real H.264 MOV with a matching synthetic Apple pairing identifier.
  const tempRoot=await realpath(tmpdir()),temp=await mkdtemp(path.join(tempRoot,'ecfc-native-liveqa-'));t.after(async()=>{const resolved=await realpath(temp);assert.equal(path.dirname(resolved),tempRoot);assert.match(path.basename(resolved),/^ecfc-native-liveqa-/);await rm(resolved,{recursive:true,force:true})})
  const liveMoviePath=path.join(temp,'clip.mov'),still=await sharp({create:{width:64,height:48,channels:3,background:{r:10,g:140,b:175}}}).jpeg().toBuffer(),exif=jpeg(first)
  const liveCover=Buffer.concat([still.subarray(0,2),exif.subarray(2,exif.length-2),still.subarray(2)])
  const ff=spawnSync(getFfmpegExecutable(),['-v','error','-f','lavfi','-i','color=c=blue:s=64x48:r=15:d=2','-c:v','libx264','-pix_fmt','yuv420p','-movflags','use_metadata_tags','-metadata','com.apple.quicktime.content.identifier='+first,liveMoviePath],{encoding:'utf8',timeout:30000});assert.equal(ff.status,0,ff.stderr)
  const liveMovie=await readFile(liveMoviePath);assert.equal((await sharp(liveCover).metadata()).width,64)
  const livePath='/api/media/live-photo',liveId='liveqa-'+randomUUID(),liveForm=()=>{const form=new FormData();form.set('cover',new File([new Uint8Array(liveCover)],'paired.jpg',{type:'image/jpeg'}));form.set('video',new File([new Uint8Array(liveMovie)],'paired.mov',{type:'video/quicktime'}));form.set('requestId',liveId);form.set('manual','0');return form}
  const liveBefore=objects.size;assert.equal((await upload(livePath,liveForm())).status,401);assert.equal(objects.size,liveBefore)
  r=await upload(livePath,liveForm(),a.token);assert.equal(r.status,202,await r.clone().text());const staged=(await r.json()).asset;assert.equal(staged.status,'PENDING');assert.equal(staged.pairing,'APPLE');assert.equal(staged.durationMs,2000);assert.equal(staged.width,64);assert.equal(staged.height,48)
  const liveRow=await db.livePhotoAsset.findUniqueOrThrow({where:{id:staged.id}});assert.equal(liveRow.ownerId,a.id);assert.equal(liveRow.status,'PENDING');assert.ok(liveRow.sourceCoverKey&&liveRow.sourceVideoKey)
  assert.deepEqual(objects.get(liveRow.sourceCoverKey),{body:liveCover,type:'application/octet-stream',private:true});assert.deepEqual(objects.get(liveRow.sourceVideoKey),{body:liveMovie,type:'application/octet-stream',private:true});assert.deepEqual(livePhotoQueued,[staged.id])
  r=await upload(livePath,liveForm(),a.token);assert.equal(r.status,202,await r.clone().text());assert.equal((await r.json()).asset.id,staged.id);assert.equal(objects.size,liveBefore+2);assert.deepEqual(livePhotoQueued,[staged.id])
  const detail=livePath+'/'+staged.id;assert.equal((await fetch(local+detail)).status,401);assert.equal((await fetch(local+detail,{headers:header(b.token)})).status,403);r=await fetch(local+detail,{headers:header(a.token)});assert.equal(r.status,200);assert.equal((await r.json()).asset.id,staged.id)
  // Existing worker/transcode tests are separate. This verifies upload admission, authentic owner, exact paired private originals, idempotency and enqueue boundary only.
  // Actual raw voice ingress, real WAV decode and private M4A generated from a synthetic sine wave.
  const rate=16000,samples=20000,pcm=Buffer.alloc(samples*2),wavHeader=Buffer.alloc(44)
  for(let i=0;i<samples;i++)pcm.writeInt16LE(Math.round(7000*Math.sin(i*2*Math.PI*440/rate)),i*2)
  wavHeader.write('RIFF');wavHeader.writeUInt32LE(36+pcm.length,4);wavHeader.write('WAVEfmt ',8);wavHeader.writeUInt32LE(16,16);wavHeader.writeUInt16LE(1,20);wavHeader.writeUInt16LE(1,22);wavHeader.writeUInt32LE(rate,24);wavHeader.writeUInt32LE(rate*2,28);wavHeader.writeUInt16LE(2,32);wavHeader.writeUInt16LE(16,34);wavHeader.write('data',36);wavHeader.writeUInt32LE(pcm.length,40)
  const wav=Buffer.concat([wavHeader,pcm]),voicePath='/api/voice-comment/upload?postId='+encodeURIComponent(voicePost.id)+'&requestKey=qa-voice-'+randomUUID()
  const voiceUpload=(token?:string,extra:Record<string,string>={})=>fetch(local+voicePath,{method:'POST',headers:header(token,{'Content-Type':'audio/wav',...extra}),body:new Uint8Array(wav),signal:AbortSignal.timeout(60_000)})
  const beforeVoice=objects.size
  assert.equal((await voiceUpload()).status,401);assert.equal((await voiceUpload(b.token)).status,403)
  assert.equal((await voiceUpload(a.token,{origin:'https://other.invalid','sec-fetch-site':'cross-site'})).status,403);assert.equal(objects.size,beforeVoice)
  r=await voiceUpload(a.token);assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('cache-control')||'',/private.*no-store/)
  const audio=(await r.json()).data;assert.equal(audio.durationMs,1250);assert.equal(audio.hasAudibleSignal,true);assert.ok(audio.waveform.length>0)
  const voiceRow=await db.voiceCommentResource.findUniqueOrThrow({where:{id:audio.resourceId}});assert.equal(voiceRow.ownerId,a.id);assert.equal(voiceRow.postId,voicePost.id);assert.equal(voiceRow.sourceSha256,createHash('sha256').update(wav).digest('hex'));assert.ok(voiceRow.storageKey)
  const object=objects.get(voiceRow.storageKey);assert.ok(object?.private);assert.equal(object.type,'audio/mp4');assert.equal(createHash('sha256').update(object.body).digest('hex'),voiceRow.sha256)
  r=await voiceUpload(a.token);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).data.resourceId,audio.resourceId);assert.equal(objects.size,beforeVoice+1);assert.equal(await db.voiceCommentResource.count(),1)
  await db.mobileAuthSession.update({where:{id:a.sessionId},data:{revokedAt:new Date()}})
  assert.equal((await voiceUpload(a.token)).status,401)
  assert.equal((await upload(livePath,liveForm(),a.token)).status,401)
  const beforeRevoked=objects.size
  assert.equal((await upload(pathA,photos(),a.token)).status,401);assert.equal((await upload(topicPath,proof(),a.token)).status,401);assert.equal(objects.size,beforeRevoked)
  assert.equal((await db.user.findUniqueOrThrow({where:{id:a.id}})).points,1000);assert.equal((await db.user.findUniqueOrThrow({where:{id:b.id}})).points,1000)
  console.info(JSON.stringify({realHttp:true,realMiddleware:true,realMySQL:true,syntheticStorage:true,contentImage:true,feedbackImage:true,topicProof:true,topicOriginalDigest:true,concertMultiPhoto:true,voiceActualRawHttp:true,livePhotoRealPairingHttp:true,livePhotoOriginalBytes:true,livePhotoQueueFixture:true,voicePrivateAudioDigest:true,voiceIdempotency:true,accountIsolation:true,revocation:true,pointsUnchanged:true}))
})
