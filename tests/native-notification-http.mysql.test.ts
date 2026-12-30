import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

test('real isolated Next HTTP: native notification summary and clear preserve accounts, review aggregate, version and system broadcasts',{
  skip:process.env.NATIVE_NOTIFICATION_HTTP_QA!=='1',timeout:180000,
},async()=>{
  const database=process.env.DATABASE_URL!
  const url=new URL(database)
  assert.equal(url.protocol,'mysql:');assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'33393');assert.equal(url.pathname,'/ecfc_native_notification_qa')
  assert.equal(process.env.POST_REVIEW_AGGREGATE_RECORD_EVENTS,'true');assert.equal(process.env.POST_REVIEW_AGGREGATE_ENABLED,'true')
  const db=new PrismaClient({datasourceUrl:database})
  const {authCookieName,createSessionToken,getCurrentUserById}=await import('../lib/auth')
  const {getMobileUserById,issueMobileSession,createMobileAccessToken,verifyMobileAccessToken,revokeMobileSession}=await import('../lib/mobile-auth')
  const {prisma}=await import('../lib/prisma')
  const q=await import('../lib/post-review-aggregate')
  const {getUnreadSummary}=await import('../lib/notifications')
  const origin='http://127.0.0.1:32222'
  const base='/api/notifications',summaryPath=base+'/unread-summary'
  const tag=randomUUID().replaceAll('-','')
  const mk=async(label:string,role:'ADMIN'|'USER')=>db.user.create({data:{username:tag+label,usernameNormalized:tag+label,nickname:label,passwordHash:'fixture-only',role,Profile:{create:{displayName:label}}}})
  const [owner,peer]=await Promise.all([mk('reviewer','ADMIN'),mk('normal','USER')])
  await db.adminPermission.createMany({data:[{userId:owner.id,permissionKey:'post_manage',enabled:true},{userId:owner.id,permissionKey:'music_manage',enabled:true}]})
  const board=await db.board.create({data:{name:tag,slug:tag}})
  const post=await prisma.$transaction(async tx=>{
    const row=await tx.post.create({data:{title:'fixture',content:'fixture',authorId:peer.id,boardId:board.id,moderationStatus:'PENDING'}})
    await q.recordPostReviewTransition(tx,row.id,false)
    return row
  })
  const legacy=await db.notification.create({data:{recipientId:owner.id,type:'REVIEW',title:'legacy',key:'post-review:'+post.id,link:'/admin/review?type=post&targetId='+post.id}})
  const [ownNotice,otherReview,peerOlder,peerNewer]=await Promise.all([
    db.notification.create({data:{recipientId:owner.id,type:'SYSTEM',title:'owned ordinary'}}),
    db.notification.create({data:{recipientId:owner.id,type:'REVIEW',title:'other review',key:'concert-review:fixture',link:'/admin/review?type=concert'}}),
    db.notification.create({data:{recipientId:peer.id,type:'SYSTEM',title:'older unread',createdAt:new Date(Date.now()-60000)}}),
    db.notification.create({data:{recipientId:peer.id,type:'SYSTEM',title:'newer read',createdAt:new Date(Date.now()-30000),isRead:true,readAt:new Date()}}),
  ])
  // Exercise real SQL NULL semantics with both ordinary and classified rows.
  const [peerAdmin,peerActivity,peerBirthday,peerDuel,peerGreeting,peerFeedback,peerRestricted,peerRestrictedNoKey]=await Promise.all([
    db.notification.create({data:{recipientId:peer.id,type:'ADMIN',title:'ordinary admin result',link:'/posts/fixture'}}),
    db.notification.create({data:{recipientId:peer.id,type:'ACTIVITY',title:'linkless activity'}}),
    db.notification.create({data:{recipientId:peer.id,type:'BIRTHDAY_GREETING',title:'linkless birthday'}}),
    db.notification.create({data:{recipientId:peer.id,type:'ACTIVITY',title:'duel application',link:'/games/guess-song/duel/fixture'}}),
    db.notification.create({data:{recipientId:peer.id,type:'BIRTHDAY_GREETING',title:'birthday application',link:'/user/1234'}}),
    db.notification.create({data:{recipientId:peer.id,type:'ADMIN',title:'legacy feedback',key:'feedback-new:'+tag}}),
    db.notification.create({data:{recipientId:peer.id,type:'ADMIN',title:'restricted review',key:'concert-review:'+tag,link:'/admin/music/concerts/contributions'}}),
    db.notification.create({data:{recipientId:peer.id,type:'ADMIN',title:'restricted keyless review',link:'/admin/music/concerts/contributions?submission='+tag}}),
  ])
  const [broadcast,update]=await Promise.all([
    db.systemNotification.create({data:{createdById:owner.id,title:'fixture broadcast',content:'fixture',type:'SYSTEM'}}),
    db.systemNotification.create({data:{createdById:owner.id,title:'fixture version',content:'fixture',type:'UPDATE'}}),
  ])
  const drain=async()=>{for(let i=0;i<8;i++){const r=await q.reconcilePostReviewAggregate();if(r.processed<32)return}throw Error('fixture projection did not drain')}
  await drain()
  const aggregate=await db.notification.findUniqueOrThrow({where:{recipientId_key:{recipientId:owner.id,key:q.POST_REVIEW_AGGREGATE_KEY}}})
  const authCookie=async(userId:string)=>{const user=await getCurrentUserById(userId);assert.ok(user);return authCookieName+'='+await createSessionToken(user)}
  const mobile=async(userId:string)=>{const user=await getMobileUserById(userId);assert.ok(user);return issueMobileSession(user)}
  const [ownerCookie,peerCookie,ownerSession,peerSession]=await Promise.all([authCookie(owner.id),authCookie(peer.id),mobile(owner.id),mobile(peer.id)])
  const bearer=(token:string)=>({Authorization:'Bearer '+token})
  const cookie=(value:string)=>({Cookie:value})
  const ah=bearer(ownerSession.accessToken),bh=bearer(peerSession.accessToken)
  const call=(path:string,method='GET',headers:Record<string,string>={},data?:unknown)=>fetch(origin+path,{method,headers:{'Content-Type':'application/json',...headers},...(data!==undefined?{body:JSON.stringify(data)}:{})})
  const assertPrivate=(response:Response)=>{
    assert.match(response.headers.get('cache-control')||'',/private.*no-store/)
    assert.match(response.headers.get('vary')||'',/Cookie/i)
    assert.match(response.headers.get('vary')||'',/Authorization/i)
  }
  const json=async(path:string,headers:Record<string,string>)=>{const r=await call(path,'GET',headers);assert.equal(r.status,200,await r.clone().text());assertPrivate(r);return r.json()}
  const clear=(headers:Record<string,string>,body:unknown)=>call(base,'DELETE',headers,body)
  try{
    assert.equal((await call(summaryPath)).status,401)
    assert.equal((await clear({}, {all:true})).status,401)
    const original=await json(summaryPath,ah),originalCookie=await json(summaryPath,cookie(ownerCookie)),other=await json(summaryPath,bh)
    assert.deepEqual(original,originalCookie)
    assert.deepEqual(original,await getUnreadSummary(owner.id,true))
    assert.deepEqual(other,await getUnreadSummary(peer.id,false))
    assert.equal(original.pendingPostCount,1);assert.equal(original.review,2)
    assert.equal(other.pendingPostCount,undefined);assert.equal(other.review,0)
    for(const value of [original,other]){
      assert.equal(value.notifications,value.total)
      assert.equal(value.total,value.system+value.replies+value.likes+value.friendRequests+value.feedback+value.review)
      assert.equal(value.directMessages,0)
    }
    const summaryResponse=await call(summaryPath,'GET',ah)
    assert.match(summaryResponse.headers.get('vary')||'',/Authorization/i)
    assert.deepEqual(await json(summaryPath,{...bh,...cookie(ownerCookie)}),other,'Bearer never borrows a Cookie principal')
    assert.deepEqual(await json(summaryPath,cookie(peerCookie)),other)
    assert.equal((await json(base+'/unread-count',ah)).count,original.total)
    assert.equal((await json(base+'/unread-count',bh)).count,other.total)
    const reviewPage=await json(base+'?category=review&order=time&pageSize=20',ah)
    assert.equal(reviewPage.total,2);assert.equal(reviewPage.totalPages,1)
    const row=reviewPage.items.find((n:{postReviewAggregate?:boolean})=>n.postReviewAggregate)
    assert.ok(row);assert.equal(row.id,aggregate.id);assert.equal(row.pendingPostCount,1);assert.equal(row.targetUrl,'/admin/review?type=post')
    assert.equal(await db.notification.count({where:{id:legacy.id,completedAt:null}}),1)
    assert.equal((await call(base+'?category=review&order=time','GET',bh)).status,403)
    const timePage=await json(base+'?category=system&order=time&pageSize=20',bh)
    const newerIndex=timePage.items.findIndex((x:{id:string})=>x.id===peerNewer.id),olderIndex=timePage.items.findIndex((x:{id:string})=>x.id===peerOlder.id)
    assert.ok(newerIndex>=0&&olderIndex>=0&&newerIndex<olderIndex)
    assert.ok(timePage.items.some((x:{id:string})=>x.id===peerOlder.id))
    assert.equal(timePage.items.some((x:{id:string})=>x.id===ownNotice.id),false)
    assert.equal(timePage.total,timePage.items.length)
    assert.equal(timePage.total,6)
    const expectedIds=[peerNewer.id,peerOlder.id,peerAdmin.id,peerActivity.id,peerBirthday.id,broadcast.id].sort()
    assert.deepEqual(timePage.items.map((x:{id:string})=>x.id).sort(),expectedIds)
    assert.equal(timePage.unreadCount,5)
    assert.equal(other.system,timePage.unreadCount)
    for(const headers of [bh,cookie(peerCookie)]){
      const pages=await Promise.all([1,2,3].map(page=>json(base+'?category=system&order=time&pageSize=2&page='+page,headers)))
      assert.ok(pages.every(p=>p.total===6&&p.totalPages===3&&p.items.length===2&&p.unreadCount===5))
      assert.deepEqual(pages.flatMap(p=>p.items.map((x:{id:string})=>x.id)).sort(),expectedIds)
      const unread=await json(base+'?category=system&unread=1&pageSize=20',headers)
      assert.equal(unread.total,5);assert.equal(unread.items.length,5);assert.equal(unread.items.some((x:{id:string})=>x.id===peerNewer.id),false)
      const all=await json(base+'?category=all&pageSize=20',headers)
      assert.equal(all.total,all.items.length);assert.equal(all.items.some((x:{id:string})=>x.id===peerRestricted.id||x.id===peerRestrictedNoKey.id),false)
      for(const [category,ids] of [['application',[peerDuel.id,peerGreeting.id]],['feedback',[peerFeedback.id]]] as const){
        const result=await json(base+'?category='+category+'&pageSize=20',headers)
        assert.equal(result.total,ids.length);assert.deepEqual(result.items.map((x:{id:string})=>x.id).sort(),[...ids].sort())
      }
    }
    const ownerSystem=await json(base+'?category=system&pageSize=20',ah)
    assert.deepEqual(ownerSystem.items.map((x:{id:string})=>x.id).sort(),[ownNotice.id,broadcast.id].sort())
    assert.equal(ownerSystem.total,2);assert.equal(ownerSystem.unreadCount,2);assert.equal(original.system,2)
    assert.deepEqual(await json(base+'?category=system&pageSize=20',cookie(ownerCookie)),ownerSystem)
    const invalid=[bearer('invalid-token'),bearer('invalid-token'),bearer(await createMobileAccessToken(owner.id,randomUUID()))]
    invalid[1]={...invalid[1],...cookie(ownerCookie)}
    const ownerClaims=await verifyMobileAccessToken(ownerSession.accessToken);assert.ok(ownerClaims)
    const forged=await createMobileAccessToken(peer.id,ownerClaims.sessionId)
    const expired=await createMobileAccessToken(owner.id,ownerClaims.sessionId,new Date(Date.now()-3600000))
    const revokedSession=await mobile(owner.id),revokedClaims=await verifyMobileAccessToken(revokedSession.accessToken);assert.ok(revokedClaims)
    await revokeMobileSession({sessionId:revokedClaims.sessionId})
    invalid.push(bearer(forged),bearer(expired),bearer(revokedSession.accessToken))
    for(const headers of invalid){
      assert.equal((await call(summaryPath,'GET',headers)).status,401)
      assert.equal((await clear(headers,{all:true})).status,401)
    }
    for(const [path,method] of [[summaryPath,'DELETE'],[summaryPath,'POST'],[summaryPath,'PATCH'],[summaryPath+'/wrong','GET'],[base+'/wrong','DELETE'],[base,'POST']]){
      assert.equal((await call(path,method,bh)).status,401)
    }
    for(const headers of [ah,cookie(ownerCookie)]){
      const hostile=await clear({...headers,Origin:'https://evil.invalid','Sec-Fetch-Site':'cross-site'},{all:true})
      assert.equal(hostile.status,403)
    }
    assert.equal(await db.notification.count({where:{id:ownNotice.id,recipientId:owner.id}}),1)
    // Cross-account and protected IDs are ignored; invalid clear intent never deletes.
    for(const body of [{},{all:true,ids:[ownNotice.id]},{ids:[' ']},{ids:[]}]){
      const r=await clear(ah,body);assert.equal(r.status,400);assert.equal((await r.json()).code,'EXPLICIT_CLEAR_INTENT_REQUIRED')
    }
    const foreign=await clear(bh,{ids:[ownNotice.id,aggregate.id,legacy.id,broadcast.id]});assert.equal(foreign.status,200);assert.equal((await foreign.json()).deleted,0)
    const protectedClear=await clear(ah,{ids:[aggregate.id,legacy.id,broadcast.id]});assert.equal(protectedClear.status,200);assert.equal((await protectedClear.json()).deleted,0)
    const selected=await clear(ah,{ids:[ownNotice.id,peerOlder.id]});assert.equal(selected.status,200);assertPrivate(selected);const selectedBody=await selected.json();assert.equal(selectedBody.deleted,1)
    assert.equal(selectedBody.preservedPostReviewAggregate,true)
    assert.equal(await db.notification.count({where:{id:peerOlder.id,recipientId:peer.id}}),1)
    assert.equal(selectedBody.unreadCount,original.total-1)
    assert.equal((await json(summaryPath,ah)).total,selectedBody.unreadCount)
    // A same-count queue replacement creates a new version; the old read must fail.
    await new Promise(r=>setTimeout(r,30))
    await prisma.$transaction(async tx=>{
      const before=await q.lockPostReviewMembership(tx,post.id)
      await tx.post.update({where:{id:post.id},data:{moderationStatus:'APPROVED'}})
      await q.recordPostReviewTransition(tx,post.id,before)
      const replacement=await tx.post.create({data:{title:'replacement',content:'fixture',authorId:peer.id,boardId:board.id,moderationStatus:'PENDING'}})
      await q.recordPostReviewTransition(tx,replacement.id,false)
    })
    await drain()
    const updated=await db.notification.findUniqueOrThrow({where:{id:aggregate.id}})
    assert.equal(updated.aggregateCount,1);assert.ok(updated.createdAt>aggregate.createdAt);assert.equal(updated.readAt,null)
    const readPath=base+'/'+aggregate.id+'/read'
    const stale=await call(readPath,'POST',ah,{source:'personal',createdAt:aggregate.createdAt.toISOString()})
    assert.equal(stale.status,404)
    assert.equal((await db.notification.findUniqueOrThrow({where:{id:aggregate.id}})).readAt,null)
    const marked=await call(readPath,'POST',ah,{source:'personal',createdAt:updated.createdAt.toISOString()})
    assert.equal(marked.status,200)
    assertPrivate(marked)
    assert.ok((await marked.json()).readAt)
    const readAfter=await json(summaryPath,ah);assert.equal(readAfter.review,1);assert.equal(readAfter.pendingPostCount,1)
    const all=await clear(ah,{all:true});assert.equal(all.status,200);assertPrivate(all);const allBody=await all.json()
    assert.equal(allBody.clearedAll,true);assert.equal(allBody.preservedPostReviewAggregate,true)
    assert.equal(allBody.unreadCount,(await json(summaryPath,ah)).total)
    assert.equal(await db.notification.count({where:{id:aggregate.id,recipientId:owner.id}}),1)
    assert.equal(await db.notification.count({where:{id:legacy.id,recipientId:owner.id}}),1)
    assert.equal(await db.notification.count({where:{id:otherReview.id}}),0)
    assert.equal(await db.systemNotification.count({where:{id:{in:[broadcast.id,update.id]}}}),2)
    assert.equal(await db.systemNotificationRead.count({where:{notificationId:broadcast.id,userId:owner.id}}),1)
    assert.equal(await db.systemNotificationRead.count({where:{notificationId:update.id,userId:owner.id}}),0)
    assert.equal(await db.systemNotificationRead.count({where:{notificationId:{in:[broadcast.id,update.id]},userId:peer.id}}),0)
    assert.deepEqual(await json(summaryPath,bh),other)
    // Older unread rows must precede newer read rows across actual DB pagination.
    const rankUser=await mk('rank','USER')
    const rankCookie=cookie(await authCookie(rankUser.id))
    const now=Date.now()
    const rankedUnread=Array.from({length:65},(_,i)=>({recipientId:rankUser.id,type:'SYSTEM' as const,title:tag+'-rank-unread-'+i,createdAt:new Date(now-120000-i*1000)}))
    const rankedRead=Array.from({length:22},(_,i)=>({recipientId:rankUser.id,type:'SYSTEM' as const,title:tag+'-rank-read-'+i,createdAt:new Date(now-1000-i*10),readAt:new Date(now),isRead:true}))
    await db.notification.createMany({data:[...rankedUnread,...rankedRead]})
    const systemRank=await db.systemNotification.create({data:{createdById:owner.id,title:tag+'-rank-broadcast',content:'fixture',type:'SYSTEM',publishAt:new Date(now-90000)}})
    const loadRank=async(page:number)=>json(base+'?category=system&pageSize=20&page='+page,rankCookie)
    const first=await loadRank(1)
    const beforeRank=(await Promise.all(Array.from({length:first.totalPages},(_,i)=>loadRank(i+1)))).flatMap(p=>p.items)
    assert.equal(new Set(beforeRank.map((x:{source:string,id:string})=>x.source+':'+x.id)).size,first.total)
    assert.ok(beforeRank.some((x:{id:string})=>x.id===systemRank.id))
    const firstRead=beforeRank.findIndex((x:{readAt:unknown})=>Boolean(x.readAt))
    assert.ok(firstRead>=65)
    assert.ok(beforeRank.slice(0,firstRead).every((x:{readAt:unknown})=>!x.readAt))
    assert.ok(beforeRank.slice(firstRead).every((x:{readAt:unknown})=>Boolean(x.readAt)))
    const ssr=await call('/notifications?category=system','GET',rankCookie)
    assert.equal(ssr.status,200)
    const markup=await ssr.text()
    const expectedTitles=first.items.map((row:{title:string})=>row.title)
    const titleAt=expectedTitles.map((title:string)=>markup.indexOf(title))
    assert.ok(titleAt.every((position:number,index:number)=>position>=0&&(index===0||position>titleAt[index-1])),'SSR uses the same unread-first page rank')
    const moved=first.items.find((x:{title:string})=>x.title===rankedUnread[0].title);assert.ok(moved)
    const foreignRead=await call(base+'/'+moved.id+'/read','POST',bh,{source:'personal',createdAt:moved.createdAt})
    assert.equal(foreignRead.status,404)
    assert.equal((await loadRank(1)).unreadCount,first.unreadCount)
    const ok=await call(base+'/'+moved.id+'/read','POST',rankCookie,{source:'personal',createdAt:moved.createdAt})
    assert.equal(ok.status,200)
    const fresh=await loadRank(1)
    assert.equal(fresh.unreadCount,first.unreadCount-1)
    assert.equal(fresh.items.length,20)
    assert.ok(!fresh.items.some((x:{id:string})=>x.id===moved.id))
    const afterRank=(await Promise.all(Array.from({length:fresh.totalPages},(_,i)=>loadRank(i+1)))).flatMap(p=>p.items)
    assert.equal(new Set(afterRank.map((x:{source:string,id:string})=>x.source+':'+x.id)).size,fresh.total)
    assert.ok(afterRank.findIndex((x:{id:string})=>x.id===moved.id)>=60)
    assert.deepEqual(afterRank.map((x:{id:string})=>x.id).sort(),beforeRank.map((x:{id:string})=>x.id).sort())
    const timeRank=await json(base+'?category=system&pageSize=20&order=time',rankCookie)
    assert.ok(timeRank.items.some((x:{readAt:unknown})=>Boolean(x.readAt)),'legacy time order remains available')
    console.log('WEB_UNREAD_FIRST_REAL_HTTP_MYSQL_PASS')
    console.log('NATIVE_NOTIFICATION_REAL_HTTP_MYSQL_PASS')
  }finally{await Promise.all([db.$disconnect(),prisma.$disconnect()])}
})

test('real HTTP: historical review notifications follow individual current permission and never leak to other categories or mutation routes',{
  skip:process.env.NATIVE_NOTIFICATION_HTTP_QA!=='1',timeout:180000,
},async()=>{
  const database=process.env.DATABASE_URL!
  const url=new URL(database)
  assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'33393');assert.equal(url.pathname,'/ecfc_native_notification_qa')
  const db=new PrismaClient({datasourceUrl:database})
  const {authCookieName,createSessionToken,getCurrentUserById}=await import('../lib/auth')
  const {getMobileUserById,issueMobileSession}=await import('../lib/mobile-auth')
  const {loadRealtimeUnreadSummary}=await import('../lib/realtime')
  const {prisma}=await import('../lib/prisma')
  const tag=randomUUID().replaceAll('-','')
  const mk=(label:string)=>db.user.create({data:{username:tag+label,usernameNormalized:tag+label,nickname:label,passwordHash:'fixture-only',role:'ADMIN',Profile:{create:{displayName:label}}}})
  const [post,other]=await Promise.all([mk('post'),mk('other')])
  await db.adminPermission.createMany({data:[
    {userId:post.id,permissionKey:'post_manage',enabled:true},
    ...['studio_manage','music_manage','avatar_frame_manage','voice_review'].map(permissionKey=>({userId:other.id,permissionKey,enabled:true})),
  ]})
  const auth=async(id:string)=>{
    const user=await getCurrentUserById(id),mobile=await getMobileUserById(id);assert.ok(user&&mobile)
    return [{Cookie:authCookieName+'='+await createSessionToken(user)},{Authorization:'Bearer '+(await issueMobileSession(mobile)).accessToken}] as Record<string,string>[]
  }
  const [ph,oh]=await Promise.all([auth(post.id),auth(other.id)])
  const base='http://127.0.0.1:32222/api/notifications'
  const call=(headers:Record<string,string>,path='',method='GET',body?:unknown)=>fetch(base+path,{method,headers:{...headers,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const get=async(headers:Record<string,string>,path:string)=>{const r=await call(headers,path);assert.equal(r.status,200,await r.clone().text());return r.json()}
  const seed=async(recipientId:string)=>{
    const definitions=[
      {type:'REVIEW',key:'salon-review:'+tag,link:'/admin/review?type=salon&targetId='+tag},
      {type:'REVIEW',key:'creator-review:'+tag,link:'/admin/review?type=creation&targetId='+tag},
      {type:'ADMIN',key:'concert-review:'+tag,link:'/admin/music/concerts/contributions?submission='+tag},
      {type:'REVIEW',key:'avatar-frame-review:'+tag,link:'/admin/review?type=creation&targetId='+tag},
      {type:'REVIEW',key:'sticker-pack-review:'+tag,link:'/admin/review?type=sticker&targetId='+tag},
      {type:'REVIEW',key:'today-review:'+tag,link:'/admin/review?type=today&targetId='+tag},
      {type:'REVIEW',key:'unknown-review:'+tag,link:'/admin/review'},
      {type:'REVIEW',key:'concert-review:wrong:'+tag,link:'/admin/review?type=salon&targetId='+tag},
      {type:'ADMIN',key:'creator-review:legacy:'+tag,link:'/admin/studio?projectId='+tag},
      {type:'SYSTEM',key:'voice-report-aggregate:v1',link:'/admin/voice-comments/reports?status=PENDING'},
      {type:'SYSTEM',key:'frame-review:'+tag+':approved',link:'/market/avatar-frames/'+tag},
      {type:'ADMIN',key:'studio-review:'+tag+':APPROVED',link:'/studio/project/'+tag},
      {type:'ADMIN',key:'sticker-pack-review:'+tag+':approved',link:'/profile/stickers'},
      {type:'ADMIN',key:null,link:'/admin/music/concerts/contributions?submission='+tag},
      {type:'ADMIN',key:null,link:'/admin/studio?projectId='+tag},
      {type:'REVIEW',key:'concert-review:reordered:'+tag,link:'/admin/review?targetId='+tag+'&type=concert'},
      {type:'ADMIN',key:null,link:'/admin/studio'},
      {type:'ADMIN',key:null,link:'/admin/review?type=concert&targetId='+tag},
    ] as const
    return Promise.all(definitions.map((definition,i)=>db.notification.create({data:{...definition,recipientId,title:'permission fixture '+i,content:'fixture confidential '+i}})))
  }
  const [pRows,oRows]=await Promise.all([seed(post.id),seed(other.id)])
  const ids=(rows:typeof pRows,indexes:number[])=>indexes.map(i=>rows[i].id).sort()
  async function verify(headers:Record<string,string>,rows:typeof pRows,reviewIndexes:number[],systemIndexes:number[],accountId:string){
    const page=await get(headers,'?category=all&order=time&pageSize=50')
    const review=await get(headers,'?category=review&order=time&pageSize=50')
    const system=await get(headers,'?category=system&order=time&pageSize=50')
    const summary=await get(headers,'/unread-summary')
    const expected=ids(rows,[...reviewIndexes,...systemIndexes])
    assert.deepEqual(page.items.filter((n:{id:string})=>rows.some(r=>r.id===n.id)).map((n:{id:string})=>n.id).sort(),expected)
    assert.deepEqual(review.items.filter((n:{id:string})=>rows.some(r=>r.id===n.id)).map((n:{id:string})=>n.id).sort(),ids(rows,reviewIndexes))
    assert.deepEqual(system.items.filter((n:{id:string})=>rows.some(r=>r.id===n.id)).map((n:{id:string})=>n.id).sort(),ids(rows,systemIndexes))
    assert.equal(page.total,page.items.length);assert.equal(review.total,review.items.length);assert.equal(review.unreadCount,summary.review);assert.equal(system.unreadCount,summary.system)
    assert.deepEqual(summary,await loadRealtimeUnreadSummary(accountId))
    assert.equal((await get(headers,'/unread-count')).count,summary.total)
    for(const row of rows.filter(r=>!expected.includes(r.id))){
      assert.equal(page.items.some((n:{id:string})=>n.id===row.id),false)
      assert.equal((await call(headers,'/'+row.id+'/read','POST',{source:'personal',createdAt:row.createdAt.toISOString()})).status,404)
    }
  }
  try {
    await verify(ph[0],pRows,[0],[10,11,12,16],post.id)
    await verify(oh[1],oRows,[1,2,3,8,13,15,17],[9,10,11,12,16],other.id)
    assert.equal((await call(ph[1],'/'+oRows[1].id+'/read','POST',{source:'personal',createdAt:oRows[1].createdAt.toISOString()})).status,404)
    // Revoke studio/music/voice while frame permission remains; no relogin,
    // cache invalidation, worker drain, deletion or bulk read required.
    await db.adminPermission.updateMany({where:{userId:other.id,permissionKey:{in:['studio_manage','music_manage','voice_review']}},data:{enabled:false}})
    await verify(oh[0],oRows,[3],[10,11,12,16],other.id)
    assert.equal((await call(oh[1],'','PATCH',{all:true})).status,200)
    const hidden=oRows.filter((_,i)=>![3,10,11,12,16].includes(i))
    assert.equal(await db.notification.count({where:{id:{in:hidden.map(r=>r.id)},readAt:null}}),hidden.length)
    const selected=await call(oh[1],'','DELETE',{ids:[...hidden.map(r=>r.id),pRows[0].id]});assert.equal(selected.status,200);assert.equal((await selected.json()).deleted,0)
    const cleared=await call(oh[1],'','DELETE',{all:true});assert.equal(cleared.status,200)
    assert.equal(await db.notification.count({where:{id:{in:hidden.map(r=>r.id)},readAt:null}}),hidden.length)
    assert.equal(await db.notification.count({where:{id:{in:pRows.map(r=>r.id)}}}),pRows.length)
    console.log('REVIEW_NOTIFICATION_PERMISSION_REAL_HTTP_PASS')
  }finally{await Promise.all([db.$disconnect(),prisma.$disconnect()])}
})

test('real isolated HTTP: native social slices and inbox preserve invitations, feedback and review; scoped read-all never touches another category or account',{
 skip:process.env.NATIVE_NOTIFICATION_HTTP_QA!=='1',timeout:180000,
},async()=>{
 const database=process.env.DATABASE_URL!,url=new URL(database)
 assert.deepEqual([url.protocol,url.hostname,url.port,url.pathname],['mysql:','127.0.0.1','33393','/ecfc_native_notification_qa'])
 const db=new PrismaClient({datasourceUrl:database})
 const {getMobileUserById,issueMobileSession}=await import('../lib/mobile-auth')
 const {prisma}=await import('../lib/prisma')
 const tag=randomUUID().replaceAll('-','')
 const mk=(label:string)=>db.user.create({data:{username:tag+label,usernameNormalized:tag+label,nickname:label,passwordHash:'fixture-only',role:'USER',Profile:{create:{displayName:label}}}})
 try{
  const [a,b]=await Promise.all([mk('social-a'),mk('social-b')])
  const session=async(id:string)=>{const mobile=await getMobileUserById(id);assert.ok(mobile);return{Authorization:'Bearer '+(await issueMobileSession(mobile)).accessToken}}
  const [ah,bh]=await Promise.all([session(a.id),session(b.id)])
  const seed=async(recipientId:string,actorId:string)=>{
   const definitions=[{type:'LIKE',link:null},{type:'REPLY',link:null},{type:'FOLLOW',link:null},{type:'FRIEND_REQUEST',link:null},{type:'PROFILE_BACKGROUND_LIKE',link:null},{type:'ACTIVITY',link:'/games/guess-song/duel/fixture'},{type:'BIRTHDAY_GREETING',link:'/user/1234'},{type:'REPLY',link:'/feedback/fixture'},{type:'LIKE',link:'/feedback/fixture'},{type:'SYSTEM',link:null}] as const
   return Promise.all(definitions.map((d,i)=>db.notification.create({data:{...d,recipientId,actorId,title:'social-fixture-'+tag+'-'+i,createdAt:new Date(Date.now()-10000)}})))
  }
  const [ar,br]=await Promise.all([seed(a.id,b.id),seed(b.id,a.id)])
  const base='http://127.0.0.1:32222/api/notifications'
  const call=(h:Record<string,string>,path:string,method='GET')=>fetch(base+path,{method,headers:{...h,'Content-Type':'application/json'}})
  const get=async(h:Record<string,string>,path:string)=>{const r=await call(h,path);assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('cache-control')||'',/private.*no-store/);return r.json()}
  const ids=(page:{items:{id:string}[]},rows:typeof ar)=>page.items.filter((n:{id:string})=>rows.some(r=>r.id===n.id)).map((n:{id:string})=>n.id).sort()
  const expect=(rows:typeof ar,indexes:number[])=>indexes.map(i=>rows[i].id).sort()
  const follow=await get(ah,'?nativeScope=follow&pageSize=20');assert.equal(follow.nativeScope,'follow');assert.equal(follow.total,2);assert.equal(follow.unreadCount,2);assert.deepEqual(ids(follow,ar),expect(ar,[2,3]));assert.deepEqual(ids(follow,br),[]);assert.deepEqual(ids(await get(bh,'?nativeScope=follow&pageSize=20'),br),expect(br,[2,3]))
  const p1=await get(ah,'?nativeScope=follow&pageSize=1&page=1'),p2=await get(ah,'?nativeScope=follow&pageSize=1&page=2');assert.deepEqual([...ids(p1,ar),...ids(p2,ar)].sort(),expect(ar,[2,3]))
  assert.equal((await get(ah,'/unread-count?nativeScope=follow')).count,2)
  const inbox=await get(ah,'?nativeScope=inbox&pageSize=50');assert.equal(inbox.nativeScope,'inbox');assert.deepEqual(ids(inbox,ar),expect(ar,[5,6,7,8,9]));assert.deepEqual(ids(inbox,br),[]);assert.equal((await get(ah,'/unread-count?nativeScope=inbox')).count,inbox.unreadCount)
  assert.deepEqual(ids(await get(ah,'?category=like&pageSize=50'),ar),expect(ar,[0,4]));assert.deepEqual(ids(await get(ah,'?category=reply&pageSize=50'),ar),expect(ar,[1]));assert.deepEqual(ids(await get(ah,'?category=application&pageSize=50'),ar),expect(ar,[2,3,5,6]))
  assert.equal((await call(ah,'?nativeScope=bad')).status,400);assert.equal((await call(ah,'?nativeScope=follow&category=reply')).status,400);assert.equal((await call({},'?nativeScope=follow')).status,401)
  assert.equal((await call(ah,'/native-scope/read-all?scope=invalid','POST')).status,400)
  const followRead=await call(ah,'/native-scope/read-all?scope=follow','POST');assert.equal(followRead.status,200,await followRead.clone().text());assert.equal((await followRead.json()).nativeScope,'follow')
  const unread=async(rows:typeof ar)=>{const fresh=await db.notification.findMany({where:{id:{in:rows.map(r=>r.id)},readAt:null},select:{id:true}});return fresh.map(x=>x.id).sort()}
  assert.deepEqual(await unread(ar),expect(ar,[0,1,4,5,6,7,8,9]));assert.equal((await get(ah,'/unread-count?nativeScope=follow')).count,0)
  const inboxRead=await call(ah,'/native-scope/read-all?scope=inbox','POST');assert.equal(inboxRead.status,200,await inboxRead.clone().text());assert.equal((await inboxRead.json()).nativeScope,'inbox');assert.deepEqual(await unread(ar),expect(ar,[0,1,4]));assert.deepEqual(await unread(br),expect(br,[0,1,2,3,4,5,6,7,8,9]))
  assert.equal((await get(ah,'/unread-count?nativeScope=inbox')).count,0)
  console.log('NATIVE_SOCIAL_NOTIFICATION_SCOPE_REAL_HTTP_PASS')
 }finally{await Promise.all([db.$disconnect(),prisma.$disconnect()])}
})
