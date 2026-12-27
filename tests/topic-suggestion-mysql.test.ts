import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

test('dark gate denies real authenticated GET and POST while retaining middleware anonymous 401 and zero records',{
  skip:process.env.TOPIC_SUGGESTION_DARK_QA!=='1',timeout:120000,
},async()=>{
  assert.equal(process.env.TOPIC_SUGGESTION_ENABLED,'0')
  const url=process.env.DATABASE_URL!
  assert.equal(new URL(url).hostname,'127.0.0.1')
  assert.equal(new URL(url).port,'33392')
  assert.equal(new URL(url).pathname,'/ecfc_topic_suggestion_qa')
  const db=new PrismaClient({datasourceUrl:url})
  const {createSessionToken,authCookieName}=await import('../lib/auth')
  const origin='http://127.0.0.1:32221'
  const paths=['/api/admin/topic-suggestions','/api/topic-suggestions/dark-test-activity']
  try{
    const before=await db.topicSuggestionProgram.count()
    const activitiesBefore=await db.activity.count()
    const sectionsBefore=await db.topicSuggestionSection.count()
    const tag='dark-qa-'+randomUUID()
    const admin=await db.user.create({data:{username:tag,usernameNormalized:tag,nickname:'Dark fixture',passwordHash:'fixture-only',role:'SUPER_ADMIN',Profile:{create:{displayName:'Dark fixture'}}}})
    const headers={Cookie:authCookieName+'='+await createSessionToken(admin),Origin:origin,'Content-Type':'application/json'}
    for(const path of paths){
      assert.equal((await fetch(origin+path)).status,401)
      for(const method of ['GET','POST']){
        const response=await fetch(origin+path,{method,headers,...(method==='POST'?{body:JSON.stringify({title:'Dark must not create',description:'Fixture only'})}:{})})
        assert.equal(response.status,404)
        assert.equal((await response.json()).code,'SUGGESTIONS_DISABLED')
      }
    }
    assert.equal(await db.topicSuggestionProgram.count(),before)
    assert.equal(await db.activity.count(),activitiesBefore)
    assert.equal(await db.topicSuggestionSection.count(),sectionsBefore)
    assert.equal(await db.topicSuggestionSubmission.count(),0)
  }finally{await db.$disconnect()}
})

test('isolated real MySQL and authenticated HTTP: private proposals, independent snapshots, atomic concurrent awards and old platform compatibility',{
  skip:process.env.TOPIC_SUGGESTION_QA!=='1'||process.env.TOPIC_SUGGESTION_DARK_QA==='1',timeout:240000,
},async()=>{
  const url=process.env.DATABASE_URL!
  assert.equal(new URL(url).hostname,'127.0.0.1')
  assert.equal(new URL(url).port,'33392')
  assert.equal(new URL(url).pathname,'/ecfc_topic_suggestion_qa')
  const db=new PrismaClient({datasourceUrl:url})
  const {createSessionToken,authCookieName}=await import('../lib/auth')
  const {registerSuggestionImage,readSuggestionImage}=await import('../lib/topic-suggestion')
  const {syncActivityPostInTransaction}=await import('../lib/topic-activity')
  const legacy=await import('../lib/topic-activity-v2')
  const {createDefaultTopicActivityV2Program}=await import('../lib/topic-activity-v2-config')
  const origin='http://127.0.0.1:32220'
  const tag=randomUUID().replaceAll('-','')
  const user=(label:string,role:'USER'|'SUPER_ADMIN'|'ADMIN'='USER',points=0)=>db.user.create({data:{username:tag+label,usernameNormalized:tag+label,nickname:label,passwordHash:'fixture-only',role,points,Profile:{create:{displayName:label}}}})
  const [admin,admin2,limitedAdmin,owner,other,overflow]=await Promise.all([user('admin','SUPER_ADMIN'),user('admin2','SUPER_ADMIN'),user('activityadmin','ADMIN'),user('owner'),user('other'),user('overflow','USER',2147483640)])
  await db.adminPermission.create({data:{userId:limitedAdmin.id,permissionKey:'activity_manage'}})
  const headers=async(u:typeof owner)=>({Cookie:authCookieName+'='+await createSessionToken(u),Origin:origin,'Content-Type':'application/json'})
  const [ah,a2,la,oh,bh,xh]=await Promise.all([admin,admin2,limitedAdmin,owner,other,overflow].map(headers))
  const request=(path:string,method:string,body:unknown,h:Record<string,string>)=>fetch(origin+path,{method,headers:h,...(body===undefined?{}:{body:JSON.stringify(body)})})
  const api='/api/admin/topic-suggestions'
  const create={title:'私邸E院建议/BUG征集',description:'仅隔离测试内容'}
  const badge=async(label:string)=>db.badge.create({data:{name:tag+label,slug:tag+label,code:tag+label}})
  const [normal,limited,overflowBadge]=await Promise.all([badge('normal'),badge('limited'),badge('overflowbadge')])
  await db.badgeSerialEdition.create({data:{badgeId:limited.id,enabled:true,kind:'LIMITED',total:1,digits:3,method:'SEQUENTIAL'}})
  await db.badgeSerialSlot.create({data:{badgeId:limited.id,serial:1,reservedAt:new Date()}})
  try{
    assert.equal((await fetch(origin+api)).status,401)
    assert.equal((await request(api,'POST',create,oh)).status,403)
    assert.equal((await request(api,'POST',create,la)).status,403)
    const made=await request(api,'POST',create,ah)
    assert.equal(made.status,201,await made.clone().text())
    const activityId=(await made.json()).id as string
    const adminUrl=api+'/'+activityId, ownerUrl='/api/topic-suggestions/'+activityId
    const activity=await db.activity.findUniqueOrThrow({where:{id:activityId}})
    assert.equal(activity.activityPostId,null)
    assert.equal(await db.$transaction(tx=>syncActivityPostInTransaction(tx,activityId)),null)
    const toggle=(enabled:boolean)=>request(adminUrl,'PATCH',{action:'toggle',enabled},ah)
    assert.equal((await toggle(true)).status,200)
    const section=async(name:string,points:number,badgeId:string|null)=>{const res=await request(adminUrl,'PATCH',{action:'section',name,description:'分区说明',enabled:true,rewardPoints:points,badgeId,sortOrder:0},ah);assert.equal(res.status,200,await res.clone().text());return res.json() as Promise<{id:string;version:number}>}
    const [ideas,bugs,emptyBadge,overflowRule]=await Promise.all([section('建议',11,null),section('BUG',30,normal.id),section('限量测试',50,limited.id),section('溢出测试',20,overflowBadge.id)])
    const payload=(s:{id:string;version:number},override:Record<string,unknown>={})=>({sectionId:s.id,version:s.version,requestKey:randomUUID(),body:'隔离测试提出一个独立的功能建议。',assetIds:[],confirmed:true,...override})
    const submit=(b:ReturnType<typeof payload>,h=oh)=>request(ownerUrl,'POST',b,h)
    const review=(id:string,decision:'APPROVE'|'REJECT',h=ah,reason='')=>request(adminUrl+'/review','POST',{submissionId:id,decision,reason},h)
    assert.equal((await submit(payload(ideas,{body:'   '}))).status,400)
    assert.equal((await submit(payload(ideas,{confirmed:false}))).status,400)
    const image=await registerSuggestionImage({activityId,userId:owner.id,storageKey:'topic-suggestions/'+activityId+'/'+randomUUID()+'.png',mimeType:'image/png',size:42},db)
    assert.equal((await submit(payload(ideas,{assetIds:[image.id]}),bh)).status,400)
    assert.equal((await fetch(origin+ownerUrl+'/images/'+image.id,{headers:bh})).status,404)
    assert.equal((await fetch(origin+ownerUrl+'/images/'+image.id+'?admin=1',{headers:bh})).status,403)
    assert.equal((await fetch(origin+ownerUrl+'/images/'+image.id)).status,401)
    const first=payload(ideas,{assetIds:[image.id]})
    const attempts=await Promise.all([submit(first),submit(first),submit(first)])
    assert.equal(attempts.filter(r=>r.status===201).length,1)
    assert.equal(attempts.filter(r=>r.status===200).length,2)
    const ids=await Promise.all(attempts.map(r=>r.json().then(v=>v.id)))
    assert.equal(new Set(ids).size,1);const firstId=ids[0] as string
    assert.equal((await submit({...first,body:'改变同一个请求的内容'})).status,409)
    assert.equal((await submit(payload(ideas,{assetIds:[image.id]}))).status,400)
    assert.equal((await readSuggestionImage(activityId,image.id,owner.id,false,db)).size,42)
    assert.equal((await readSuggestionImage(activityId,image.id,admin.id,true,db)).size,42)
    const mine=await (await fetch(origin+ownerUrl,{headers:oh})).json()
    const theirs=await (await fetch(origin+ownerUrl,{headers:bh})).json()
    assert.equal(mine.submissions.length,1);assert.equal(theirs.submissions.length,0)
    assert.deepEqual(mine.counts,{total:1,approved:0,sections:{[ideas.id]:{total:1,approved:0}}})
    assert.deepEqual(theirs.counts,{total:0,approved:0,sections:{}})
    assert.equal(JSON.stringify(mine).includes('storageKey'),false)
    assert.equal((await review(firstId,'APPROVE',la)).status,403)
    const outcomes=await Promise.all(Array.from({length:8},(_,i)=>review(firstId,'APPROVE',i%2?ah:a2)))
    assert.ok(outcomes.every(r=>r.status===200))
    const result=await Promise.all(outcomes.map(r=>r.json()))
    assert.equal(result.filter(r=>!r.duplicate).length,1)
    assert.equal(await db.pointLog.count({where:{activityId,userId:owner.id,points:11}}),1)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:owner.id}})).points,11)
    const second=await submit(payload(bugs));assert.equal(second.status,201);const secondId=(await second.json()).id
    const changed=await request(adminUrl,'PATCH',{action:'section',sectionId:bugs.id,version:1,name:'BUG',description:'规则更新',enabled:true,rewardPoints:99,badgeId:normal.id,sortOrder:0},ah)
    assert.equal(changed.status,200)
    assert.equal((await review(secondId,'APPROVE')).status,200)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:owner.id}})).points,41)
    assert.equal(await db.userBadge.count({where:{userId:owner.id,badgeId:normal.id}}),1)
    const third=await submit(payload({id:bugs.id,version:2}));assert.equal(third.status,201);const thirdId=(await third.json()).id
    assert.equal((await review(thirdId,'APPROVE')).status,200)
    assert.equal(await db.userBadge.count({where:{userId:owner.id,badgeId:normal.id}}),1)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:owner.id}})).points,140)
    const rewardView=await (await fetch(origin+ownerUrl,{headers:oh})).json()
    assert.deepEqual(rewardView.counts,{total:3,approved:3,sections:{[ideas.id]:{total:1,approved:1},[bugs.id]:{total:2,approved:2}}})
    const snapshot=rewardView.submissions.find((item:{id:string})=>item.id===secondId)
    assert.equal(snapshot.rewardPoints,30);assert.equal(snapshot.ruleVersion,1);assert.equal(snapshot.badgeRewardFulfilled,true);assert.ok(snapshot.rewardedAt)
    assert.ok(rewardView.badges.some((badge:{id:string;name:string})=>badge.id===normal.id&&badge.name===normal.name))
    assert.equal(JSON.stringify(rewardView).includes('badgeRecordId'),false)
    const outsidePage=await (await fetch(origin+ownerUrl+'?page=2',{headers:oh})).json()
    assert.deepEqual(outsidePage.counts,rewardView.counts);assert.equal(outsidePage.submissions.length,0)
    const adminView=await (await fetch(origin+adminUrl,{headers:ah})).json()
    const adminSnapshot=adminView.submissions.find((item:{id:string})=>item.id===secondId)
    assert.deepEqual(adminSnapshot.userCounts,rewardView.counts);assert.equal(adminSnapshot.reviewedByUid,admin.uid);assert.equal(adminSnapshot.selfOwned,false)
    const failed=await submit(payload(emptyBadge),bh);assert.equal(failed.status,201);const failedId=(await failed.json()).id
    assert.ok((await review(failedId,'APPROVE')).status>=400)
    assert.equal((await db.topicSuggestionSubmission.findUniqueOrThrow({where:{id:failedId}})).status,'PENDING')
    assert.equal(await db.pointLog.count({where:{activityId,userId:other.id}}),0)
    assert.equal(await db.userBadge.count({where:{userId:other.id,badgeId:limited.id}}),0)
    const big=await submit(payload(overflowRule),xh);assert.equal(big.status,201);const bigId=(await big.json()).id
    assert.ok((await review(bigId,'APPROVE')).status>=400)
    assert.equal(await db.userBadge.count({where:{userId:overflow.id,badgeId:overflowBadge.id}}),0)
    assert.equal(await db.pointLog.count({where:{activityId,userId:overflow.id}}),0)
    assert.equal((await db.topicSuggestionSubmission.findUniqueOrThrow({where:{id:bigId}})).status,'PENDING')
    const rejected=await submit(payload(ideas),bh);const rejectedId=(await rejected.json()).id
    assert.equal((await review(rejectedId,'REJECT',ah,'与已有建议大体重复')).status,200)
    assert.equal((await review(rejectedId,'APPROVE')).status,409)
    assert.equal(await db.pointLog.count({where:{activityId,userId:other.id}}),0)
    const self=await submit(payload(ideas),ah);assert.equal(self.status,201)
    assert.equal((await review((await self.json()).id,'APPROVE',ah)).status,403)
    assert.equal((await toggle(false)).status,200)
    assert.equal((await submit(payload(ideas))).status,409)
    assert.equal((await submit(first)).status,200)
    assert.equal(await db.topicActivitySubmission.count({where:{activityId}}),0)
    assert.equal(await db.topicActivityFormSubmission.count({where:{activityId}}),0)
    assert.equal((await request('/api/activities/'+activityId+'/form-submissions','POST',{answers:{test:'old attempt'}},oh)).status,404)
    assert.equal((await request('/api/activities/'+activityId+'/form','GET',undefined,oh)).status,404)
    assert.equal((await request('/api/activities/'+activityId,'GET',undefined,oh)).status,404)
    await assert.rejects(legacy.withTopicV2Transaction(tx=>legacy.lockTopicV2Activity(tx,activityId)),/专用入口/)
    assert.equal((await db.activity.findUniqueOrThrow({where:{id:activityId}})).activityPostId,null)

    // Old platform reward entry still uses its original single-entry grant key.
    const board=await db.board.create({data:{name:tag,slug:tag}})
    const post=await db.post.create({data:{title:'旧平台活动',content:'隔离测试',authorId:admin.id,boardId:board.id}})
    const old=await db.activity.create({data:{title:'旧平台活动',description:'隔离测试',type:'TOPIC_ACTIVITY',status:'PUBLISHED',activityPostId:post.id}})
    const program=createDefaultTopicActivityV2Program()
    program.enabled=true;program.platformRewards={enabled:true,allowStacking:true,maxPlatforms:null,maxEntries:null}
    program.entries=[{id:'entry-'+tag,platformKey:'TEST',platformName:'平台',title:'旧平台投稿',instructions:'隔离测试',materialRequirement:'',minImages:0,maxImages:0,points:72,enabled:true,sortOrder:0,startsAt:null,endsAt:null,allowResubmit:false}]
    await legacy.saveTopicActivityV2Program(old.id,admin.id,program)
    const oldSubmission=await legacy.submitTopicActivityV2Task({activityId:old.id,rewardEntryId:program.entries[0].id,userId:other.id})
    await Promise.all([legacy.reviewTopicActivityV2Submission({submissionId:oldSubmission.submission.id,reviewerId:admin.id,status:'APPROVED'}),legacy.reviewTopicActivityV2Submission({submissionId:oldSubmission.submission.id,reviewerId:admin2.id,status:'APPROVED'})])
    assert.equal(await db.pointLog.count({where:{activityId:old.id,userId:other.id,points:72}}),1)
    assert.equal(await db.topicSuggestionSubmission.count({where:{activityId:old.id}}),0)
  }finally{await db.$disconnect()}
})
