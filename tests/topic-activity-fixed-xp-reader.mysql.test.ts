import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

test('old reader still works after enum append; new reader reads EXPERIENCE', {
  skip: process.env.TOPIC_FIXED_XP_MYSQL_QA !== '1', timeout: 60_000,
}, async () => {
  const target = 'mysql://root@127.0.0.1:33389/ecfc_topic_fixed_xp_qa'
  assert.equal(process.env.DATABASE_URL, target)
  assert.equal(process.env.TOPIC_FIXED_XP_MYSQL_URL, target)
  const priorPath = process.env.TOPIC_FIXED_XP_OLD_CLIENT
  assert.ok(priorPath, 'Provide an independently generated exact f6bf3bde client')
  const oldModule = createRequire(import.meta.url)(priorPath) as typeof import('@prisma/client')
  assert.deepEqual(Object.values(oldModule.TopicActivityRewardKind), ['POINTS', 'BADGE'])
  const old = new oldModule.PrismaClient({ datasourceUrl: target })
  const current = new PrismaClient({ datasourceUrl: target })
  const prefix = 'topic-xp-compat-' + randomUUID().slice(0, 12)
  const userId=prefix+'-user', activityId=prefix+'-activity', participationId=prefix+'-participation'
  const pointId=prefix+'-points', xpId=prefix+'-xp'
  try {
    await old.user.create({data:{id:userId,username:userId,usernameNormalized:userId,nickname:userId,passwordHash:'fixture-not-login'}})
    await old.activity.create({data:{id:activityId,title:activityId,description:'fixture',type:'TOPIC_ACTIVITY'}})
    await old.topicActivityParticipation.create({data:{id:participationId,activityId,userId}})
    await old.topicActivityRewardGrant.create({data:{id:pointId,participationId,activityId,userId,kind:'POINTS',points:74,grantKey:pointId}})
    const before = await old.topicActivityRewardGrant.findUniqueOrThrow({where:{id:pointId}})
    const ddl=readFileSync('prisma/migrations/20261213150000_add_topic_fixed_experience_kind/migration.sql','utf8').replace(/^--.*$/gm,'').trim().replace(/;$/,'')
    await current.$executeRawUnsafe(ddl)
    assert.deepEqual(await old.topicActivityRewardGrant.findUniqueOrThrow({where:{id:pointId}}),before)
    assert.deepEqual(await current.topicActivityRewardGrant.findUniqueOrThrow({where:{id:pointId}}),before)
    await current.topicActivityRewardGrant.create({data:{
      id:xpId,participationId,activityId,userId,origin:'FIXED',kind:'EXPERIENCE',grantKey:xpId,
      rewardSnapshot:{type:'EXPERIENCE',experience:7,condition:'ADMIN_REVIEW',requiresReview:true,approvalStatus:'PENDING'},
    }})
    assert.equal((await current.topicActivityRewardGrant.findUniqueOrThrow({where:{id:xpId}})).kind,'EXPERIENCE')
    await assert.rejects(old.topicActivityRewardGrant.findUniqueOrThrow({where:{id:xpId}}),/EXPERIENCE[\s\S]*enum|enum[\s\S]*EXPERIENCE/i)
    console.log('Old generated reader accepts expanded table before XP rows and rejects unfamiliar enum; Stage A reader accepts both.')
  } finally {
    await current.activity.deleteMany({where:{id:activityId}})
    await current.user.deleteMany({where:{id:userId}})
    await Promise.all([old.$disconnect(),current.$disconnect()])
  }
})
