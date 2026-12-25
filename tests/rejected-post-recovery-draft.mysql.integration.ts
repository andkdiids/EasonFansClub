import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { getRejectedPostRecoveryDraft, loadRejectedPostRecovery, saveRejectedPostRecoveryDraft } from '@/lib/rejected-post-recovery-draft'

const testUrl=process.env.REJECTION_RECOVERY_TEST_DATABASE_URL
const docs=(text:string)=>({type:'doc',content:[{type:'paragraph',content:[{type:'text',text,marks:[{type:'bold'}]},{type:'image',attrs:{src:'/media/original.png'}}]}]})

test('MySQL: complete owner recovery is durable and atomically cancels only its exact rejection, with no edits to original or ordinary drafts',{
  skip:!testUrl,timeout:60_000,
},async()=>{
  const url=new URL(testUrl!)
  assert.equal(url.protocol,'mysql:')
  assert.equal(url.hostname,'127.0.0.1')
  assert.equal(url.username,'fixture')
  assert.equal(url.pathname,'/ecfc_rejection_recovery_test')
  assert.ok(url.port&&url.port!=='3306')
  const db=new PrismaClient({datasources:{db:{url:url.href}}})
  const previous=process.env.POST_REJECTION_RETENTION_ENABLED
  const now=new Date(),rejectedAt=new Date(now.getTime()-3000),notice=new Date(now.getTime()-2000),revision=new Date(now.getTime()-2500)
  const expiry=new Date(rejectedAt.getTime()+24*3600_000)
  const owner={postId:'post',authorId:'owner',expectedPostUpdatedAt:revision,expectedRejectedAt:rejectedAt,expectedNoticeCommittedAt:notice}
  const eligible=async(post:string)=>(await db.$queryRaw<Array<{nextEligibleAt:Date|null}>>`SELECT nextEligibleAt FROM PostRejectionRetention WHERE postId=${post}`)[0].nextEligibleAt
  const draftCount=async()=>Number((await db.$queryRaw<Array<{n:bigint}>>`SELECT COUNT(*) AS n FROM PostRejectedRecoveryDraft`)[0].n)
  const originals=async()=>[await db.$queryRaw`SELECT * FROM \`Post\` WHERE id='post'`,await db.$queryRaw`SELECT * FROM PostMedia WHERE postId='post' ORDER BY sortOrder`,await db.$queryRaw`SELECT * FROM PostDraft`]
  try{
    const [tables]=await db.$queryRaw<Array<{n:bigint}>>`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE()`
    assert.equal(Number(tables.n),0,'must use a dedicated blank fixture schema')
    await db.$executeRaw`CREATE TABLE \`Post\` (id VARCHAR(191) PRIMARY KEY,authorId VARCHAR(191) NOT NULL,title VARCHAR(191),content TEXT,richContent JSON,moderationStatus VARCHAR(20),reviewedAt DATETIME(3),updatedAt DATETIME(3),isDeleted BOOL DEFAULT 0,boardId VARCHAR(191) DEFAULT 'oldboard',visibility VARCHAR(20) DEFAULT 'PRIVATE',publicationStatus VARCHAR(20) DEFAULT 'SCHEDULED',scheduledPublishAt DATETIME(3),expiryType VARCHAR(20) DEFAULT 'CUSTOM',expiresAt DATETIME(3),stickerId VARCHAR(191),concertShowId VARCHAR(191),contentType VARCHAR(20) DEFAULT 'NORMAL') DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    await db.$executeRaw`CREATE TABLE PostMedia (id VARCHAR(191) PRIMARY KEY,postId VARCHAR(191),url VARCHAR(191),type VARCHAR(20),sortOrder INT,livePhotoId VARCHAR(191), KEY media_idx(postId,sortOrder))`
    await db.$executeRaw`CREATE TABLE Topic (id VARCHAR(191) PRIMARY KEY,name VARCHAR(191))`
    await db.$executeRaw`CREATE TABLE PostTopic (postId VARCHAR(191),topicId VARCHAR(191))`
    await db.$executeRaw`CREATE TABLE Poll (id VARCHAR(191) PRIMARY KEY,postId VARCHAR(191) UNIQUE)`
    await db.$executeRaw`CREATE TABLE Board (id VARCHAR(191) PRIMARY KEY,isActive BOOL,slug VARCHAR(191))`
    await db.$executeRaw`CREATE TABLE PostDraft (userId VARCHAR(191) PRIMARY KEY,content TEXT)`
    for(const name of ['20261216205900_add_post_rejection_retention','20261217115500_add_post_rejected_recovery_draft','20261217150000_add_rejected_post_full_recovery_snapshot']){
      for(const fragment of readFileSync('prisma/migrations/'+name+'/migration.sql','utf8').replace(/^--.*$/gm,'').split(';'))
        if(fragment.trim())await db.$executeRawUnsafe(fragment.trim())
    }
    await db.$executeRaw`INSERT INTO PostDraft VALUES ('owner','ordinary draft, untouched')`
    await db.$executeRaw`INSERT INTO Board VALUES ('active',1,'ordinary'),('disabled',0,'inactive'),('announcement-only',1,'announcements')`
    await db.$executeRaw`INSERT INTO Topic VALUES ('old-topic','old')`
    await db.$executeRaw`INSERT INTO Poll VALUES ('keep-poll','post')`
    for(const postId of ['post','other','stale','legacy','raced','rollback','expired']){
      const rich=JSON.stringify(docs('original body'))
      const at=postId==='expired'?new Date(rejectedAt.getTime()-25*3600_000):rejectedAt
      const noticed=postId==='expired'?new Date(at.getTime()+500):notice
      const due=new Date(at.getTime()+24*3600_000)
      const author=postId==='other'?'another':'owner'
      await db.$executeRaw`INSERT INTO \`Post\` (id,authorId,title,content,richContent,moderationStatus,reviewedAt,updatedAt,scheduledPublishAt,expiresAt)
        VALUES (${postId},${author},'original title','original body',${rich},'REJECTED',${at},${revision},${expiry},${expiry})`
      await db.$executeRaw`INSERT INTO PostRejectionRetention (postId,rejectedAt,recoverableUntil,nextEligibleAt,noticeCommittedAt) VALUES (${postId},${at},${due},${due},${noticed})`
      await db.$executeRaw`INSERT INTO PostTopic VALUES (${postId},'old-topic')`
      await db.$executeRaw`INSERT INTO PostMedia VALUES (${postId+'-photo'},${postId},'/media/original.png','IMAGE',0,NULL),(${postId+'-video'},${postId},'/media/video','VIDEO',1,NULL),(${postId+'-live'},${postId},'/media/live','LIVE_PHOTO',2,'live-id')`
    }
    delete process.env.POST_REJECTION_RETENTION_ENABLED
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db,{...owner,expectedVersion:null,snapshot:{}}),{status:'disabled'})
    process.env.POST_REJECTION_RETENTION_ENABLED='true'
    assert.equal(await loadRejectedPostRecovery(db,{...owner,postId:'other'}),null)
    const input=async(postId:string,scope=owner)=>{
      const cold=await loadRejectedPostRecovery(db,{...scope,postId})
      assert(cold)
      return {sourceToken:cold.sourceToken,title:'new title',content:'updated body',richContent:docs('updated body'),boardId:'active',visibility:'PRIVATE',
        attachmentIds:[postId+'-video',postId+'-live',postId+'-photo'],removedAttachmentIds:[],topicNames:['new']}
    }
    const expiredAt=new Date(rejectedAt.getTime()-25*3600_000)
    const expired={...owner,postId:'expired',expectedRejectedAt:expiredAt,expectedNoticeCommittedAt:new Date(expiredAt.getTime()+500)}
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...expired,expectedVersion:null,snapshot:await input('expired',expired)})).status,'expired')
    assert((await eligible('expired'))!.getTime()<now.getTime())
    const snapshot=await input('post')
    const edit={...owner,expectedVersion:null,snapshot}
    const before=await originals()
    assert.equal(await draftCount(),0)
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,snapshot:{title:'title only'}})).status,'invalid')
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,snapshot:{...snapshot,richContent:null}})).status,'invalid')
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,snapshot:{...snapshot,attachmentIds:['other-photo','post-video','post-live']}})).status,'invalid')
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,snapshot:{...snapshot,boardId:'disabled'}})).status,'invalid')
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,snapshot:{...snapshot,boardId:'announcement-only'}})).status,'invalid')
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,authorId:'another'})).status,'unavailable')
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,expectedNoticeCommittedAt:rejectedAt})).status,'unavailable')
    const original=(await loadRejectedPostRecovery(db,owner))!.source
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,snapshot:{...snapshot,title:original.title,content:original.content,richContent:original.richContent,boardId:original.boardId,topicNames:original.topicNames,attachmentIds:original.media.map(m=>m.id)}})).status,'unchanged')
    assert.equal(await draftCount(),0)
    assert.equal((await eligible('post'))?.getTime(),expiry.getTime())

    const saved=await saveRejectedPostRecoveryDraft(db,edit)
    assert.equal(saved.status,'saved')
    if(saved.status!=='saved')throw Error(JSON.stringify(saved))
    assert.equal(saved.draft.snapshot.immutable.pollId,'keep-poll')
    assert.equal(saved.draft.snapshot.immutable.scheduledPublishAt,expiry.toISOString())
    assert.deepEqual(saved.draft.snapshot.attachmentIds,snapshot.attachmentIds)
    assert.deepEqual(await getRejectedPostRecoveryDraft(db,owner),saved.draft)
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db,edit),saved)
    assert.equal(await eligible('post'),null)
    assert.deepEqual(await originals(),before)
    assert.equal(await getRejectedPostRecoveryDraft(db,{...owner,authorId:'another'}),null)
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,snapshot:{...snapshot,title:'concurrent edit'}})).status,'conflict')
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,expectedVersion:1,snapshot:{...snapshot,title:'incremented'}})).status,'saved')
    assert.equal((await getRejectedPostRecoveryDraft(db,owner))?.version,2)
    // Explicitly restoring the original content over a prior saved draft is
    // a new durable version, not an unchanged reply leaving stale edits.
    const originalSnapshot={...snapshot,title:original.title,content:original.content,richContent:original.richContent,
      boardId:original.boardId,topicNames:original.topicNames,attachmentIds:original.media.map(m=>m.id),removedAttachmentIds:[]}
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...edit,expectedVersion:1,snapshot:originalSnapshot})).status,'conflict')
    const reverted=await saveRejectedPostRecoveryDraft(db,{...edit,expectedVersion:2,snapshot:originalSnapshot})
    assert.equal(reverted.status,'saved')
    assert.equal((await getRejectedPostRecoveryDraft(db,owner))?.version,3)
    assert.equal((await getRejectedPostRecoveryDraft(db,owner))?.snapshot.title,original.title)
    assert.equal(await eligible('post'),null)
    assert.deepEqual(await originals(),before)

    const staleEdit={...edit,postId:'stale',snapshot:await input('stale')}
    await db.$executeRaw`UPDATE PostMedia SET type='IMAGE',livePhotoId=NULL WHERE id='stale-live'`
    assert.equal((await saveRejectedPostRecoveryDraft(db,staleEdit)).status,'conflict')
    assert.equal((await eligible('stale'))?.getTime(),expiry.getTime())

    // Old preview-build partial overrides are not accepted as complete drafts.
    await db.$executeRaw`INSERT INTO PostRejectedRecoveryDraft (postId,rejectedAt,noticeCommittedAt,postUpdatedAt,titleOverride,version,savedAt)
      VALUES ('legacy',${rejectedAt},${notice},${revision},'legacy override',1,${now})`
    await db.$executeRaw`UPDATE PostRejectionRetention SET nextEligibleAt=NULL WHERE postId='legacy'`
    assert.equal(await getRejectedPostRecoveryDraft(db,{...owner,postId:'legacy'}),null)

    const raced={...edit,postId:'raced',snapshot:await input('raced')}
    let locked!:()=>void,proceed!:()=>void
    const acquired=new Promise<void>(res=>{locked=res}),release=new Promise<void>(res=>{proceed=res})
    const approve=db.$transaction(async tx=>{
      await tx.$executeRaw`UPDATE \`Post\` SET moderationStatus='APPROVED' WHERE id='raced'`
      locked()
      await release
    })
    await acquired
    const saving=saveRejectedPostRecoveryDraft(db,raced)
    proceed()
    await approve
    assert.equal((await saving).status,'unavailable')
    assert.equal((await eligible('raced'))?.getTime(),expiry.getTime())

    const nextRejectedAt=new Date(now.getTime()-1000),nextNoticedAt=now,nextExpiry=new Date(nextRejectedAt.getTime()+24*3600_000)
    await db.$transaction(async tx=>{
      await tx.$executeRaw`UPDATE \`Post\` SET reviewedAt=${nextRejectedAt} WHERE id='post'`
      await tx.$executeRaw`UPDATE PostRejectionRetention SET rejectedAt=${nextRejectedAt},noticeCommittedAt=${nextNoticedAt},
        recoverableUntil=${nextExpiry},nextEligibleAt=${nextExpiry} WHERE postId='post'`
    })
    assert.equal((await saveRejectedPostRecoveryDraft(db,edit)).status,'unavailable')
    assert.equal(await getRejectedPostRecoveryDraft(db,owner),null)
    assert.equal((await eligible('post'))?.getTime(),nextExpiry.getTime())
    const nextScope={...owner,expectedRejectedAt:nextRejectedAt,expectedNoticeCommittedAt:nextNoticedAt}
    assert.equal((await saveRejectedPostRecoveryDraft(db,{...nextScope,expectedVersion:null,snapshot:await input('post',nextScope)})).status,'saved')
    assert.equal((await getRejectedPostRecoveryDraft(db,nextScope))?.version,1)

    const rollback={...edit,postId:'rollback',snapshot:await input('rollback')}
    const count=await draftCount()
    await db.$executeRaw`UPDATE PostRejectionRetention SET editLeaseUntil=recoverableUntil WHERE postId='rollback'`
    await db.$executeRaw`ALTER TABLE PostRejectionRetention ADD CONSTRAINT fixture_refuses_cancellation CHECK (editLeaseUntil IS NULL OR nextEligibleAt IS NOT NULL)`
    await assert.rejects(saveRejectedPostRecoveryDraft(db,rollback))
    assert.equal(await draftCount(),count)
    assert.equal((await eligible('rollback'))?.getTime(),expiry.getTime())
  }finally{
    if(previous===undefined)delete process.env.POST_REJECTION_RETENTION_ENABLED
    else process.env.POST_REJECTION_RETENTION_ENABLED=previous
    await db.$disconnect()
  }
})
