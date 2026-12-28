import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { performance } from 'node:perf_hooks'
import test from 'node:test'

test('isolated first-live voice opening and Beijing midnight: actual mixed HTTP and worker pressure', {
  skip: process.env.VOICE_PERMISSION_MYSQL_QA !== '1', timeout: 240_000,
}, async t => {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.deepEqual([url.protocol,url.hostname,url.port,url.pathname],['mysql:','127.0.0.1','33439','/ecfc_voice_permission_qa'])
  process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(48).toString('hex')
  process.env.JWT_SECRET = randomBytes(48).toString('hex')
  const { prisma } = await import('../lib/prisma')
  const { DEFAULT_VOICE_COMMENT_POLICY } = await import('../lib/voice-comment-config')
  const { inspectPrelaunchVoiceHistory, preparePrelaunchVoiceHistoryBatch, requireVoiceCommentInTransaction } = await import('../lib/voice-comment-permission')
  const { startVoiceCommentWorker, flushVoiceNotices } = await import('../lib/voice-comment-worker')
  const { getTodayTasksForDate } = await import('../lib/growth-tasks/registry')
  const { getBeijingDateKey, shiftBeijingDateKey } = await import('../lib/beijing-time')
  const { createMobileAccessToken } = await import('../lib/mobile-auth')
  const permissionRoute = await import('../app/api/voice-comment/permission/route')
  const configRoute = await import('../app/api/admin/voice-comments/config/route')
  const replyRoute = await import('../app/api/posts/[postId]/replies/route')
  t.after(async () => prisma.$disconnect())
  assert.equal(await prisma.user.count(), 0, 'requires a fresh isolated database')
  const day = shiftBeijingDateKey(getBeijingDateKey(new Date()), 1)
  const launch = new Date(day + 'T23:55:00+08:00')
  const midnight = new Date(shiftBeijingDateKey(day, 1) + 'T00:05:00+08:00')
  const earlier = (n: number) => shiftBeijingDateKey(day, -n)
  const at = (d: string, time = '12:00:00') => new Date(d + 'T' + time + '+08:00')
  const flags = ['VOICE_COMMENT_RUNTIME_ENABLED', 'VOICE_COMMENT_WORKER_ENABLED', 'VOICE_COMMENT_RELEASE_READY', 'VOICE_COMMENT_TRANSCRIPTION_READY']
  for (const flag of flags) process.env[flag] = '0'
  process.env.VOICE_HISTORY_BOOTSTRAP_APPROVED = '1'
  // Only application time is controlled; the database, authentication, HTTP,
  // actual original source facts and the worker are not mocked.
  t.mock.timers.enable({ apis: ['Date'], now: launch })
  t.after(() => t.mock.timers.reset())
  const seed = async (age: number, role: 'USER'|'SUPER_ADMIN' = 'USER') => {
    const name = 'voice-launch-' + randomUUID()
    return prisma.user.create({ data: { createdAt: at(earlier(age)), role, status: 'ACTIVE', username: name,
      usernameNormalized: name, nickname: name, passwordHash: 'fixture-only', email: name + '@example.invalid',
      points: 200, Profile: { create: { displayName: name } } } })
  }
  const checkin = async (userId:string, key:string) => prisma.checkIn.upsert({
    where: { userId_checkinDateKey: {userId,checkinDateKey:key} },
    create: { userId, checkinDateKey:key, checkDate:at(key,'00:00:00'), createdAt:at(key,'11:00:00'), type:'NORMAL', isMakeUp:false }, update:{} })
  const history = async (userId:string) => prisma.checkIn.createMany({ data:Array.from({length:120},(_,i)=>{
    const key = earlier(120-i)
    return {userId, checkinDateKey:key, checkDate:at(key,'00:00:00'), createdAt:at(key,'11:00:00'),
      type:i%11===0?'MAKEUP_ADMIN' as const:'NORMAL' as const,isMakeUp:i%11===0}
  }) })
  const tasks = async (userId:string,key:string) => {
    const eventTime = at(key)
    await checkin(userId,key)
    await prisma.entertainmentDailyDraw.create({data:{userId,dateKey:key,points:7,prescriptionCode:'QA-'+randomUUID(),createdAt:eventTime}})
    for(const task of getTodayTasksForDate(key)){
      const target=task.dailyCap??task.completionThreshold??1
      if(task.code==='DAILY_CHECKIN'||task.code==='DAILY_PRESCRIPTION')continue
      if(task.code==='DAILY_COMMENT'||task.code==='POST_LIKE_ACTIVE'){
        await prisma.pointLog.createMany({ data:Array.from({length:target},(_,i)=>({userId,
          action:task.code==='DAILY_COMMENT'?'COMMENT_POST' as const:'GROWTH_REWARD' as const,points:1,before:i,after:i+1,dateKey:key,createdAt:eventTime,
          growthTaskCode:task.code==='POST_LIKE_ACTIVE'?task.code:null,businessKey:'VOICE-LAUNCH-'+randomUUID()})) })
      } else {
        await prisma.growthTaskCompletion.createMany({ data:Array.from({length:target},()=>({userId,taskCode:task.code,periodKey:key,sourceEventId:'VOICE-LAUNCH-'+randomUUID(),completedAt:eventTime})) })
      }
    }
  }
  const a=await seed(200),b=await seed(200),c=await seed(200),admin=await seed(1,'SUPER_ADMIN')
  await history(a.id); await history(b.id); await history(c.id)
  for(let n=15;n>=1;n--){await tasks(a.id,earlier(n));await tasks(c.id,earlier(n))}
  for(let n=3;n>=1;n--)await tasks(b.id,earlier(n))
  await tasks(c.id,day)
  const others: (typeof a)[]=[]
  for(let i=0;i<20;i++)others.push(await seed(2))
  const users=[a,b,c,admin,...others],protectedIds=[a.id,b.id,c.id]
  const source=async()=>({checkins:await prisma.checkIn.count({where:{userId:{in:protectedIds}}}),
    tasks:await prisma.growthTaskCompletion.count({where:{userId:{in:protectedIds}}}),
    draws:await prisma.entertainmentDailyDraw.count({where:{userId:{in:protectedIds}}}),
    ledger:await prisma.pointLog.count({where:{userId:{in:protectedIds}}}),
    balances:(await prisma.user.findMany({where:{id:{in:protectedIds}},orderBy:{id:'asc'},select:{points:true}})).map(u=>u.points)})
  const initialSource=await source()
  const prepared=await preparePrelaunchVoiceHistoryBatch(50,new Date(launch.getTime()-1))
  assert.deepEqual([prepared.prepared,prepared.missing,prepared.notices,prepared.consistent],[users.length,0,0,true])
  assert.equal((await inspectPrelaunchVoiceHistory()).prepared,users.length)
  const tokens=new Map<string,string>()
  for(const user of users){
    const session=await prisma.mobileAuthSession.create({data:{userId:user.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(midnight.getTime()+3600_000)}})
    tokens.set(user.id,await createMobileAccessToken(user.id,session.id))
  }
  const board=await prisma.board.create({data:{slug:'voice-launch-'+randomUUID(),name:'Isolated voice launch'}})
  const post=await prisma.post.create({data:{authorId:admin.id,boardId:board.id,title:'Launch traffic',content:'Isolated fixture',publishedAt:new Date(launch.getTime()-1000)}})
  let origin=''
  const server=createServer(async(req,res)=>{
    try{
      const headers=new Headers()
      for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
      const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk))
      const request=new Request(origin+req.url,{headers,method:req.method,...(req.method==='POST'||req.method==='PATCH'?{body:Buffer.concat(chunks)}:{})})
      const pathname=new URL(request.url).pathname,params=Promise.resolve({postId:post.id})
      let result:Response
      if(pathname==='/api/voice-comment/permission')result=await permissionRoute.GET(request)
      else if(pathname==='/api/admin/voice-comments/config')result=await configRoute.PATCH(request)
      else if(pathname==='/api/posts/'+post.id+'/replies')result=await (req.method==='POST'?replyRoute.POST:replyRoute.GET)(request,{params})
      else result=new Response(null,{status:404})
      res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()))
    }catch(error){console.error('isolated launch HTTP',error);res.destroy()}
  })
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.closeAllConnections();server.close()})
  const addr=server.address();assert.ok(addr&&typeof addr==='object');origin='http://127.0.0.1:'+addr.port
  const replyPath='/api/posts/'+post.id+'/replies'
  const get=async(userId:string,path:string,body?:unknown,method=body?'POST':'GET')=>{
    const begin=performance.now()
    const r=await fetch(origin+path,{method,headers:{authorization:'Bearer '+tokens.get(userId),'content-type':'application/json',origin},
      ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20_000)})
    const result=await r.json()
    return {status:r.status,body:result,elapsed:performance.now()-begin}
  }
  const p95=(v:number[])=>Math.round([...v].sort((x,y)=>x-y)[Math.ceil(v.length*.95)-1])
  const baseline=await Promise.all(others.slice(0,8).map(u=>get(u.id,replyPath)))
  assert.ok(baseline.every(r=>r.status===200))
  const textBefore=await get(others[0].id,replyPath,{content:'Ordinary text before voice activation.'})
  assert.equal(textBefore.status,201,JSON.stringify(textBefore.body))
  assert.equal((await get(a.id,'/api/voice-comment/permission')).status,404)
  for(const flag of flags.slice(0,3))process.env[flag]='1'
  const activation=await get(admin.id,'/api/admin/voice-comments/config',{enabled:true,expectedVersion:0,reason:'Isolated launch pressure only',policy:DEFAULT_VOICE_COMMENT_POLICY},'PATCH')
  assert.equal(activation.status,200,JSON.stringify(activation.body))
  assert.equal(await prisma.adminAction.count({where:{operationType:'VOICE_COMMENT_CONFIG'}}),1)
  assert.equal((await prisma.voiceCommentConfig.findUniqueOrThrow({where:{id:'VOICE_COMMENT_V1'}})).activatedAt?.getTime(),launch.getTime())
  const burst=async(phase:string,ids:string[],writer:string)=>{
    const stop=startVoiceCommentWorker()
    try{
      const pressure=Promise.all([...ids.map(id=>get(id,'/api/voice-comment/permission')),
        ...others.slice(0,8).map(u=>get(u.id,replyPath)),get(writer,replyPath,{content:'Ordinary text during '+phase+'.'})])
      const db=await prisma.$queryRawUnsafe<{Value:string}[]>("SHOW GLOBAL STATUS LIKE 'Threads_running'")
      const results=await pressure,permissions=results.slice(0,ids.length),list=results.slice(ids.length,ids.length+8),text=results.at(-1)!
      const counts={permissionP95Ms:p95(permissions.map(r=>r.elapsed)),permission503:permissions.filter(r=>r.status===503).length,
        listP95Ms:p95(list.map(r=>r.elapsed)),textMs:Math.round(text.elapsed),threadsRunningSample:Number(db[0]?.Value)}
      console.log(JSON.stringify({phase,baselineListP95Ms:p95(baseline.map(r=>r.elapsed)),...counts}))
      assert.ok(permissions.every(r=>r.status===200),JSON.stringify(permissions.map(r=>({status:r.status,code:r.body?.code}))))
      assert.ok(list.every(r=>r.status===200));assert.equal(text.status,201,JSON.stringify(text.body))
      assert.ok(counts.permissionP95Ms<10_000&&counts.listP95Ms<10_000&&counts.textMs<10_000,'bounded isolated first-live pressure')
      return permissions.map(r=>r.body.data)
    }finally{await stop()}
  }
  // Start with first-time requests; the repeated tabs and worker exercise the
  // same-user transaction before any successful activation reconciliation.
  const opened=await burst('opening',[...users.map(u=>u.id),a.id,a.id,a.id],others[1].id)
  assert.deepEqual(opened.slice(0,4).map(v=>v.seconds),[60,15,60,60])
  assert.ok(opened.slice(-3).every(v=>v.seconds===60&&v.advancedActive))
  assert.deepEqual([opened[1].advancedEverEarned,opened[1].unrepairedDays],[false,0])
  assert.equal(await prisma.voiceNoticeOutbox.count({where:{recipientId:a.id,eventType:'VOICE_PERMISSION_UNLOCKED'}}),1)
  assert.equal((await prisma.$transaction(tx=>requireVoiceCommentInTransaction(tx,a.id,45_000,{nested:false,hasText:false}))).seconds,60)
  t.mock.timers.setTime(midnight.getTime())
  const closed=await burst('midnight',[...users.map(u=>u.id),a.id,a.id,c.id],others[2].id)
  assert.deepEqual([closed[0].seconds,closed[0].unrepairedDays,closed[0].recoveryRequired,closed[0].historicalMaxSeconds],[15,1,3,60])
  assert.deepEqual([closed[1].seconds,closed[1].advancedEverEarned,closed[1].unrepairedDays],[15,false,0])
  assert.deepEqual([closed[2].seconds,closed[2].advancedActive,closed[2].unrepairedDays],[60,true,0])
  await assert.rejects(prisma.$transaction(tx=>requireVoiceCommentInTransaction(tx,a.id,15_001,{nested:false,hasText:false})),/VOICE_COMMENT_DURATION_LIMIT/)
  assert.equal((await prisma.$transaction(tx=>requireVoiceCommentInTransaction(tx,a.id,15_000,{nested:true,hasText:true}))).seconds,15)
  const ids=users.map(u=>u.id)
  const [oldest,stale,pending,oldestNotice]=await Promise.all([
    prisma.voicePermissionState.findFirst({where:{userId:{in:ids}},orderBy:{lastProcessedDay:'asc'},select:{lastProcessedDay:true}}),
    prisma.voicePermissionState.count({where:{userId:{in:ids},OR:[{lastProcessedDay:null},{lastProcessedDay:{lt:day}}]}}),
    prisma.voiceNoticeOutbox.count({where:{processedAt:null}}),
    prisma.voiceNoticeOutbox.findFirst({where:{processedAt:null},orderBy:{nextAttemptAt:'asc'},select:{nextAttemptAt:true}})])
  console.log(JSON.stringify({phase:'reconcile',oldestCursor:oldest?.lastProcessedDay,stale,pending,oldestNoticeAgeMs:oldestNotice?Math.max(0,midnight.getTime()-oldestNotice.nextAttemptAt.getTime()):0}))
  assert.equal(stale,0)
  await flushVoiceNotices(new Date(),100)
  assert.equal(await prisma.voiceNoticeOutbox.count({where:{processedAt:null}}),0)
  const notices=await prisma.voiceNoticeOutbox.findMany({select:{id:true,recipientId:true,eventType:true,processedAt:true}})
  assert.ok(notices.every(n=>n.processedAt))
  assert.equal(notices.filter(n=>n.recipientId===a.id&&n.eventType==='VOICE_PERMISSION_DOWNGRADED').length,1)
  assert.equal(notices.filter(n=>n.recipientId===b.id&&n.eventType==='VOICE_PERMISSION_DOWNGRADED').length,0)
  assert.equal(notices.filter(n=>n.recipientId===c.id&&n.eventType==='VOICE_PERMISSION_DOWNGRADED').length,0)
  for(const notice of notices)assert.equal(await prisma.notification.count({where:{recipientId:notice.recipientId,key:'voice-notice:'+notice.id}}),1)
  assert.equal(await prisma.reply.count({where:{postId:post.id}}),3)
  assert.deepEqual(await source(),initialSource,'voice opening does not alter original check-in, task or balance of protected subjects')
})
