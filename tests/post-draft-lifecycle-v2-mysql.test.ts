import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

const url = process.env.POST_DRAFT_LIFECYCLE_QA_URL
test('V2 draft API: exact ownership, safe legacy import, batch CAS, real publish and async recovery', {skip:!url}, async () => {
  const endpoint = new URL(url!)
  assert.equal(endpoint.protocol,'mysql:')
  assert.equal(endpoint.hostname,'127.0.0.1')
  assert.match(endpoint.pathname,/^\/[^/]*_qa$/)
  assert.equal(process.env.DATABASE_URL,url)
  process.env.MOBILE_ACCESS_TOKEN_SECRET='draft-qa-'+randomUUID()
  process.env.TRUSTED_CLIENT_IP_SOURCE='nginx'
  process.env.IP_LOCATION_API_URL='http://127.0.0.1:1/{ip}'
  const {prisma} = await import('../lib/prisma')
  const {createMobileAccessToken} = await import('../lib/mobile-auth')
  const drafts = await import('../app/api/posts/draft/route')
  const publication = await import('../app/api/posts/route')
  const {activeLifecycleDraftReferencesMedia, checkPublishDraft, commitDraftPublication, settleSubmittedDraft} = await import('../lib/post-draft-lifecycle-v2')
  const {lockComposerOwner} = await import('../lib/post-composer-lifecycle')
  const {reconcileOneWebVideoSubmission} = await import('../lib/web-post-video-reconcile')
  const slug = 'qa-draft-'+randomUUID()
  const other = slug+'-b'
  const tokens = new Map<string,string>()
  const body = {boardId:slug,title:'QA original draft',content:'A synthetic draft for lifecycle verification.',imageUrls:[]}
  const send = async (method:'GET'|'PUT'|'DELETE'|'POST', uid:string, input?: unknown, options?:{legacy?:boolean; query?:string; headers?:Record<string,string>}) => {
    const headers = {authorization:'Bearer '+tokens.get(uid),origin:'http://localhost','X-ECFC-Client-IP':uid === slug?'198.51.100.9':'198.51.100.10',
      'content-type':'application/json',...(!options?.legacy ? {'X-Post-Draft-Lifecycle':'2'} : {}),...options?.headers}
    const req = new Request('http://localhost/api/posts'+(method==='POST'?'':'/draft')+(options?.query??''), {method,headers,
      ...(input!==undefined ? {body:JSON.stringify(input)} : {})})
    const response = await (method==='POST' ? publication.POST(req) : drafts[method](req))
    assert.ok(response, 'actual handler must return a response')
    return response
  }
  try {
    await prisma.board.create({data:{id:slug,name:slug,slug,isActive:true}})
    for(const id of [slug,other]){
      await prisma.user.create({data:{id,username:id,usernameNormalized:id,nickname:id,passwordHash:'fixture-not-valid'}})
      await prisma.profile.create({data:{userId:id,displayName:'Draft synthetic fixture'}})
      const sid=randomUUID()
      await prisma.mobileAuthSession.create({data:{id:sid,userId:id,refreshTokenHash:randomUUID(),expiresAt:new Date(Date.now()+3600_000)}})
      tokens.set(id,await createMobileAccessToken(id,sid))
    }
    delete process.env.POST_DRAFT_LIFECYCLE_V2
    assert.equal((await send('GET',slug)).status,404)
    assert.equal((await send('PUT',slug,{...body,expectedVersion:null},{legacy:true})).status,200)
    process.env.POST_DRAFT_LIFECYCLE_V2='1'
    assert.equal((await send('GET',slug)).status,404)
    assert.equal((await send('PUT',other,{...body,expectedVersion:null},{legacy:true})).status,200)
    assert.equal((await send('DELETE',other,undefined,{legacy:true})).status,200)
    const enroll = async (id:string,confirm:unknown)=>{
      const result=await drafts.POST(new Request('http://localhost/api/posts/draft',{method:'POST',headers:{authorization:'Bearer '+tokens.get(id),origin:'http://localhost','X-Post-Draft-Lifecycle':'2','content-type':'application/json'},body:JSON.stringify(confirm)}))
      assert.ok(result,'actual enrollment handler must return a response')
      return result
    }
    assert.equal((await enroll(slug,{confirm:true})).status,400)
    assert.equal(await prisma.postDraftLifecycleEnrollment.count(),0)
    const enrollment = await Promise.all([enroll(slug,{confirm:'ENABLE_V2'}),enroll(slug,{confirm:'ENABLE_V2'})])
    assert.ok(enrollment.every(x=>x.status===200))
    assert.equal(await prisma.postDraftLifecycleEnrollment.count({where:{userId:slug}}),1)
    assert.equal((await send('GET',slug,undefined,{legacy:true})).status,409)
    assert.equal((await send('DELETE',slug,undefined,{legacy:true})).status,409)
    assert.ok(await prisma.postDraft.findUnique({where:{userId:slug}}))
    assert.equal((await send('POST',slug,body,{legacy:true})).status,409)
    assert.equal(await prisma.post.count({where:{authorId:slug}}),0)
    assert.equal((await enroll(other,{confirm:'ENABLE_V2'})).status,200)
    const original=(await (await send('GET',slug)).json()).legacyDraft
    assert.equal(original.title,body.title)
    const r=await send('PUT',slug,{...body,title:'do not copy me',draftId:original.id,expectedVersion:original.version,adoptLegacy:true})
    assert.equal(r.status,200)
    assert.equal((await r.json()).draft.draft.title,body.title)
    assert.equal((await send('DELETE',slug,undefined,{legacy:true})).status,409)
    assert.equal((await send('PUT',slug,{...body,expectedVersion:null},{legacy:true})).status,409)
    assert.deepEqual((await (await send('GET',other,undefined,{query:'?id='+original.id})).json()).drafts,[])
    const liveId = randomUUID()
    const liveMarker = '[[live-photo:'+liveId+']]'
    await prisma.livePhotoAsset.create({data:{id:liveId,ownerId:slug,requestKey:randomUUID(),sourceCoverKey:'fixture-only-cover',
      sourceVideoKey:'fixture-only-video',status:'READY',stage:'ready',pairing:'MANUAL'}})
    const protectedDraftId=randomUUID()
    assert.equal((await send('PUT',other,{...body,draftId:protectedDraftId,expectedVersion:null,imageUrls:[liveMarker]})).status,409)
    assert.equal((await send('PUT',slug,{...body,draftId:protectedDraftId,expectedVersion:null,imageUrls:[liveMarker]})).status,200)
    assert.equal(await activeLifecycleDraftReferencesMedia(prisma,slug,'live',liveMarker),true)
    assert.equal(await activeLifecycleDraftReferencesMedia(prisma,other,'live',liveMarker),false)
    assert.equal(await activeLifecycleDraftReferencesMedia(prisma,slug,'live',liveMarker.replace(liveId,liveId.slice(1))),false)
    const {deleteLivePhotoAsset}=await import('../lib/live-photo-service')
    await assert.rejects(deleteLivePhotoAsset(liveId,slug),{code:'STILL_REFERENCED'})
    assert.equal((await send('DELETE',slug,{drafts:[{id:protectedDraftId,version:1}]})).status,200)
    assert.equal(await activeLifecycleDraftReferencesMedia(prisma,slug,'live',liveMarker),false)
    // Do not execute provider cleanup in this synthetic database fixture.
    const videoId=randomUUID()
    await prisma.webPostVideoAsset.create({data:{id:videoId,ownerId:slug,requestId:randomUUID(),state:'READY',rawKey:'web-post-video/raw/'+videoId,
      videoKey:'web-post-video/ready/'+videoId+'/'+randomUUID()+'/video.mp4',
      coverKey:'web-post-video/ready/'+videoId+'/'+randomUUID()+'/cover.webp',
      reservedBytes:100,partBytes:100,partCount:1,expiresAt:new Date(Date.now()+1000_000),nextAttemptAt:new Date()}})
    const videoDraft=randomUUID()
    assert.equal((await send('PUT',slug,{...body,draftId:videoDraft,expectedVersion:null,videoAssetIds:[videoId]})).status,200)
    const expireVideo=()=>prisma.webPostVideoAsset.update({where:{id:videoId},data:{expiresAt:new Date(Date.now()-60_000)}})
    await expireVideo()
    const {cleanupOneWebPostVideo}=await import('../lib/web-post-video-cleanup')
    const cleared:string[]=[]
    const fakeStorage={abort:async(key:string)=>{cleared.push(key)},deleteRaw:async(key:string)=>{cleared.push(key)},
      deleteRendition:async(key:string)=>{cleared.push(key)}}
    assert.equal(await cleanupOneWebPostVideo(fakeStorage),'idle')
    assert.deepEqual(cleared,[])
    assert.equal((await send('DELETE',slug,{drafts:[{id:videoDraft,version:1}]})).status,200)
    await expireVideo()
    assert.equal(await cleanupOneWebPostVideo(fakeStorage),'cleaned')
    assert.equal(cleared.length,3)

    const id=randomUUID()
    assert.equal((await send('PUT',slug,{...body,draftId:id,expectedVersion:null})).status,200)
    const selection={drafts:[{id,version:1},{id:original.id,version:999}]}
    assert.equal((await send('DELETE',other,selection)).status,409)
    assert.equal((await send('DELETE',slug,selection)).status,409)
    assert.equal((await (await send('GET',slug)).json()).drafts.length,2)
    selection.drafts[1].version=original.version
    assert.equal((await send('DELETE',slug,selection)).status,200)
    assert.equal((await send('DELETE',slug,selection)).status,200)
    assert.equal((await send('PUT',slug,{...body,draftId:id,expectedVersion:null})).status,409)
    assert.equal((await send('PUT',slug,{...body,title:'offline stale autosave',draftId:id,expectedVersion:1})).status,409)
    assert.equal((await (await send('GET',slug,undefined,{query:'?id='+id})).json()).drafts[0].state,'DELETED')
    const scopedGif = 'https://ecfc-1306412725.cos.ap-guangzhou.myqcloud.com/content/'+slug+'/post-gif/'+randomUUID()+'/motion-original.gif'
    const scopedBody={...body,imageUrls:[scopedGif]}
    const publishId=randomUUID()
    assert.equal((await send('PUT',other,{...scopedBody,draftId:publishId,expectedVersion:null})).status,400)
    assert.equal((await send('POST',other,scopedBody,{legacy:true})).status,400)
    assert.equal((await send('PUT',slug,{...scopedBody,draftId:publishId,expectedVersion:null})).status,200)
    const savedGif=(await (await send('GET',slug,undefined,{query:'?id='+publishId})).json()).drafts[0]
    assert.deepEqual(savedGif.draft.imageUrls,[scopedGif])
    const submit=(key:string,version=1) => send('POST',slug,scopedBody,{headers:{'X-Post-Draft-Id':publishId,'X-Post-Draft-Version':String(version),'X-Post-Create-Key':key}})
    const key=randomUUID()
    const results=await Promise.all([submit(key),submit(key)])
    assert.ok(results.every(x=>[200,201].includes(x.status)),await Promise.all(results.map(async x=>x.status+':'+await x.clone().text())).then(v=>v.join('; ')))
    assert.equal(await prisma.post.count({where:{authorId:slug}}),1)
    const scopedPublished=await prisma.postDraftLifecycle.findUniqueOrThrow({where:{id:publishId}})
    assert.equal(scopedPublished.state,'PUBLISHED')
    assert.equal((await prisma.postMedia.findFirst({where:{postId:scopedPublished.postId!,type:'IMAGE'},select:{url:true}}))?.url,scopedGif)
    assert.equal((await send('PUT',slug,{...body,title:'offline stale autosave',draftId:publishId,expectedVersion:1})).status,409)
    assert.equal((await send('PUT',slug,{...body,draftId:publishId,expectedVersion:null})).status,409)
    const publishedTombstone=(await (await send('GET',slug,undefined,{query:'?id='+publishId})).json()).drafts[0]
    assert.equal(publishedTombstone.state,'PUBLISHED')
    assert.equal(await prisma.post.count({where:{authorId:slug}}),1)
    assert.equal((await submit(randomUUID())).status,409)
    const asyncId=randomUUID()
    const pending={id:asyncId,version:1}
    assert.equal((await send('PUT',slug,{...body,draftId:asyncId,expectedVersion:null})).status,200)
    const seedHidden = async (postId:string,ids:string[]) => {
      await prisma.post.create({data:{id:postId,authorId:slug,boardId:slug,title:body.title,content:body.content,
        status:'DRAFT',publicationStatus:'WAITING_REVIEW',moderationStatus:'APPROVED',publishedAt:null}})
      await prisma.webPostVideoSubmission.create({data:{postId,assetIds:ids,requiresReview:false,topicNames:[],nextCheckAt:new Date(Date.now()-1000)}})
    }
    const attempt=randomUUID()
    await seedHidden(attempt,[randomUUID()])
    await prisma.$transaction(async tx=>{
      assert.equal(await checkPublishDraft(tx,slug,pending,attempt),'allowed')
      await commitDraftPublication(tx,slug,pending,attempt,true)
    })
    assert.equal((await send('DELETE',slug,{drafts:[{id:asyncId,version:2}]})).status,409)
    assert.equal(await reconcileOneWebVideoSubmission(),'failed')
    assert.equal((await prisma.webPostVideoSubmission.findUniqueOrThrow({where:{postId:attempt}})).state,'FAILED')
    let active=await prisma.postDraftLifecycle.findUniqueOrThrow({where:{id:asyncId}})
    assert.equal(active.state,'ACTIVE')
    assert.equal(JSON.parse(active.payload).title,body.title)
    const next=randomUUID()
    await seedHidden(next,[])
    // Disable new submissions while worker settles a previously accepted attempt.
    await prisma.$transaction(async tx=>{await checkPublishDraft(tx,slug,{id:asyncId,version:active.version},next)
      await commitDraftPublication(tx,slug,{id:asyncId,version:active.version},next,true)})
    delete process.env.POST_DRAFT_LIFECYCLE_V2
    assert.equal((await send('PUT',slug,{...body,draftId:randomUUID(),expectedVersion:null})).status,404)
    assert.equal((await send('GET',slug,undefined,{legacy:true})).status,409)
    await prisma.$transaction(async tx=>{await lockComposerOwner(tx,slug)
      await settleSubmittedDraft(tx,slug,attempt,true)})
    assert.equal(await reconcileOneWebVideoSubmission(),'advanced')
    assert.equal((await prisma.webPostVideoSubmission.findUniqueOrThrow({where:{postId:next}})).state,'READY')
    active=await prisma.postDraftLifecycle.findUniqueOrThrow({where:{id:asyncId}})
    assert.equal(active.state,'PUBLISHED'); assert.equal(active.payload,'{}')
    assert.equal((await (await send('GET',slug,undefined,{query:'?id='+asyncId})).json()).writesEnabled,false)
  } finally {
    delete process.env.POST_DRAFT_LIFECYCLE_V2
    await prisma.post.deleteMany({where:{authorId:{in:[slug,other]}}})
    await prisma.board.deleteMany({where:{id:slug}})
    await prisma.webPostVideoAsset.deleteMany({where:{ownerId:slug}})
    await prisma.livePhotoAsset.deleteMany({where:{ownerId:slug}})
    await prisma.user.deleteMany({where:{id:{in:[slug,other]}}})
    await prisma.$disconnect()
  }
})
