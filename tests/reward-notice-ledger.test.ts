import assert from 'node:assert/strict'
import test from 'node:test'
import {prisma} from '../lib/prisma'
import {getRegistrationFeeHistory} from '../lib/registration-fee'
import {resolveLegacyRewardNoticeLinks} from '../lib/reward-notice-history'
import {readRewardNoticeLink,rewardNoticeLink,historicalRewardKey} from '../lib/reward-notice-link'

test('notice identity excludes unrelated events, malformed destinations and another global-grant owner',()=>{
  assert.deepEqual(readRewardNoticeLink(rewardNoticeLink('abc_2-3')),{recordId:'abc_2-3'})
  assert.deepEqual(readRewardNoticeLink(rewardNoticeLink()),{recordId:null})
  for(const bad of ['https://elsewhere.test/registration-fee?notice=reward','/profile','/registration-fee?notice=reward&record=a%2fb'])assert.equal(readRewardNoticeLink(bad),null)
  assert.equal(historicalRewardKey({type:'FOLLOW',key:'user-reward:r1'},'a'),null)
  assert.equal(historicalRewardKey({type:'ACTIVITY',key:'global-points-grant:batch:b'},'a'),null)
  assert.equal(historicalRewardKey({type:'SYSTEM',key:'notify:leaderboard-badge:thanks:2026:1:a'},'a'),null)
})
test('isolated MySQL: history crosses pagination, scopes lookup to owner, ambiguous historic cases never select a wrong fee, navigation leaves ledger/balance unchanged',
  {skip:process.env.REWARD_NOTICE_MYSQL_QA!=='1',timeout:60000},async()=>{
  const u=new URL(process.env.DATABASE_URL||'')
  assert.equal(u.hostname,'127.0.0.1')
  assert.equal(u.pathname,'/notice_test')
  assert.equal(u.password,'fixture-only-b7fd')
  assert(u.port && u.port!=='3306')
  const db=prisma
  const active=await db.$queryRaw<Array<{db:string}>>`SELECT DATABASE() AS db`
  assert.equal(active[0].db,'notice_test')
  const tables=await db.$queryRaw<Array<{n:bigint}>>`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE()`
  assert.equal(Number(tables[0].n),0,'must be a dedicated, empty disposable schema')
  try {
    await db.$executeRawUnsafe('CREATE TABLE User (id VARCHAR(191) PRIMARY KEY,points INT NOT NULL)')
    await db.$executeRawUnsafe('CREATE TABLE UserReward (id VARCHAR(191) PRIMARY KEY,userId VARCHAR(191) NOT NULL,registrationFeeAmount INT NOT NULL)')
    const nullable=['reversalOfBusinessKey','postId','replyId','checkInId','activityId','activityRegistrationId','badgeId','dailyDrawId','growthTaskCode'].map(k=>k+' VARCHAR(191) NULL').join(',')
    await db.$executeRawUnsafe('CREATE TABLE PointLog (id VARCHAR(191) PRIMARY KEY,userId VARCHAR(191) NOT NULL,action VARCHAR(50) NOT NULL,points INT NOT NULL,reason VARCHAR(255),businessKey VARCHAR(191) UNIQUE,createdAt DATETIME(3) NOT NULL,'+nullable+', KEY owner_date(userId,createdAt))')
    await db.$executeRaw`INSERT INTO User(id,points) VALUES ('a',1240),('b',74)`
    await db.$executeRaw`INSERT INTO UserReward(id,userId,registrationFeeAmount) VALUES ('missing','a',74),('xp','a',0)`
    const put=(id:string,who:string,n:number,key:string,time:number)=>db.$executeRaw`INSERT INTO PointLog(id,userId,points,action,businessKey,createdAt) VALUES (${id},${who},${n},'USER_REWARD',${key},${new Date(1700000000000+time*60000)})`
    await put('target','a',74,'user-reward:target',12)
    await put('elsewhere','b',74,'user-reward:foreign',12)
    await put('negative','a',-74,'user-reward:negative',12)
    await put('packet-ledger','a',27,'redemption:packet-qa',0)
    for(let i=0;i<48;i++)await put('row'+String(i).padStart(2,'0'),'a',74,'qa-'+i,i)
    const balances=()=>db.$queryRaw<Array<{id:string;points:number}>>`SELECT id,points FROM User ORDER BY id`
    const entries=()=>db.$queryRaw<Array<{id:string;points:number}>>`SELECT id,points FROM PointLog ORDER BY id`
    const before=[await balances(),await entries()]
    const mk=(id:string,key:string,type='ACTIVITY')=>({id,key,type,link:'/profile'})
    const links=await resolveLegacyRewardNoticeLinks(db,'a',[mk('n1','user-reward:target'),mk('n2','user-reward:missing'),mk('n3','user-reward:xp'),mk('n4','user-reward:foreign'),mk('n5','global-points-grant:missing:a'),mk('n6','redemption-success:packet-qa','SYSTEM'),mk('n7','user-reward:target','LIKE')],e=>{throw e})
    assert.equal(links.get('n1'),rewardNoticeLink('target'))
    assert.equal(links.get('n2'),rewardNoticeLink())
    assert.equal(links.get('n5'),rewardNoticeLink())
    assert.equal(links.get('n6'),rewardNoticeLink('packet-ledger'))
    for(const id of ['n3','n4','n7'])assert.equal(links.has(id),false)
    const found=await getRegistrationFeeHistory('a',{range:'today',recordId:'target'})
    assert.equal(found.focusRecordId,'target')
    assert.equal(found.records.length,11)
    assert.equal(found.records[5].id,'target')
    assert(!found.records.some(r=>r.id==='elsewhere'))
    for(const id of ['elsewhere','negative','not-there']){
      const refused=await getRegistrationFeeHistory('a',{range:'today',recordId:id})
      assert(!refused.focusRecordId); assert.deepEqual(refused.records,[])
    }
    await getRegistrationFeeHistory('a',{range:'today',recordId:'target'})
    assert.deepEqual([await balances(),await entries()],before)
  } finally { await prisma.$disconnect() }
})
