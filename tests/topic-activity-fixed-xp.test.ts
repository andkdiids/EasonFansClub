import assert from 'node:assert/strict'
import test from 'node:test'
import { claimTopicActivityV2FixedReward, dispatchDueTopicActivityV2Rewards, reviewTopicActivityV2Submission } from '@/lib/topic-activity-v2'
import { topicFixedXpWritesEnabled } from '@/lib/topic-activity-fixed-xp'
import { normalizeTopicActivityV2Program } from '@/lib/topic-activity-v2-config'
import { fixture, instant } from './fixtures/topic-v2-transaction'
const time = (millis: number) => new Date(instant.getTime() + millis)
const activityUser = { userId: 'user-one', now: instant }
const xpConfig = { type: 'EXPERIENCE' as const, points: 0, experience: 20, enabled: true, condition: 'ADMIN_REVIEW' as const, requiresReview: true }

function enableSyntheticXp(enabled = true) {
  const values = { NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL, TOPIC_FIXED_XP_TEST_ONLY: process.env.TOPIC_FIXED_XP_TEST_ONLY }
  Reflect.set(process.env, 'NODE_ENV', 'test')
  delete process.env.DATABASE_URL
  process.env.TOPIC_FIXED_XP_TEST_ONLY = enabled ? '1' : '0'
  return () => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}
type FixtureGrant = { kind: 'POINTS' | 'EXPERIENCE'; status: string; rewardSnapshot: { approvalStatus?: string } }

test('Stage B ignores fixture flags outside test, and the test path requires a disposable DB', () => {
  const restore = enableSyntheticXp(false)
  try {
    for (const mode of ['production', 'development']) {
      Reflect.set(process.env, 'NODE_ENV', mode)
      for (const override of ['0', '1']) {
        process.env.TOPIC_FIXED_XP_TEST_ONLY = override
        assert.equal(topicFixedXpWritesEnabled(), true)
      }
    }
    Reflect.set(process.env, 'NODE_ENV', 'test')
    process.env.DATABASE_URL = 'mysql://127.0.0.1:3306/not_isolated'
    for (const override of ['0', '1']) {
      process.env.TOPIC_FIXED_XP_TEST_ONLY = override
      assert.equal(topicFixedXpWritesEnabled(), false)
    }
    delete process.env.DATABASE_URL
    process.env.TOPIC_FIXED_XP_TEST_ONLY = '0'
    assert.equal(topicFixedXpWritesEnabled(), false)
    process.env.TOPIC_FIXED_XP_TEST_ONLY = '1'
    assert.equal(topicFixedXpWritesEnabled(), true)
    delete process.env.TOPIC_FIXED_XP_TEST_ONLY
    assert.equal(topicFixedXpWritesEnabled(), true)
  } finally { restore() }
})

test('generic fixed reward still defaults to points; disabled XP and automatic/mixed amounts are rejected', async () => {
  const f=fixture()
  assert.equal(f.program.fixedReward.type,'POINTS')
  for(const invalid of [{requiresReview:false},{points:7},{experience:0},{experience:7.5}]) {
    assert.equal(normalizeTopicActivityV2Program({ ...f.program, fixedReward: {...f.program.fixedReward,...xpConfig,...invalid} }).valid,false)
  }
  f.program.fixedReward = {...f.program.fixedReward,...xpConfig}
  const restore = enableSyntheticXp(false)
  try {
    await f.run(()=>assert.rejects(claimTopicActivityV2FixedReward({ activityId:f.activity.id,...activityUser }), { code:'TOPIC_FIXED_XP_NOT_ENABLED' }))
    assert.equal(f.state.grants.length,0)
  } finally { restore() }
})

test('dual-authorized approved XP waits until amended schedule, keeps frozen amount, and retries separately from platform fees', async () => {
  const restore = enableSyntheticXp()
  try {
    const f=fixture(); f.program.fixedReward={...f.program.fixedReward,...xpConfig}
    f.activity.rewardGrantMode='SCHEDULED'; f.activity.rewardGrantAt=time(60_000)
    f.submission('platform')
    await f.run(async()=>{
      await claimTopicActivityV2FixedReward({ activityId:f.activity.id,...activityUser })
      await reviewTopicActivityV2Submission({ submissionId:'platform',reviewerId:'admin-one',status:'APPROVED',now:instant })
      f.state.allowXpReviewer=false
      const approval={activityId:f.activity.id,...activityUser,reviewerId:'admin-one',decision:'APPROVED' as const}
      await assert.rejects(claimTopicActivityV2FixedReward(approval),{code:'TOPIC_FIXED_XP_FORBIDDEN'})
      f.state.allowXpReviewer=true
      await claimTopicActivityV2FixedReward(approval)
      f.program.fixedReward.experience=99
      f.activity.rewardGrantAt=time(120_000)
      await dispatchDueTopicActivityV2Rewards({now:time(60_000)})
      assert.equal(f.state.expLogs.length,0); assert.equal(f.state.logs.length,0)
      f.state.exp=2_147_483_646
      await dispatchDueTopicActivityV2Rewards({now:time(120_000)})
      assert.equal(f.state.grants.find((row: FixtureGrant)=>row.kind==='EXPERIENCE').status,'FAILED')
      assert.equal(f.state.grants.find((row: FixtureGrant)=>row.kind==='EXPERIENCE').rewardSnapshot.approvalStatus,'APPROVED')
      assert.equal(f.state.logs.length,1); assert.equal(f.state.expLogs.length,0)
      f.state.exp=100
      await Promise.all([dispatchDueTopicActivityV2Rewards({now:time(240_000)}),dispatchDueTopicActivityV2Rewards({now:time(240_000)})])
      assert.equal(f.state.expLogs.length,1); assert.equal(f.state.expLogs[0].amount,20)
      assert.equal(f.state.exp,120); assert.equal(f.state.experience,120); assert.equal(f.state.logs.length,1)
    })
  } finally { restore() }
})

test('existing paid POINTS fixed claim remains paid and is never reopened after selecting XP', async () => {
  const restore = enableSyntheticXp()
  try {
    const f=fixture(); f.program.fixedReward={...f.program.fixedReward,...xpConfig,type:'POINTS',points:74,experience:0}
    await f.run(async()=>{
      await claimTopicActivityV2FixedReward({ activityId:f.activity.id,...activityUser })
      await claimTopicActivityV2FixedReward({ activityId:f.activity.id,...activityUser,reviewerId:'admin-one',decision:'APPROVED' })
      f.program.fixedReward={...f.program.fixedReward,...xpConfig}
      const again=await claimTopicActivityV2FixedReward({ activityId:f.activity.id,...activityUser })
      assert.equal(again.changed,false);assert.equal(again.grant.kind,'POINTS');assert.equal(again.grant.status,'GRANTED')
      assert.equal(f.state.grants.length,1);assert.equal(f.state.logs.length,1);assert.equal(f.state.expLogs.length,0)
    })
  } finally { restore() }
})

test('existing immediate review flow pays reviewed XP exactly once when no test override is set', async () => {
  const restore = enableSyntheticXp()
  try {
    delete process.env.TOPIC_FIXED_XP_TEST_ONLY
    const f = fixture()
    f.program.fixedReward = { ...f.program.fixedReward, ...xpConfig }
    await f.run(async () => {
      const request = { activityId: f.activity.id, ...activityUser }
      const claim = await claimTopicActivityV2FixedReward(request)
      assert.equal(claim.grant.status, 'PENDING')
      assert.equal(f.state.expLogs.length, 0)
      const approval = { ...request, reviewerId: 'admin-one', decision: 'APPROVED' as const }
      const approved = await claimTopicActivityV2FixedReward(approval)
      assert.equal(approved.grant.status, 'GRANTED')
      assert.equal((await claimTopicActivityV2FixedReward(approval)).changed, false)
      assert.equal(f.state.expLogs.length, 1)
      assert.equal(f.state.expLogs[0].amount, 20)
    })
  } finally { restore() }
})
