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
 const {readOwnVoicePermission,requireVoiceCommentInTransaction}=await import('../lib/voice-comment-permission')
 const {getTodayTasksForDate}=await import('../lib/growth-tasks/registry')
 const {completedGrowthTaskDates}=await import('../lib/growth-tasks/service')
 const {getShanghaiWeekKey}=await import('../lib/community-rewards')
 const {createMobileAccessToken}=await import('../lib/mobile-auth')
 const route=await import('../app/api/voice-comment/permission/route')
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
 await prisma.voiceCommentConfig.create({data:{id:'VOICE_COMMENT_V1',enabled:true,activatedAt:activation,policy:JSON.parse(JSON.stringify(DEFAULT_VOICE_COMMENT_POLICY))}})
 const snapshot=async(userId:string)=>({balance:(await prisma.user.findUniqueOrThrow({where:{id:userId}})).points,checkin:await prisma.checkIn.count({where:{userId}}),growth:await prisma.growthTaskCompletion.count({where:{userId}}),ledger:await prisma.pointLog.count({where:{userId}}),draws:await prisma.entertainmentDailyDraw.count({where:{userId}})})
 const before=await snapshot(a.id)
 assert.equal((await readOwnVoicePermission(a.id,date(20))).enabled,false,'dark default')
 process.env.VOICE_COMMENT_RUNTIME_ENABLED='1'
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
 const session=await prisma.mobileAuthSession.create({data:{userId:a.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}})
 const token=await createMobileAccessToken(a.id,session.id)
 let origin=''
 const server=createServer(async(req,res)=>{try{const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v);const response=await route.GET(new Request(origin+req.url,{headers}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()))}catch(e){console.error('isolated voice HTTP handler',e);res.destroy()}})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()})
 const addr=server.address();assert.ok(addr&&typeof addr==='object');origin='http://127.0.0.1:'+addr.port
 const bad=await fetch(origin+'/api/voice-comment/permission',{headers:{authorization:'Bearer invalid'}});assert.equal(bad.status,401)
 const own=await fetch(origin+'/api/voice-comment/permission?userId='+b.id,{headers:{authorization:'Bearer '+token}});assert.equal(own.status,200);assert.match(own.headers.get('cache-control')||'',/no-store/);assert.equal((await own.json()).data.historicalLongestCheckin>=120,true)
 console.log('Isolated voice permission HTTP: authoritative real growth sources, closed-day provisional recovery, sanction and account-bound validation, no reward writes')
})
