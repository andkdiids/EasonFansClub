import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const isolated=process.env.PROFILE_CHECKIN_MESSAGE_MYSQL_URL

test('isolated MySQL migration and actual authenticated profile module route: historical rows, privacy, dates and UID identity', {
  skip:!isolated,timeout:100_000,
},async()=>{
  const endpoint=new URL(isolated!)
  assert.equal(endpoint.protocol,'mysql:');assert.equal(endpoint.hostname,'127.0.0.1');assert.equal(endpoint.port,'33389');assert.equal(endpoint.pathname,'/ecfc_profile_checkin_message_qa')
  process.env.DATABASE_URL=endpoint.href
  process.env.JWT_SECRET=randomBytes(32).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(32).toString('hex')
  process.env.MOBILE_REFRESH_TOKEN_SECRET=randomBytes(32).toString('hex')
  const {PrismaClient}=await import('@prisma/client')
  const prisma=new PrismaClient({datasources:{db:{url:endpoint.href}}})
  const globalPrisma=globalThis as typeof globalThis & {prisma?:typeof prisma}
  assert.equal(globalPrisma.prisma,undefined);globalPrisma.prisma=prisma
  try{
    assert.equal(await prisma.dailyMessage.count(),0)
    const [owner,viewer,other]=['checkin-owner','checkin-viewer','checkin-other']
    const ids=[owner,viewer,other]
    await prisma.user.createMany({data:ids.map((id,index)=>({id,uid:100+index,username:id,usernameNormalized:id,email:id+'@example.invalid',emailVerifiedAt:new Date(),nickname:id,passwordHash:'fixture-not-a-login',status:'ACTIVE'}))})
    await prisma.profile.createMany({data:ids.map(userId=>({userId,displayName:userId}))})
    // Rewind only the new additive column in the disposable database; legacy
    // rows must survive the actual migration with their preexisting flags.
    await prisma.$executeRawUnsafe('ALTER TABLE UserPrivacySetting DROP COLUMN profileCheckInMessageWindow')
    await prisma.$executeRaw`INSERT INTO UserPrivacySetting (id,userId,showCheckInMessages,createdAt,updatedAt) VALUES (${'legacy-private'},${owner},false,NOW(3),NOW(3))`
    const migration=readFileSync('prisma/migrations/20261227070000_profile_checkin_message_window/migration.sql','utf8')
    await prisma.$executeRawUnsafe(migration)
    const privacy=await prisma.userPrivacySetting.findUniqueOrThrow({where:{userId:owner}})
    assert.equal(privacy.showCheckInMessages,false)
    assert.equal(privacy.profileCheckInMessageWindow,'ALL')
    const {getShanghaiDayRange,getShanghaiDateKey}=await import('../lib/checkin')
    const now=new Date()
    const today=getShanghaiDayRange(now).start
    const date=(days:number)=>new Date(today.getTime()+days*86_400_000)
    const records=Array.from({length:14},(_,i)=>({id:'message-'+String(i).padStart(2,'0'),userId:owner,date:date(-i),content:'Fixture message '+i,createdAt:date(-i),likeCount:i+1,commentCount:0,moderationStatus:'APPROVED' as const}))
    await prisma.dailyMessage.createMany({data:[...records,
      {...records[0],id:'pending',moderationStatus:'PENDING',content:'Pending private text'},
      {...records[0],id:'rejected',moderationStatus:'REJECTED',content:'Rejected private text'},
      {...records[0],id:'violation',moderationStatus:'VIOLATION',content:'Violation private text'},
      {...records[0],id:'deleted',isDeleted:true,content:'Deleted private text'},
      {...records[0],id:'future',date:date(1),content:'Future private text'},
      {...records[0],id:'other-secret',userId:other,content:'Other account data'},
    ]})
    const checkin=await prisma.checkIn.create({data:{userId:owner,checkDate:today,checkinDateKey:getShanghaiDateKey(now),type:'NORMAL'}})
    await prisma.dailyMessage.update({where:{id:'message-00'},data:{checkInId:checkin.id,commentCount:2}})
    await prisma.dailyMessageComment.createMany({data:[
      {id:'approved-comment',messageId:'message-00',authorId:viewer,content:'Visible reply',moderationStatus:'NORMAL'},
      {id:'removed-comment',messageId:'message-00',authorId:other,content:'Private violation reply',moderationStatus:'VIOLATION'},
    ]})
    const {getMobileUserById,issueMobileSession}=await import('../lib/mobile-auth')
    async function session(id:string){const user=await getMobileUserById(id);assert.ok(user);return (await issueMobileSession(user)).accessToken}
    const ownerToken=await session(owner),viewerToken=await session(viewer),otherToken=await session(other)
    const {GET}=await import('../app/api/users/[userId]/public-modules/route')
    const call=async(token:string,uid=100,page=1,expectedId=owner)=>{
      const path='http://127.0.0.1:33389/api/users/'+uid+'/public-modules?module=recent-messages&page='+page+'&ownerId='+encodeURIComponent(expectedId)
      const response=await GET(new Request(path,{headers:{Authorization:'Bearer '+token}}),{params:Promise.resolve({userId:String(uid)})})
      assert.match(response.headers.get('cache-control')||'',/private.*no-store/)
      return {status:response.status,body:await response.json()}
    }
    assert.equal((await call(viewerToken)).body.pagination.total,0)
    assert.equal((await call(ownerToken)).body.pagination.total,18)
    await prisma.userPrivacySetting.update({where:{userId:owner},data:{showCheckInMessages:true,profileCheckInMessageWindow:'ALL'}})
    const first=await call(viewerToken)
    assert.equal(first.status,200)
    assert.equal(first.body.ownerId,owner);assert.equal(first.body.viewerId,viewer)
    assert.equal(first.body.pagination.total,14);assert.equal(first.body.items.length,10)
    assert.equal(first.body.items[0].id,'message-00')
    assert.equal(first.body.items[0].likeCount,1)
    assert.deepEqual(first.body.items[0].comments.map((item:{id:string})=>item.id),['approved-comment'])
    assert.equal(first.body.items[0].canEdit,false)
    assert.ok(!JSON.stringify(first.body).includes('Private'))
    assert.equal((await call(viewerToken,100,2)).body.items.length,4)
    assert.ok((await call(ownerToken)).body.items.some((item:{id:string;canEdit:boolean})=>item.id==='message-00'&&item.canEdit))
    await prisma.userPrivacySetting.update({where:{userId:owner},data:{profileCheckInMessageWindow:'THREE_DAYS'}})
    const three=await call(viewerToken,100,99)
    assert.equal(three.body.pagination.page,1);assert.equal(three.body.pagination.total,3)
    assert.deepEqual(three.body.items.map((item:{id:string})=>item.id),['message-00','message-01','message-02'])
    assert.equal((await call(ownerToken)).body.pagination.total,18)
    await prisma.block.create({data:{blockerId:owner,blockedId:viewer}})
    assert.equal((await call(viewerToken)).body.pagination.total,0)
    assert.equal((await call(otherToken)).body.pagination.total,3)
    await prisma.block.deleteMany({where:{blockerId:owner,blockedId:viewer}})
    await prisma.block.create({data:{blockerId:viewer,blockedId:owner}})
    assert.equal((await call(viewerToken)).body.pagination.total,0)
    await prisma.block.deleteMany({where:{blockerId:viewer,blockedId:owner}})
    await prisma.profileRecordPreference.create({data:{userId:owner,section:'recent-messages',isVisible:false}})
    assert.equal((await call(otherToken)).body.pagination.total,0)
    assert.equal((await call(ownerToken)).body.pagination.total,18)
    await prisma.profileRecordPreference.update({where:{userId_section:{userId:owner,section:'recent-messages'}},data:{isVisible:true}})
    await prisma.userPrivacySetting.update({where:{userId:owner},data:{profileCheckInMessageWindow:'ONLY_ME'}})
    assert.equal((await call(otherToken)).body.pagination.total,0)
    assert.equal((await call(ownerToken)).body.pagination.total,18)
    await prisma.userPrivacySetting.update({where:{userId:owner},data:{profileCheckInMessageWindow:'ALL'}})
    await prisma.user.update({where:{id:owner},data:{uid:456}})
    assert.equal((await call(otherToken,100)).status,404)
    assert.equal((await call(otherToken,456,1,other)).status,404)
    assert.equal((await call(otherToken,456)).body.pagination.total,14)
    assert.equal(await prisma.dailyMessage.count(),20)
  }finally{await prisma.$disconnect()}
})
