import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

test('fixed topic XP, fully migrated disposable MySQL', { skip: process.env.TOPIC_FIXED_XP_MYSQL_QA !== '1', timeout: 60_000 }, async () => {
  const expected = process.env.TOPIC_FIXED_XP_MYSQL_URL
  if (!expected) throw new Error('Explicit disposable MySQL URL required')
  const url = new URL(expected)
  if (url.protocol !== 'mysql:' || url.hostname !== '127.0.0.1' || url.port !== '33389' ||
      url.pathname !== '/ecfc_topic_fixed_xp_qa' || url.search || url.hash) throw new Error('Refusing non-disposable MySQL target')
  process.env.DATABASE_URL = expected
  const { prisma } = await import('@/lib/prisma')
  const { saveTopicActivityV2Program, claimTopicActivityV2FixedReward, dispatchDueTopicActivityV2Rewards,
    submitTopicActivityV2Task, reviewTopicActivityV2Submission, getTopicActivityV2View } = await import('@/lib/topic-activity-v2')
  const { createDefaultTopicActivityV2Program } = await import('@/lib/topic-activity-v2-config')
  const id = (part: string) => prefix + '-' + part
  const prefix = 'qa-xp-' + randomUUID().slice(0, 12)
  const time = (offset: number) => new Date(Date.UTC(2026, 9, 15, 12) + offset)
  const userId=id('user'), admin=id('admin'), limited=id('limited'), boardId=id('board')
  const legacyUser=id('legacy')
  const xp=20
  const originalFlag=process.env.TOPIC_FIXED_XP_TEST_ONLY
  try {
    for (const [user, role] of [[userId,'USER'],[legacyUser,'USER'],[admin,'ADMIN'],[limited,'ADMIN']] as const) {
      await prisma.user.create({ data:{id:user,username:user,usernameNormalized:user,passwordHash:'not-for-login',nickname:user,role,status:'ACTIVE',experience:100,exp:100} })
      await prisma.profile.create({data:{id:user+'-profile',userId:user,displayName:user}})
    }
    for(const [user,keys] of [[admin,['activity_manage','user_reward_manage']],[limited,['activity_manage']]] as const) {
      await prisma.adminPermission.createMany({data:keys.map(permissionKey=>({userId:user,permissionKey,enabled:true}))})
    }
    await prisma.board.create({data:{id:boardId,slug:boardId,name:'isolated fixture'}})
    const setup=async (label: string) => {
      const activityId=id(label), postId=id(label+'-post')
      await prisma.post.create({data:{id:postId,authorId:admin,boardId,title:postId,content:'isolated fixture'}})
      await prisma.activity.create({data:{
        id:activityId,title:activityId,description:'isolated fixture',type:'TOPIC_ACTIVITY',status:'PUBLISHED',
        startsAt:time(-60_000),endsAt:time(3_600_000),activityPostId:postId,
      }})
      const program=createDefaultTopicActivityV2Program()
      program.enabled=true
      program.fixedReward={...program.fixedReward,type:'POINTS',points:74,enabled:true,condition:'ADMIN_REVIEW',requiresReview:true}
      return {activityId,program}
    }
    const generic=await setup('generic')
    const {activityId}=generic
    generic.program.fixedReward={...generic.program.fixedReward,type:'EXPERIENCE',points:0,experience:xp}
    generic.program.platformRewards.enabled=true
    const badgeId = id('medal')
    await prisma.badge.create({ data:{ id:badgeId, name:badgeId, slug:badgeId, code:badgeId } })
    generic.program.medal={enabled:true,badgeId,description:'isolated fixture',triggers:['PLATFORM'],allowLateReview:true}
    generic.program.entries=[{id:id('platform'),platformKey:'weibo',platformName:'weibo',title:'投稿',instructions:'测试',materialRequirement:'',
      minImages:0,maxImages:0,points:96,enabled:true,sortOrder:0,startsAt:null,endsAt:null,allowResubmit:true}]
    process.env.TOPIC_FIXED_XP_TEST_ONLY='0'
    await assert.rejects(saveTopicActivityV2Program(activityId,admin,generic.program),{code:'TOPIC_FIXED_XP_NOT_ENABLED'})
    delete process.env.TOPIC_FIXED_XP_TEST_ONLY
    await assert.rejects(saveTopicActivityV2Program(activityId,limited,generic.program),{code:'TOPIC_FIXED_XP_FORBIDDEN'})
    await saveTopicActivityV2Program(activityId,admin,generic.program)
    await prisma.activity.update({where:{id:activityId},data:{rewardGrantMode:'SCHEDULED',rewardGrantAt:time(60_000)}})
    const claim=await claimTopicActivityV2FixedReward({activityId,userId,now:time(0)})
    assert.equal(claim.grant.kind,'EXPERIENCE')
    await assert.rejects(claimTopicActivityV2FixedReward({activityId,userId,reviewerId:limited,decision:'APPROVED',now:time(0)}),{code:'TOPIC_FIXED_XP_FORBIDDEN'})
    await claimTopicActivityV2FixedReward({activityId,userId,reviewerId:admin,decision:'APPROVED',now:time(0)})
    const submission=await submitTopicActivityV2Task({activityId,userId,rewardEntryId:generic.program.entries[0].id,now:time(0)})
    await reviewTopicActivityV2Submission({submissionId:submission.submission.id,reviewerId:admin,status:'APPROVED',now:time(0)})
    generic.program.fixedReward.experience=99
    await saveTopicActivityV2Program(activityId,admin,generic.program)
    await prisma.activity.update({where:{id:activityId},data:{rewardGrantAt:time(120_000)}})
    const receipt = {sourceType:'TOPIC_ACTIVITY_FIXED_XP',sourceId:claim.grant.id}
    await dispatchDueTopicActivityV2Rewards({now:time(60_000)})
    assert.equal(await prisma.experienceLog.count({where:receipt}),0)
    // Exercise the same readable/off path as rolling back to Stage A.
    process.env.TOPIC_FIXED_XP_TEST_ONLY='0'
    await dispatchDueTopicActivityV2Rewards({now:time(120_000)})
    const paused = await getTopicActivityV2View(activityId,userId)
    const pending = (paused.myProgress?.grants as Array<{id:string;kind:string;status:string}>).find(row=>row.id===claim.grant.id)
    assert.equal(pending?.kind,'EXPERIENCE');assert.equal(pending?.status,'PENDING')
    assert.equal(await prisma.experienceLog.count({where:receipt}),0)
    assert.equal(await prisma.pointLog.count({where:{activityId,userId}}),1)
    assert.equal(await prisma.userBadge.count({where:{userId,badgeId}}),1)
    assert.equal(await prisma.topicActivityRewardGrant.count({where:{activityId,userId,kind:'BADGE',status:'GRANTED'}}),1)
    delete process.env.TOPIC_FIXED_XP_TEST_ONLY
    await prisma.user.update({where:{id:userId},data:{exp:2_147_483_646}})
    await dispatchDueTopicActivityV2Rewards({now:time(120_000)})
    const failed=await prisma.topicActivityRewardGrant.findUniqueOrThrow({where:{id:claim.grant.id}})
    assert.equal(failed.status,'FAILED')
    assert.equal((failed.rewardSnapshot as {approvalStatus?:string})?.approvalStatus,'APPROVED')
    assert.equal(await prisma.experienceLog.count({where:receipt}),0)
    assert.equal(await prisma.pointLog.count({where:{activityId,userId}}),1)
    await prisma.user.update({where:{id:userId},data:{exp:100}})
    await Promise.all(Array.from({length:5},()=>dispatchDueTopicActivityV2Rewards({now:time(240_000)})))
    const rows=await prisma.experienceLog.findMany({where:receipt})
    assert.deepEqual(rows.map(row=>[row.type,row.amount]),[['ACTIVITY',xp]])
    const user=await prisma.user.findUniqueOrThrow({where:{id:userId}})
    assert.equal(user.exp,120);assert.equal(user.experience,120)
    assert.equal(await prisma.dailyExperienceRecord.count({where:{userId}}),0)
    assert.equal(await prisma.pointLog.count({where:{activityId,userId}}),1)
    assert.equal(await prisma.userBadge.count({where:{userId,badgeId}}),1)
    process.env.TOPIC_FIXED_XP_TEST_ONLY='0'
    await dispatchDueTopicActivityV2Rewards({now:time(360_000)})
    const pausedPaid = await getTopicActivityV2View(activityId,userId)
    assert.equal(pausedPaid.myProgress?.fixedGrantedExperience,xp)
    assert.equal(pausedPaid.myProgress?.fixedRewardGranted,true)
    assert.equal(await prisma.experienceLog.count({where:receipt}),1)
    assert.equal(await prisma.pointLog.count({where:{activityId,userId}}),1)
    assert.equal(await prisma.userBadge.count({where:{userId,badgeId}}),1)
    delete process.env.TOPIC_FIXED_XP_TEST_ONLY

    const legacy=await setup('legacy')
    await saveTopicActivityV2Program(legacy.activityId,admin,legacy.program)
    await claimTopicActivityV2FixedReward({activityId:legacy.activityId,userId:legacyUser,now:time(0)})
    const paid=await claimTopicActivityV2FixedReward({activityId:legacy.activityId,userId:legacyUser,reviewerId:admin,decision:'APPROVED',now:time(0)})
    assert.equal(paid.grant.status,'GRANTED')
    legacy.program.fixedReward={...legacy.program.fixedReward,type:'EXPERIENCE',points:0,experience:xp}
    await saveTopicActivityV2Program(legacy.activityId,admin,legacy.program)
    const same=await claimTopicActivityV2FixedReward({activityId:legacy.activityId,userId:legacyUser,now:time(0)})
    assert.equal(same.grant.id,paid.grant.id); assert.equal(same.grant.kind,'POINTS'); assert.equal(same.changed,false)
    assert.equal(await prisma.experienceLog.count({where:{userId:legacyUser}}),0)
  } finally {
    if(originalFlag===undefined)delete process.env.TOPIC_FIXED_XP_TEST_ONLY
    else process.env.TOPIC_FIXED_XP_TEST_ONLY=originalFlag
    // Runner destroys the disposable database, not this fixture.
    await prisma.$disconnect()
  }
})
