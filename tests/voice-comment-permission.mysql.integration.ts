import assert from 'node:assert/strict'
import { randomBytes,randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import test from 'node:test'

test('isolated MySQL/HTTP voice permission: existing actual growth facts, closed-day recovery, account and sanction precedence',{
 skip:process.env.VOICE_PERMISSION_MYSQL_QA!=='1',timeout:180_000,
},async t=>{
 const url=new URL(process.env.DATABASE_URL||'')
 assert.equal(url.protocol,'mysql:');assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'33439');assert.equal(url.pathname,'/ecfc_voice_permission_qa')
 process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex');process.env.JWT_SECRET=randomBytes(48).toString('hex')
 const {prisma}=await import('../lib/prisma')
 const {DEFAULT_VOICE_COMMENT_POLICY}=await import('../lib/voice-comment-config')
 const {readOwnVoicePermission,requireVoiceCommentInTransaction,inspectPrelaunchVoiceHistory,preparePrelaunchVoiceHistoryBatch}=await import('../lib/voice-comment-permission')
 const {getTodayTasksForDate}=await import('../lib/growth-tasks/registry')
 const {completedGrowthTaskDates}=await import('../lib/growth-tasks/service')
 const {getShanghaiWeekKey}=await import('../lib/community-rewards')
 const {createMobileAccessToken}=await import('../lib/mobile-auth')
 const route=await import('../app/api/voice-comment/permission/route')
 const replyRoute=await import('../app/api/posts/[postId]/replies/route')
 const {uploadVoiceComment,readVoicePlaybackBytes,resolveVoicePlayback}=await import('../lib/voice-comment-resource')
 t.after(async()=>prisma.$disconnect())
 assert.equal(await prisma.user.count(),0,'must use an empty isolated fixture')
 const date=(day:number)=>new Date(Date.UTC(2026,11,day,12))
 const key=(day:number)=>date(day).toISOString().slice(0,10)
 const activation=new Date('2026-12-20T00:00:00+08:00')
 const seed=async(createdAt:Date,role:'USER'|'SUPER_ADMIN'='USER')=>{
  const name='voice-isolated-'+randomUUID()
  return prisma.user.create({data:{createdAt,role,status:'ACTIVE',username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture-only',email:name+'@example.invalid',points:200,Profile:{create:{displayName:name}}}})
 }
 const checkin=async(userId:string,dayKey:string,kind:'NORMAL'|'MAKEUP_ADMIN'='NORMAL')=>{
  const d=new Date(dayKey+'T12:00:00+08:00')
  await prisma.checkIn.upsert({where:{userId_checkinDateKey:{userId,checkinDateKey:dayKey}},create:{userId,checkinDateKey:dayKey,checkDate:new Date(dayKey+'T00:00:00+08:00'),createdAt:d,type:kind,isMakeUp:kind!=='NORMAL'},update:{}})
 }
 const history=async(userId:string,duration:number)=>{
  const end=Date.parse('2026-12-19T00:00:00Z')
  const rows=Array.from({length:duration},(_,i)=>{const dayKey=new Date(end-(duration-1-i)*86400_000).toISOString().slice(0,10);return{userId,checkinDateKey:dayKey,checkDate:new Date(dayKey+'T00:00:00+08:00'),createdAt:new Date(dayKey+'T12:00:00+08:00'),type:i%11===0?'MAKEUP_ADMIN' as const:'NORMAL' as const,isMakeUp:i%11===0}})
  await prisma.checkIn.createMany({data:rows})
 }
 const tasks=async(userId:string,day:number)=>{
  const dayKey=key(day),eventTime=new Date(dayKey+'T11:00:00+08:00')
  await checkin(userId,dayKey)
  await prisma.entertainmentDailyDraw.create({data:{userId,dateKey:dayKey,points:7,prescriptionCode:'QA-'+randomUUID(),createdAt:eventTime}})
  for(const task of getTodayTasksForDate(dayKey)){
   const target=task.dailyCap??task.completionThreshold??1
   if(task.code==='DAILY_CHECKIN'||task.code==='DAILY_PRESCRIPTION')continue
   if(task.code==='DAILY_COMMENT'||task.code==='POST_LIKE_ACTIVE'){
    await prisma.pointLog.createMany({data:Array.from({length:target},(_,i)=>({userId,action:task.code==='DAILY_COMMENT'?'COMMENT_POST' as const:'GROWTH_REWARD' as const,points:1,before:i,after:i+1,dateKey:dayKey,createdAt:eventTime,growthTaskCode:task.code==='POST_LIKE_ACTIVE'?task.code:null,businessKey:'VOICE-QA-'+randomUUID()}))})
   }else{
    await prisma.growthTaskCompletion.createMany({data:Array.from({length:target},()=>({userId,taskCode:task.code,periodKey:dayKey,sourceEventId:'VOICE-QA-'+randomUUID(),completedAt:eventTime}))})
   }
  }
 }
 const a=await seed(new Date(date(20).getTime()-200*86400_000)),b=await seed(new Date(date(20).getTime()-200*86400_000)),young=await seed(new Date(date(20).getTime()-14*86400_000)),admin=await seed(date(20),'SUPER_ADMIN')
 await history(a.id,120);await history(b.id,120);await history(young.id,10)
 for(let day=5;day<=19;day++)await tasks(a.id,day)
 for(let day=17;day<=19;day++)await tasks(b.id,day)
 const backfillOriginal=await Promise.all([prisma.checkIn.count(),prisma.growthTaskCompletion.count(),prisma.pointLog.count(),prisma.entertainmentDailyDraw.count()])
 for(const flag of ['VOICE_COMMENT_RUNTIME_ENABLED','VOICE_COMMENT_WORKER_ENABLED','VOICE_COMMENT_RELEASE_READY','VOICE_COMMENT_TRANSCRIPTION_READY'])process.env[flag]='0'
 process.env.VOICE_HISTORY_BOOTSTRAP_APPROVED='1'
 assert.deepEqual(await inspectPrelaunchVoiceHistory(date(20)),{eligible:4,prepared:0,missing:4,other:0,notices:0,consistent:true})
 assert.equal((await preparePrelaunchVoiceHistoryBatch(2,date(20))).batchPrepared,2)
 assert.equal((await preparePrelaunchVoiceHistoryBatch(2,date(20))).batchPrepared,2)
 assert.equal((await preparePrelaunchVoiceHistoryBatch(2,date(20))).batchPrepared,0)
 const pre=await prisma.voicePermissionState.findUniqueOrThrow({where:{userId:a.id}})
 assert.deepEqual([pre.historicalLongestCheckin,pre.longQualificationSeconds,pre.currentTaskStreak,pre.currentSeconds,pre.highestUnlockedSeconds,pre.lastProcessedDay,pre.advancedEverEarned],[120,60,15,0,0,null,false])
 assert.deepEqual(await Promise.all([prisma.checkIn.count(),prisma.growthTaskCompletion.count(),prisma.pointLog.count(),prisma.entertainmentDailyDraw.count()]),backfillOriginal)
 assert.equal(await prisma.voiceNoticeOutbox.count(),0)
 assert.equal((await readOwnVoicePermission(a.id,date(20))).enabled,false)
 await prisma.voiceCommentConfig.create({data:{id:'VOICE_COMMENT_V1',enabled:true,activatedAt:activation,policy:JSON.parse(JSON.stringify(DEFAULT_VOICE_COMMENT_POLICY))}})
 await assert.rejects(preparePrelaunchVoiceHistoryBatch(2,date(20)),/VOICE_HISTORY_ALREADY_ACTIVATED/)
 const snapshot=async(userId:string)=>({balance:(await prisma.user.findUniqueOrThrow({where:{id:userId}})).points,checkin:await prisma.checkIn.count({where:{userId}}),growth:await prisma.growthTaskCompletion.count({where:{userId}}),ledger:await prisma.pointLog.count({where:{userId}}),draws:await prisma.entertainmentDailyDraw.count({where:{userId}})})
 const before=await snapshot(a.id)
 assert.equal((await readOwnVoicePermission(a.id,date(20))).enabled,false,'dark default')
 process.env.VOICE_COMMENT_RUNTIME_ENABLED='1'
 assert.equal((await readOwnVoicePermission(a.id,date(20))).enabled,false,'independent release gate remains closed')
 process.env.VOICE_COMMENT_RELEASE_READY='1'
 const sourceDays=await prisma.$transaction(tx=>completedGrowthTaskDates(tx,a.id,getShanghaiWeekKey(date(19)),date(20),undefined,{includeLaunchGrace:false}))
 assert.ok(sourceDays.has(key(19)),'authoritative existing daily tasks recognize actual fixture')
 const opened=await readOwnVoicePermission(a.id,date(20))
 assert.deepEqual([opened.seconds,opened.historicalLongestCheckin,opened.advancedEverEarned,opened.advancedActive],[60,120,true,true])
 assert.equal((await readOwnVoicePermission(b.id,date(20))).seconds,15)
 assert.equal((await readOwnVoicePermission(young.id,date(20))).seconds,0)
 assert.equal((await readOwnVoicePermission(admin.id,date(20))).seconds,60)
 assert.deepEqual(await snapshot(a.id),before,'permission reads never change growth or monetary source')
 const notices=await prisma.voiceNoticeOutbox.count({where:{recipientId:a.id}})
 await Promise.all(Array.from({length:6},()=>readOwnVoicePermission(a.id,date(20))))
 assert.equal(await prisma.voiceNoticeOutbox.count({where:{recipientId:a.id}}),notices)
 const lost=await readOwnVoicePermission(a.id,date(21))
 assert.deepEqual([lost.seconds,lost.historicalMaxSeconds,lost.recoveryRequired,lost.unrepairedDays],[15,60,3,1])
 await assert.rejects(prisma.$transaction(tx=>requireVoiceCommentInTransaction(tx,a.id,15001,{nested:false,hasText:false},date(21))),/VOICE_COMMENT_DURATION_LIMIT/)
 assert.equal((await prisma.$transaction(tx=>requireVoiceCommentInTransaction(tx,a.id,15000,{nested:true,hasText:true},date(21)))).seconds,15)
 for(const day of [21,22,23])await tasks(a.id,day)
 const provisional=await readOwnVoicePermission(a.id,date(23));assert.equal(provisional.seconds,60)
 const persisted=await prisma.voicePermissionState.findUniqueOrThrow({where:{userId:a.id}})
 assert.equal(persisted.finalizedActive,false);assert.equal(persisted.lastProcessedDay,key(22))
 // Deliberately reverse a synthetic genuine task before day end. No voice code changes actual records.
 await prisma.entertainmentDailyDraw.delete({where:{userId_dateKey:{userId:a.id,dateKey:key(23)}}})
 const corrected=await readOwnVoicePermission(a.id,date(23));assert.equal(corrected.seconds,15);assert.equal(corrected.unrepairedDays,1)
 const afterClosed=await readOwnVoicePermission(a.id,date(24));assert.equal(afterClosed.unrepairedDays,2);assert.equal(afterClosed.recoveryRequired,6)
 const basicRepeat=await readOwnVoicePermission(b.id,date(20));assert.equal(basicRepeat.advancedEverEarned,false)
 await prisma.voicePermissionState.update({where:{userId:admin.id},data:{effectiveViolationCount:4,penaltyPermanent:true,penaltyStartsAt:date(20)}})
 assert.equal((await readOwnVoicePermission(admin.id,date(20))).seconds,0)
 await prisma.user.update({where:{id:b.id},data:{status:'MUTED'}})
 assert.equal((await readOwnVoicePermission(b.id,date(20))).seconds,0)
 await prisma.user.update({where:{id:b.id},data:{status:'ACTIVE'}})
 // A settled outage replay must restore only the voice-derived state. It must
 // never grant the first advanced entitlement or bypass an active sanction.
 const c=await seed(new Date(date(20).getTime()-200*86400_000))
 await history(c.id,120);for(let day=5;day<=19;day++)await tasks(c.id,day)
 assert.equal((await readOwnVoicePermission(c.id,date(20))).seconds,60)
 assert.equal((await readOwnVoicePermission(c.id,date(22))).unrepairedDays,2)
 for(const day of [22,23])await tasks(c.id,day)
 const cBefore=await readOwnVoicePermission(c.id,date(24));assert.deepEqual([cBefore.seconds,cBefore.recoveryRequired,cBefore.recoveryProgress],[15,6,2])
 const originalFacts=await snapshot(c.id)
 const adminSession=await prisma.mobileAuthSession.create({data:{userId:admin.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}})
 const adminToken=await createMobileAccessToken(admin.id,adminSession.id)
 const ordinarySession=await prisma.mobileAuthSession.create({data:{userId:b.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}})
 const ordinaryToken=await createMobileAccessToken(b.id,ordinarySession.id)
 const exemptionRoute=await import('../app/api/admin/voice-comments/exemptions/route')
 const outage=(bearer:string,uid:number,day:number)=>exemptionRoute.POST(new Request('http://127.0.0.1/api/admin/voice-comments/exemptions',{method:'POST',headers:{authorization:'Bearer '+bearer,'content-type':'application/json',origin:'http://127.0.0.1'},body:JSON.stringify({dateKey:key(day),scope:'USER',uid,reason:'isolated real outage fixture',confirmation:'CONFIRM_VOICE_OUTAGE'})}))
 assert.equal((await outage(ordinaryToken,c.uid,20)).status,403)
 const firstOutage=await outage(adminToken,c.uid,20);assert.equal(firstOutage.status,201,await firstOutage.clone().text());const firstId=(await firstOutage.json()).data.id
 assert.equal((await outage(adminToken,c.uid,20)).status,200)
 const replay=await readOwnVoicePermission(c.id,date(24));assert.deepEqual([replay.seconds,replay.unrepairedDays,replay.recoveryRequired,replay.recoveryProgress],[15,1,3,2]);assert.deepEqual(await snapshot(c.id),originalFacts)
 assert.equal((await prisma.voiceActivityExemptionApplication.findUniqueOrThrow({where:{exemptionId_userId:{exemptionId:firstId,userId:c.id}}})).status,'APPLIED')
 await prisma.voicePermissionState.update({where:{userId:c.id},data:{penaltyPermanent:true,penaltyStartsAt:date(23),effectiveViolationCount:4}})
 const secondOutage=await outage(adminToken,c.uid,21);assert.equal(secondOutage.status,201,await secondOutage.clone().text());const secondId=(await secondOutage.json()).data.id
 const stillSanctioned=await readOwnVoicePermission(c.id,date(24));assert.deepEqual([stillSanctioned.seconds,stillSanctioned.advancedActive,stillSanctioned.unrepairedDays],[0,true,0]);assert.deepEqual(await snapshot(c.id),originalFacts)
 await Promise.all([readOwnVoicePermission(c.id,date(24)),readOwnVoicePermission(c.id,date(24))]);assert.equal(await prisma.voiceActivityExemptionApplication.count({where:{userId:c.id,exemptionId:{in:[firstId,secondId]}}}),2)
 // Corrupt only the isolated derived checkpoint's policy identity to prove
 // a missing or incompatible historical rule cannot yield a fabricated correction.
 await prisma.voiceActivityCheckpoint.update({where:{userId_dayKey:{userId:c.id,dayKey:key(22)}},data:{ruleHash:'a'.repeat(64)}})
 const unverifiedOutage=await outage(adminToken,c.uid,23);assert.equal(unverifiedOutage.status,201);const unverifiedId=(await unverifiedOutage.json()).data.id
 const unverified=await readOwnVoicePermission(c.id,date(24));assert.equal(unverified.historyEvidence,'EXEMPTION_UNVERIFIED');assert.equal(unverified.seconds,0);assert.equal((await prisma.voiceActivityExemptionApplication.findUniqueOrThrow({where:{exemptionId_userId:{exemptionId:unverifiedId,userId:c.id}}})).status,'UNVERIFIED');assert.deepEqual(await snapshot(c.id),originalFacts)
 const firstOnly=await outage(adminToken,b.uid,20);assert.equal(firstOnly.status,201);assert.equal((await readOwnVoicePermission(b.id,date(21))).advancedEverEarned,false)
 assert.equal(await prisma.adminAction.count({where:{operationType:'VOICE_ACTIVITY_EXEMPTION',targetId:{in:[firstId,secondId]}}}),2)
 console.log('Real voice-only outage API authorization, closed-day replay, exact recovery, idempotency, original source preservation and independent penalty verified')
 const session=await prisma.mobileAuthSession.create({data:{userId:a.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}})
 const token=await createMobileAccessToken(a.id,session.id)
 let origin=''
 const server=createServer(async(req,res)=>{try{const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v);const pathname=new URL(origin+req.url).pathname;const match=/^\/api\/posts\/([^/]+)\/replies$/.exec(pathname);let response:Response;if(match){const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const request=new Request(origin+req.url,{headers,method:req.method,...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})});response=await (req.method==='POST'?replyRoute.POST:replyRoute.GET)(request,{params:Promise.resolve({postId:match[1]})})}else response=await route.GET(new Request(origin+req.url,{headers}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()))}catch(e){console.error('isolated voice HTTP handler',e);res.destroy()}})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()})
 const addr=server.address();assert.ok(addr&&typeof addr==='object');origin='http://127.0.0.1:'+addr.port
 const bad=await fetch(origin+'/api/voice-comment/permission',{headers:{authorization:'Bearer invalid'}});assert.equal(bad.status,401)
 const own=await fetch(origin+'/api/voice-comment/permission?userId='+b.id,{headers:{authorization:'Bearer '+token}});assert.equal(own.status,200);assert.match(own.headers.get('cache-control')||'',/no-store/);assert.equal((await own.json()).data.historicalLongestCheckin>=120,true)
 // Actual decoding + isolated storage readback + real original Reply route.
 // This injected memory store is confined to the isolated fixture; it is NOT a COS test.
 const postBoard=await prisma.board.create({data:{slug:'voice-isolated-'+randomUUID(),name:'Voice QA'}})
 const post=await prisma.post.create({data:{authorId:a.id,boardId:postBoard.id,title:'Voice QA',content:'Actual isolated test post',publishedAt:new Date()}})
 const otherPost=await prisma.post.create({data:{authorId:a.id,boardId:postBoard.id,title:'Other Voice QA',content:'Other test post',publishedAt:new Date()}})
 const rate=16000,samples=20000,pcm=Buffer.alloc(samples*2),header=Buffer.alloc(44)
 for(let i=0;i<samples;i++)pcm.writeInt16LE(Math.round(7000*Math.sin(i*2*Math.PI*440/rate)),i*2)
 header.write('RIFF');header.writeUInt32LE(36+pcm.length,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(pcm.length,40)
 const source=Buffer.concat([header,pcm]),objects=new Map<string,Buffer>()
 const storage={put:async(key:string,bytes:Buffer,contentType:string)=>{assert.match(key,/^voice-comment\/v1\/[^/]+\/[^/]+\.m4a$/);assert.equal(contentType,'audio/mp4');assert.equal(objects.has(key),false);objects.set(key,Buffer.from(bytes))},get:async(key:string)=>{const bytes=objects.get(key);assert.ok(bytes);return Buffer.from(bytes)}}
 const keyId='voice-'+randomUUID(),input={ownerId:b.id,postId:post.id,requestKey:keyId,mime:'audio/wav',source}
 const uploaded=await uploadVoiceComment(input,storage);assert.equal(uploaded.durationMs,1250);assert.equal(objects.size,1)
 assert.deepEqual(await uploadVoiceComment(input,storage),uploaded);assert.equal(objects.size,1)
 await assert.rejects(uploadVoiceComment({...input,postId:otherPost.id},storage),/VOICE_UPLOAD_REQUEST_CONFLICT/)
 const bSession=await prisma.mobileAuthSession.create({data:{userId:b.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}})
 const bToken=await createMobileAccessToken(b.id,bSession.id)
 const commentUrl=origin+'/api/posts/'+post.id+'/replies'
 const send=(bearer:string,body:unknown)=>fetch(commentUrl,{method:'POST',headers:{authorization:'Bearer '+bearer,'content-type':'application/json',origin},body:JSON.stringify(body)})
 const forbidden=await send(token,{content:'',voiceResourceId:uploaded.resourceId});assert.equal(forbidden.status,404)
 const [sendOne,sendTwo]=await Promise.all([send(bToken,{content:'',voiceResourceId:uploaded.resourceId}),send(bToken,{content:'',voiceResourceId:uploaded.resourceId}),readOwnVoicePermission(b.id)])
 const firstTwo=[sendOne,sendTwo];assert.deepEqual(firstTwo.map(r=>r.status).sort(),[200,201])
 const first=firstTwo.find(r=>r.status===201)!,racedReplay=firstTwo.find(r=>r.status===200)!
 const created=await first.json();assert.equal((await racedReplay.json()).reply.id,created.reply.id);assert.equal(created.reply.voice.resourceId,uploaded.resourceId);assert.equal(created.reply.content,'')
 const originalReply=await prisma.reply.findUniqueOrThrow({where:{id:created.reply.id}});assert.equal(originalReply.content,'')
 const ledgerAfter=await snapshot(b.id)
 const duplicate=await send(bToken,{content:'',voiceResourceId:uploaded.resourceId});assert.equal(duplicate.status,200,await duplicate.clone().text());assert.equal((await duplicate.json()).reply.id,created.reply.id)
 assert.deepEqual(await snapshot(b.id),ledgerAfter);assert.equal(await prisma.reply.count({where:{postId:post.id}}),1)
 const conflict=await send(bToken,{content:'Different',voiceResourceId:uploaded.resourceId});assert.equal(conflict.status,409)
 const viewed=await fetch(commentUrl,{headers:{authorization:'Bearer '+token}});assert.equal(viewed.status,200);const list=await viewed.json();assert.equal(list.replies[0].voice.resourceId,uploaded.resourceId);assert.equal(JSON.stringify(list).includes('voice-comment/v1/'),false)
 const viewer={id:a.id,role:a.role},otherViewer={id:b.id,role:b.role}
 const voiceBytes=await readVoicePlaybackBytes(uploaded.resourceId,viewer,storage.get);assert.equal(voiceBytes.equals([...objects.values()][0]),true)
 await prisma.post.update({where:{id:post.id},data:{visibility:'PRIVATE'}})
 await assert.rejects(resolveVoicePlayback(uploaded.resourceId,otherViewer),/VOICE_AUDIO_NOT_FOUND/)
 assert.ok(await resolveVoicePlayback(uploaded.resourceId,viewer))
 await prisma.post.update({where:{id:post.id},data:{visibility:'PUBLIC'}})
 await assert.rejects(readVoicePlaybackBytes(uploaded.resourceId,viewer,async key=>{const bytes=await storage.get(key);await prisma.voiceCommentResource.update({where:{id:uploaded.resourceId},data:{publicRevokedAt:new Date()}});return bytes}),/VOICE_AUDIO_NOT_FOUND/)
 console.log('Isolated voice attachment: actual decode, immutable storage readback using fixture storage, real HTTP send/replay/conflict, private post and revocation denial, no duplicate ledger or reply')
 // Moderator chain runs only on the same isolated database and fixture bytes.
 const {submitVoiceReport,decideVoiceReport,readVoiceEvidence,reverseVoiceViolation,releaseVoiceRestriction}=await import('../lib/voice-comment-moderation')
 const reviewer=await seed(date(20),'SUPER_ADMIN'),reviewActor={id:reviewer.id,role:reviewer.role}
 const verify=(actor:{id:string;role:string},caseId:string)=>readVoiceEvidence(actor,caseId,storage.get)
 const voiceIds:string[]=[]
 for(let i=0;i<5;i++){
  const item=await uploadVoiceComment({...input,requestKey:'moderation-'+randomUUID()},storage)
  const response=await send(bToken,{content:i===4?'Valid text alongside voice':'',voiceResourceId:item.resourceId});assert.equal(response.status,201,await response.clone().text())
  voiceIds.push(item.resourceId)
 }
 const cases:string[]=[]
 for(const id of voiceIds){
  await submitVoiceReport(viewer,id,'ABUSE','synthetic QA reason')
  await submitVoiceReport(viewer,id,'SPAM','duplicate is not another reporter')
  await submitVoiceReport({id:young.id,role:young.role},id,'OTHER','second reporter fixture')
  const c=await prisma.voiceReportCase.findUniqueOrThrow({where:{resourceId:id}});assert.equal(c.reportCount,2);assert.equal(await prisma.voiceReport.count({where:{caseId:c.id}}),2);cases.push(c.id)
 }
 const {reconcileVoiceReviewAggregate,flushVoiceNotices}=await import('../lib/voice-comment-worker')
 const {VOICE_REPORT_AGGREGATE_KEY}=await import('../lib/voice-comment-notification-keys')
 assert.equal((await reconcileVoiceReviewAggregate()).pending,5);assert.equal((await reconcileVoiceReviewAggregate()).pending,5)
 const aggregate=await prisma.notification.findUniqueOrThrow({where:{recipientId_key:{recipientId:reviewActor.id,key:VOICE_REPORT_AGGREGATE_KEY}}});assert.equal(aggregate.aggregateCount,5);assert.equal(aggregate.type,'SYSTEM');assert.equal(await prisma.notification.count({where:{recipientId:reviewActor.id,key:VOICE_REPORT_AGGREGATE_KEY}}),1)
 await flushVoiceNotices(new Date(),100);const noticeCount=await prisma.notification.count({where:{key:{startsWith:'voice-notice:'}}});await flushVoiceNotices(new Date(),100);assert.equal(await prisma.notification.count({where:{key:{startsWith:'voice-notice:'}}}),noticeCount)
 await decideVoiceReport(reviewActor,cases[0],'HIDE','temporary QA review',undefined,verify)
 await assert.rejects(resolveVoicePlayback(voiceIds[0],viewer),/VOICE_AUDIO_NOT_FOUND/)
 assert.ok((await verify(reviewActor,cases[0])).length>0)
 assert.equal((await prisma.voicePermissionState.findUniqueOrThrow({where:{userId:b.id}})).effectiveViolationCount,0)
 await decideVoiceReport(reviewActor,cases[0],'DISMISS','not a violation',undefined,verify)
 assert.ok(await resolveVoicePlayback(voiceIds[0],viewer))
 for(let i=1;i<cases.length;i++){
  const c=cases[i],reason='synthetic confirmed '+i,preview=await decideVoiceReport(reviewActor,c,'PREVIEW',reason,undefined,verify)
  assert.ok('previewToken' in preview&&preview.previewToken)
  const results=await Promise.all([decideVoiceReport(reviewActor,c,'CONFIRM',reason,preview.previewToken,verify),decideVoiceReport(reviewActor,c,'CONFIRM',reason,preview.previewToken,verify)])
  assert.ok(results.every(x=>x.status==='CONFIRMED'))
  const state=await prisma.voicePermissionState.findUniqueOrThrow({where:{userId:b.id}})
  assert.equal(state.effectiveViolationCount,i);assert.equal(state.currentSeconds,0);assert.equal(state.penaltyPermanent,i===4)
  assert.equal(await prisma.voiceRestrictionEvent.count({where:{caseId:c,kind:'CONFIRM'}}),1)
  if(i<4)assert.ok(state.penaltyStartsAt&&state.penaltyEndsAt&&state.penaltyEndsAt.getTime()-state.penaltyStartsAt.getTime()>=[1,7,30][i-1]*86400000)
  await assert.rejects(resolveVoicePlayback(voiceIds[i],viewer),/VOICE_AUDIO_NOT_FOUND/)
 }
 assert.equal((await reconcileVoiceReviewAggregate()).pending,0)
 const closedAggregate=await prisma.notification.findUniqueOrThrow({where:{recipientId_key:{recipientId:reviewActor.id,key:VOICE_REPORT_AGGREGATE_KEY}}});assert.equal(closedAggregate.aggregateCount,0);assert.ok(closedAggregate.completedAt)
 await flushVoiceNotices(new Date(),100);const notificationCount=await prisma.notification.count({where:{key:{startsWith:'voice-notice:'}}});await flushVoiceNotices(new Date(),100);assert.equal(await prisma.notification.count({where:{key:{startsWith:'voice-notice:'}}}),notificationCount)
 const mixed=await prisma.voiceCommentResource.findUniqueOrThrow({where:{id:voiceIds[4]},include:{Reply:true}});assert.equal(mixed.Reply?.content,'Valid text alongside voice');assert.equal(mixed.Reply?.moderationStatus,'NORMAL')
 assert.equal((await readOwnVoicePermission(b.id)).seconds,0)
 const reviseReason='synthetic erroneous first decision',reversePreview=await reverseVoiceViolation(reviewActor,cases[1],'PREVIEW',reviseReason)
 assert.ok('previewToken' in reversePreview&&reversePreview.previewToken);const reversed=await reverseVoiceViolation(reviewActor,cases[1],'REVERSE',reviseReason,reversePreview.previewToken);assert.equal(reversed.status,'REVERSED')
 const remaining=await prisma.voicePermissionState.findUniqueOrThrow({where:{userId:b.id}});assert.equal(remaining.effectiveViolationCount,3);assert.equal(remaining.penaltyPermanent,false);assert.ok(remaining.penaltyEndsAt&&remaining.penaltyEndsAt>new Date())
 const releaseKey='release-'+randomUUID()
 assert.equal((await releaseVoiceRestriction(reviewActor,b.id,'RELEASE','synthetic release',releaseKey)).effectiveCount,3)
 assert.equal((await releaseVoiceRestriction(reviewActor,b.id,'RELEASE','synthetic release',releaseKey)).effectiveCount,3)
 const resetKey='reset-'+randomUUID(),resetReason='synthetic counter reset'
 const resetPreview=await releaseVoiceRestriction(reviewActor,b.id,'PREVIEW',resetReason,resetKey)
 assert.ok('previewToken' in resetPreview&&resetPreview.previewToken)
 assert.equal((await releaseVoiceRestriction(reviewActor,b.id,'RESET',resetReason,resetKey,resetPreview.previewToken)).effectiveCount,0)
 assert.equal(await prisma.voiceRestrictionEvent.count({where:{userId:b.id,kind:'CONFIRM'}}),4)
 console.log('Isolated moderation: two reporters each, duplicate report dedupe, temporary hide/dismiss, 24h/7d/30d/permanent, concurrent confirm, mixed text retained, reverse retains other punishment, release/reset audit retained')

 const {cleanupOneVoiceAttempt,cleanupOneVoiceEvidence}=await import('../lib/voice-comment-cleanup')
 const remove=async(key:string)=>{assert.ok(objects.has(key));objects.delete(key)}
 const abandoned=await uploadVoiceComment({...input,requestKey:'expired-'+randomUUID()},storage)
 const staged=await prisma.voiceCommentResource.findUniqueOrThrow({where:{id:abandoned.resourceId}})
 assert.ok(staged.storageKey&&staged.currentAttemptId)
 const expired=new Date(Date.now()-2*86400000)
 await prisma.voiceCommentResource.update({where:{id:staged.id},data:{expiresAt:expired}})
 await prisma.voiceUploadAttempt.update({where:{id:staged.currentAttemptId},data:{leaseExpiresAt:expired}})
 assert.equal(await cleanupOneVoiceAttempt(new Date(),remove),true);assert.equal(objects.has(staged.storageKey),false)
 assert.equal((await prisma.voiceCommentResource.findUniqueOrThrow({where:{id:staged.id}})).state,'EXPIRED')
 const dismissed=await prisma.voiceReportCase.findUniqueOrThrow({where:{id:cases[0]}});assert.ok(dismissed.evidenceStorageKey)
 await prisma.voiceReportCase.update({where:{id:dismissed.id},data:{evidenceExpiresAt:expired}})
 assert.equal(await cleanupOneVoiceEvidence(new Date(),remove),true);assert.equal(objects.has(dismissed.evidenceStorageKey),true)
 assert.ok(await resolveVoicePlayback(voiceIds[0],viewer))
 const revoked=await prisma.voiceReportCase.findUniqueOrThrow({where:{id:cases[4]}});assert.ok(revoked.evidenceStorageKey)
 await prisma.voiceReportCase.update({where:{id:revoked.id},data:{evidenceExpiresAt:expired}})
 assert.equal(await cleanupOneVoiceEvidence(new Date(),remove),true);assert.equal(objects.has(revoked.evidenceStorageKey),false)
 assert.equal((await prisma.voiceCommentResource.findUniqueOrThrow({where:{id:voiceIds[4]}})).state,'PURGED')
 assert.equal(await prisma.voiceRestrictionEvent.count({where:{userId:b.id,kind:'CONFIRM'}}),4)
 console.log('Isolated cleanup: expired upload and expired restricted evidence deleted by exact unique object key; legitimate dismissed-case public audio and historical violation audit retained')

 // Chameleon extends the same real isolated DB and original Reply transaction.
 const {DEFAULT_CHAMELEON_POLICY,CHAMELEON_RATE}=await import('../lib/voice-chameleon-policy')
 const {processChameleonPcm,chameleonWav}=await import('../lib/voice-chameleon-dsp')
 const configRoute=await import('../app/api/admin/voice-comments/chameleon/route')
 const eventRoute=await import('../app/api/voice-comment/chameleon/event/route')
 const statsRoute=await import('../app/api/admin/voice-comments/chameleon/statistics/route')
 const adminPatch=(policy:unknown,expectedVersion:number)=>configRoute.PATCH(new Request(origin+'/api/admin/voice-comments/chameleon',{method:'PATCH',headers:{authorization:'Bearer '+adminToken,'content-type':'application/json',origin},body:JSON.stringify({policy,expectedVersion,reason:'isolated Chameleon QA'})}))
 const chameleonPolicy={...DEFAULT_CHAMELEON_POLICY,enabled:true}
 const activeConfig=await adminPatch(chameleonPolicy,0);assert.equal(activeConfig.status,200,await activeConfig.clone().text())
 const actualConfig=await activeConfig.json();assert.equal(actualConfig.data.policy.enabled,true)
 assert.equal((await adminPatch(chameleonPolicy,0)).status,409)
 assert.equal((await configRoute.GET(new Request(origin+"/api/admin/voice-comments/chameleon",{headers:{authorization:"Bearer "+bToken}}))).status,403)
 const readEffects=async(bearer:string)=>{const r=await fetch(origin+'/api/voice-comment/permission',{headers:{authorization:'Bearer '+bearer}});assert.equal(r.status,200);return (await r.json()).data}
 const firstStage=await readEffects(bToken);assert.equal(firstStage.seconds,15);assert.equal(firstStage.chameleon.effects.filter((e:{unlocked:boolean})=>e.unlocked).length,3)
 const returning=await readEffects(token);assert.equal(returning.historicalMaxSeconds,60);assert.equal(returning.seconds,15);assert.equal(returning.chameleon.effects.filter((e:{unlocked:boolean})=>e.unlocked).length,8)
 const alien=chameleonPolicy.effects.find(e=>e.id==='alien')!
 const event=(bearer:string,body:unknown)=>eventRoute.POST(new Request(origin+"/api/voice-comment/chameleon/event",{method:"POST",headers:{authorization:"Bearer "+bearer,"content-type":"application/json",origin},body:JSON.stringify(body)}))
 const telemetry={requestKey:"chameleon-event-"+randomUUID(),effectId:"alien",effectVersion:2,succeeded:true,processingMs:150}
 assert.equal((await event(bToken,telemetry)).status,403);assert.equal((await event(token,telemetry)).status,200);assert.equal((await event(token,telemetry)).status,200)
 assert.equal((await event(token,{...telemetry,requestKey:"chameleon-event-"+randomUUID(),succeeded:false,processingMs:250})).status,200)
 assert.equal(await prisma.chameleonVoiceProcessingEvent.count(),2)
 const original=Float32Array.from({length:4*CHAMELEON_RATE},(_,i)=>.2*Math.sin(i*2*Math.PI*250/CHAMELEON_RATE))
 const converted=processChameleonPcm(original,alien.params,15),wav=Buffer.from(chameleonWav(converted.pcm))
 const choice={effectId:'alien',effectVersion:2,sourceMs:4000},chameleonInput={...input,ownerId:a.id,requestKey:'chameleon-'+randomUUID(),source:wav,chameleon:choice}
 const savedBefore=objects.size
 await assert.rejects(uploadVoiceComment({...chameleonInput,ownerId:b.id},storage),/CHAMELEON_EFFECT_UNAVAILABLE/)
 await assert.rejects(uploadVoiceComment({...chameleonInput,chameleon:{...choice,effectVersion:1}},storage),/CHAMELEON_EFFECT_UNAVAILABLE/)
 await assert.rejects(uploadVoiceComment({...chameleonInput,chameleon:{...choice,sourceMs:16000}},storage),/CHAMELEON_SOURCE_DURATION_LIMIT/)
 assert.equal(objects.size,savedBefore,'rejections never write private bytes')
 const altered=await uploadVoiceComment(chameleonInput,storage);assert.deepEqual(altered.effect,{id:'alien',version:2,name:'阿怪'});assert.ok(Math.abs(altered.durationMs-4000/1.7)<65)
 assert.deepEqual(await uploadVoiceComment(chameleonInput,storage),altered);assert.equal(objects.size,savedBefore+1)
 assert.equal((await send(bToken,{content:'',voiceResourceId:altered.resourceId})).status,404)
 const chameleonSent=await send(token,{content:'',voiceResourceId:altered.resourceId});assert.equal(chameleonSent.status,201,await chameleonSent.clone().text())
 const chameleonReply=(await chameleonSent.json()).reply;assert.deepEqual(chameleonReply.voice.effect,altered.effect)
 const replayEffect=await send(token,{content:'',voiceResourceId:altered.resourceId});assert.equal(replayEffect.status,200);assert.equal((await replayEffect.json()).reply.id,chameleonReply.id)
 const storedEffect=await prisma.voiceCommentResource.findUniqueOrThrow({where:{id:altered.resourceId}});assert.equal(storedEffect.chameleonEffectName,'阿怪');assert.equal(storedEffect.chameleonSourceMs,4000)
 const notSent=await uploadVoiceComment({...chameleonInput,requestKey:'chameleon-pending-'+randomUUID()},storage)
 const revisedPolicy={...chameleonPolicy,effects:chameleonPolicy.effects.map(e=>e.id==='alien'?{...e,params:{...e.params,speed:1.35}}:e)}
 const updated=await adminPatch(revisedPolicy,actualConfig.data.version);assert.equal(updated.status,200,await updated.clone().text());const updatedConfig=(await updated.json()).data
 assert.equal(updatedConfig.policy.effects.find((e:{id:string})=>e.id==='alien').version,3)
 assert.equal((await send(token,{content:'',voiceResourceId:notSent.resourceId})).status,403,'old unconsumed version cannot publish')
 assert.ok(await resolveVoicePlayback(altered.resourceId,otherViewer),'attached previous version remains accessible')
 const disabled=await adminPatch({...revisedPolicy,enabled:false},updatedConfig.version);assert.equal(disabled.status,200,await disabled.clone().text())
 assert.ok(await resolveVoicePlayback(altered.resourceId,otherViewer),'historic effect is playable after disabling')
 const afterDisable=await send(token,{content:'',voiceResourceId:notSent.resourceId});assert.equal(afterDisable.status,403)
 assert.equal((await readEffects(token)).chameleon.enabled,false)
 await submitVoiceReport(otherViewer,altered.resourceId,'OTHER','isolated Chameleon evidence')
 const effectCase=await prisma.voiceReportCase.findUniqueOrThrow({where:{resourceId:altered.resourceId},include:{Resource:true}});assert.equal(effectCase.Resource.chameleonEffectName,'阿怪');assert.equal(effectCase.Resource.chameleonEffectVersion,2)
 assert.ok((await verify(reviewActor,effectCase.id)).length>0,'only final audio remains reviewable')
 const effectPreview=await decideVoiceReport(reviewActor,effectCase.id,'PREVIEW','synthetic effect confirmation',undefined,verify)
 assert.ok('previewToken' in effectPreview&&effectPreview.previewToken)
 await Promise.all([decideVoiceReport(reviewActor,effectCase.id,'CONFIRM','synthetic effect confirmation',effectPreview.previewToken,verify),decideVoiceReport(reviewActor,effectCase.id,'CONFIRM','synthetic effect confirmation',effectPreview.previewToken,verify)])
 assert.equal(await prisma.voiceRestrictionEvent.count({where:{caseId:effectCase.id,kind:'CONFIRM'}}),1)
 assert.equal((await readOwnVoicePermission(a.id)).seconds,0)
 assert.equal((await prisma.voicePermissionState.findUniqueOrThrow({where:{userId:a.id}})).highestUnlockedSeconds,60)
 const statistics=await statsRoute.GET(new Request(origin+"/api/admin/voice-comments/chameleon/statistics?scope=ALL",{headers:{authorization:"Bearer "+adminToken}}));assert.equal(statistics.status,200,await statistics.clone().text())
 const stats=(await statistics.json());assert.equal(stats.processingMetrics,"CLIENT_REPORTED_NOT_PUBLICATION");assert.equal(stats.data.changed,1);assert.equal(stats.data.changedUsers,1);const alienStats=stats.data.rows.find((r:{id:string})=>r.id==="alien");assert.deepEqual([alienStats.count,alienStats.users,alienStats.reports,alienStats.confirmed,alienStats.clientAttempts,alienStats.clientSuccesses,alienStats.clientFailures,alienStats.clientAverageProcessingMs],[1,1,1,1,2,1,1,200])
 console.log('REAL_CHAMELEON_CONFIG_UNLOCK_UPLOAD_ATTACH_VERSION_EVIDENCE_PENALTY=PASS')
 console.log('Isolated voice permission HTTP: authoritative real growth sources, closed-day provisional recovery, sanction and account-bound validation, no reward writes')
})
