import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { composerDraftIdForPost, finalizeComposerDraft, isComposerSubmissionRecorded, lockComposerOwner } from '../lib/post-composer-lifecycle'
import { postIdForCreateRequest } from '../lib/post-create-request'

const qa = process.env.POST_COMPOSER_QA_MYSQL_URL
test('composer transactions preserve other drafts and reject the late writer after publish', { skip: !qa }, async () => {
  const url = new URL(qa!)
  assert.equal(url.protocol,'mysql:')
  assert.equal(url.hostname,'127.0.0.1')
  assert.match(url.pathname, /(?:qa|test)/i)
  const db = new PrismaClient({ datasources: { db: { url: qa } } })
  const suffix = randomUUID().slice(0,12)
  const user = 'qa-cmp-' + suffix
  const other = 'qa-other-' + suffix
  const board = 'qa-board-' + suffix
  const pid = postIdForCreateRequest(user, randomUUID())!
  const scheduledId = postIdForCreateRequest(user, randomUUID())!
  const did = composerDraftIdForPost(pid)
  const draftFields = { title:'Isolated test',content:'body',imageUrls:[] as string[] }
  try {
    for (const id of [user, other]) {
      await db.user.create({ data:{id,username:id,usernameNormalized:id,nickname:id,passwordHash:'not-a-login-hash'} })
    }
    await db.board.create({ data:{id:board,name:board,slug:board} })
    const distinct = await db.postDraft.create({data:{...draftFields,userId:other}})
    assert.equal(distinct.publishSettings, null, 'legacy draft can omit the new nullable column')
    const settings = { visibility:'PRIVATE', mode:'SCHEDULED', scheduledLocal:'2026-12-09T09:30' }
    await db.postDraft.update({where:{id:distinct.id},data:{publishSettings:settings}})
    const olderWriter = await db.postDraft.update({where:{id:distinct.id},data:{content:distinct.content}})
    assert.deepEqual(olderWriter.publishSettings, settings, 'older app write can omit settings without clearing them')
    await assert.rejects(db.$transaction(async tx => {
      await lockComposerOwner(tx,user)
      const draft = await tx.postDraft.create({data:{...draftFields,userId:user,id:did}})
      assert.equal((await finalizeComposerDraft(tx,user,{id:draft.id,version:draft.version,updatedAt:draft.updatedAt})).count,1)
      throw new Error('fixture-rollback')
    }), /fixture-rollback/)
    assert.equal(await db.postDraft.findUnique({where:{id:did}}),null)
    const original = await db.postDraft.create({data:{...draftFields,userId:user,id:did}})
    await db.postDraft.update({where:{id:did},data:{title:'Other tab changed this',version:{increment:1}}})
    assert.equal((await db.$transaction(tx=>finalizeComposerDraft(tx,user,{id:original.id,version:original.version,updatedAt:original.updatedAt}))).count,0)
    const acknowledged = await db.postDraft.findUniqueOrThrow({where:{id:did},select:{id:true,version:true,updatedAt:true}})
    const publish = async () => db.$transaction(async tx => {
      await lockComposerOwner(tx,user)
      await tx.post.create({data:{id:pid,authorId:user,boardId:board,title:'First',content:'body'}})
      assert.equal((await finalizeComposerDraft(tx,user,acknowledged)).count,1)
    })
    let locked: () => void = () => {}
    let proceed: () => void = () => {}
    const ready = new Promise<void>(resolve=>{locked=resolve})
    const barrier = new Promise<void>(resolve=>{proceed=resolve})
    const uploading = db.$transaction(async tx => {
      await lockComposerOwner(tx,user)
      locked()
      await barrier
    })
    await ready
    const publication = publish()
    // Queue the write after starting publication while both wait for the same owner.
    const wait = () => new Promise(resolve=>setTimeout(resolve,50))
    await wait()
    const lateResult = db.$transaction(async tx => {
      await lockComposerOwner(tx,user)
      return isComposerSubmissionRecorded(tx,user,pid)
    })
    proceed()
    await Promise.all([publication,uploading])
    assert.equal(await lateResult,true)
    assert.equal(await db.postDraft.findUnique({where:{id:did}}),null)
    assert.ok(await db.postDraft.findUnique({where:{id:distinct.id}}))
    // A scheduled submission consumes only its linked snapshot too.
    await db.$transaction(async tx => {
      await lockComposerOwner(tx,user)
      const scheduled = await tx.postDraft.create({data:{...draftFields,userId:user,id:composerDraftIdForPost(scheduledId)}})
      await tx.post.create({data:{id:scheduledId,authorId:user,boardId:board,title:'Scheduled',content:'body',status:'DRAFT',publicationStatus:'SCHEDULED',scheduledPublishAt:new Date(Date.now()+3600000)}})
      assert.equal((await finalizeComposerDraft(tx,user,{id:scheduled.id,version:scheduled.version,updatedAt:scheduled.updatedAt})).count,1)
    })
    assert.ok(await db.postDraft.findUnique({where:{id:distinct.id}}))
  } finally {
    await db.post.deleteMany({where:{id:{in:[pid,scheduledId]},authorId:user}})
    await db.postDraft.deleteMany({where:{userId:{in:[user,other]}}})
    await db.board.deleteMany({where:{id:board}})
    await db.user.deleteMany({where:{id:{in:[user,other]}}})
    await db.$disconnect()
  }
})
