import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'

async function main() {
  const url=new URL(process.env.ACTIVITY_BENEFITS_TEST_DATABASE_URL ?? 'mysql://invalid')
  if(url.protocol!=='mysql:'||url.hostname!=='127.0.0.1'||url.pathname!=='/detail_fixture'||!url.port)throw new Error('Use disposable loopback MySQL with database detail_fixture')
  process.env.DATABASE_URL=url.toString()
  const db=new PrismaClient({datasourceUrl:url.toString()})
  try {
    const {readActivityBenefits}=await import('../../lib/activity-benefits')
    const now=new Date('2026-12-15T04:00:00Z')
    const startsAt=new Date(now.getTime()-3600_000),endsAt=new Date(now.getTime()+3600_000),grantAt=new Date(now.getTime()+7200_000)
    const mark='benefit'+Date.now()
    const [viewer,badge,frame,activity] = await Promise.all([
      db.user.create({data:{username:mark,nickname:mark,usernameNormalized:mark,passwordHash:'unused-test-value'}}),
      db.badge.create({data:{name:'测试活动限定勋章'+mark,slug:mark,code:mark,iconUrl:'/badges/fixture.svg'}}),
      db.avatarFrame.create({data:{name:'测试活动头像框',imageUrl:'/frames/fixture.svg'}}),
      db.activity.create({data:{title:'测试限定活动',description:'Fixture only',status:'PUBLISHED',type:'OTHER',startsAt,endsAt,verificationMode:'QR'}}),
    ])
    await Promise.all([
      db.activityReward.create({data:{activityId:activity.id,type:'BADGE',badgeId:badge.id,badgeGrantAt:grantAt}}),
      db.activityAvatarFrameReward.create({data:{activityId:activity.id,avatarFrameId:frame.id,grantAt}}),
    ])
    const registration=await db.activityRegistration.create({data:{activityId:activity.id,userId:viewer.id}})
    const visible=await readActivityBenefits(activity,null,null,null,now,db)
    assert.deepEqual(visible.map(item=>item.kind),['BADGE','FRAME'])
    assert.equal(visible[0].name,badge.name)
    assert.ok(visible[0].imageUrl?.endsWith('/badges/fixture.svg'))
    assert.equal(visible[0].grantAt,grantAt.toISOString())
    assert.equal(visible[0].state,'NOT_JOINED')
    const pending=await readActivityBenefits(activity,viewer.id,registration,null,now,db)
    assert.deepEqual(pending.map(item=>item.state),['PENDING_CHECK_IN','PENDING_CHECK_IN'])
    assert.equal(await db.userBadge.count({where:{userId:viewer.id}}),0,'detail reads must never grant a badge')
    const checked=await db.activityRegistration.update({where:{id:registration.id},data:{verifiedAt:now,checkedInAt:now,checkInSource:'QR'}})
    const ready=await readActivityBenefits(activity,viewer.id,checked,null,now,db)
    assert.deepEqual(ready.map(item=>item.state),['PENDING_GRANT','PENDING_GRANT'])
    await db.userBadge.create({data:{userId:viewer.id,badgeId:badge.id}})
    assert.equal((await readActivityBenefits(activity,viewer.id,checked,null,now,db))[0].state,'OWNED')
    assert.equal((await readActivityBenefits(activity,null,null,null,now,db))[0].state,'NOT_JOINED')
    await db.badge.update({where:{id:badge.id},data:{visibility:'SECRET'}})
    assert.deepEqual((await readActivityBenefits(activity,null,null,null,now,db)).map(item=>item.kind),['FRAME'])
    console.log('PASS real MySQL: configured badge/frame assets, grant time, guest, pending check-in, pending grant, ownership isolation, secret badge hidden, display does not grant')
  }finally{await db.$disconnect()}
}
void main().catch(error=>{console.error(error);process.exitCode=1})
