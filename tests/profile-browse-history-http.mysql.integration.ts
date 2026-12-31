import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'

const database = process.env.POST_BROWSE_HISTORY_TEST_DATABASE_URL
const url = database ? new URL(database) : null
if (url && (url.protocol !== 'mysql:' || url.hostname !== '127.0.0.1' || url.port !== '33453' || url.pathname !== '/ecfc_native_browse_history_qa' || url.username !== 'root')) throw new Error('Expected isolated loopback browse QA database')

test('actual HTTP detail permit, native browse history and account/privacy isolation', { skip: !url, timeout: 120000 }, async t => {
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomBytes(48).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(48).toString('hex')
  // GET status needs an executable probe path, but this fixture never invokes it or COS.
  process.env.WEB_POST_VIDEO_PROCESSOR_READY = '1'
  process.env.WEB_POST_VIDEO_FFPROBE_PATH = process.execPath
  process.env.POST_COMPOSER_MEDIA_ORDER = '1'
  for (const prefix of ['WEB_POST_VIDEO_COS_', 'TENCENT_COS_', 'COS_']) {
    for (const field of ['BUCKET','REGION','SECRET_ID','SECRET_KEY','TOKEN','SESSION_TOKEN']) delete process.env[prefix+field]
  }
  const { prisma } = await import('../lib/prisma')
  assert.equal(await prisma.user.count(), 0, 'expected isolated empty QA database')
  const { createMobileAccessToken } = await import('../lib/mobile-auth')
  const { invalidateCurrentUserCache } = await import('../lib/auth')
  const { middleware } = await import('../middleware')
  const { NextRequest } = await import('next/server')
  const detail = await import('../app/api/posts/[postId]/route')
  const history = await import('../app/api/profile/view-history/route')
  const relation = await import('../app/api/users/[userId]/relationship/route')
  const followers = await import('../app/api/users/[userId]/followers/route')
  const following = await import('../app/api/users/[userId]/following/route')
  const follow = await import('../app/api/users/[userId]/follow/route')
  const remark = await import('../app/api/friends/[userId]/remark/route')
  const me = await import('../app/api/users/me/route')
  const video = await import('../app/api/media/post-video/upload/route')
  const musicSong = await import('../app/api/music/songs/[songId]/route')
  const musicAlbum = await import('../app/api/music/albums/[albumId]/route')
  const musicPlayback = await import('../app/api/music/songs/[songId]/playback/route')
  const musicAudio = await import('../app/api/music/songs/[songId]/playback/audio/route')
  const users: string[] = [], posts: string[] = [], videos: string[] = []
  let board = '', origin = '', fixtureMusicAlbum = ''
  const suffix = randomUUID()
  t.after(async () => {
    if (fixtureMusicAlbum) {
      await prisma.musicSong.deleteMany({where:{albumId:fixtureMusicAlbum}})
      await prisma.musicAlbum.delete({where:{id:fixtureMusicAlbum}})
    }
    await prisma.webPostVideoAsset.deleteMany({where:{id:{in:videos}}})
    await prisma.post.deleteMany({ where: { id: { in: posts } } })
    if (board) await prisma.board.deleteMany({ where: { id: board } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.$disconnect()
  })
  const server = createServer(async (incoming, outgoing) => {
    try {
      const headers = new Headers()
      for (const [name,value] of Object.entries(incoming.headers)) if (typeof value === 'string') headers.set(name,value)
      const request = new Request(origin + incoming.url, {
        method: incoming.method, headers, ...(incoming.method === 'GET' || incoming.method === 'HEAD' ? {} : { body: Readable.toWeb(incoming) as ReadableStream, duplex: 'half' }),
      } as RequestInit)
      const ingress = await middleware(new NextRequest(request.url, { method: request.method, headers }))
      const path = new URL(request.url).pathname
      const postId = /^\/api\/posts\/([^/]+)$/.exec(path)?.[1]
      const music = /^\/api\/music\/songs\/([^/]+)(?:\/(playback(?:\/audio)?))?$/.exec(path)
      const albumId = /^\/api\/music\/albums\/([^/]+)$/.exec(path)?.[1]
      const musicContext = {params:Promise.resolve({songId:music?.[1]||''})}
      const social = /^\/api\/users\/([^/]+)\/(relationship|followers|following|follow)$/.exec(path)
      const remarkId = /^\/api\/friends\/([^/]+)\/remark$/.exec(path)?.[1]
      const socialContext = {params:Promise.resolve({userId:social?.[1]||''})}
      const response = ingress.headers.get('x-middleware-next') !== '1' ? ingress
        : path === '/api/profile/view-history' && request.method === 'GET' ? await history.GET(request)
        : path === '/api/profile/view-history' && request.method === 'POST' ? await history.POST(request)
        : path === '/api/users/me' && request.method === 'GET' ? await me.GET(request)
        : music && request.method === 'GET' ? (music[2] === 'playback/audio' ? await musicAudio.GET(request,musicContext) : music[2] === 'playback' ? await musicPlayback.GET(request,musicContext) : await musicSong.GET(request,musicContext))
        : albumId && request.method === 'GET' ? await musicAlbum.GET(request,{params:Promise.resolve({albumId})})
        : path === '/api/media/post-video/upload' && request.method === 'GET' ? await video.GET(request)
        : path === '/api/media/post-video/upload' && request.method === 'POST' ? await video.POST(request)
        : social?.[2] === 'relationship' && request.method === 'GET' ? await relation.GET(request,socialContext)
        : social?.[2] === 'followers' && request.method === 'GET' ? await followers.GET(request,socialContext)
        : social?.[2] === 'following' && request.method === 'GET' ? await following.GET(request,socialContext)
        : social?.[2] === 'follow' && request.method === 'POST' ? await follow.POST(request,socialContext)
        : social?.[2] === 'follow' && request.method === 'DELETE' ? await follow.DELETE(request,socialContext)
        : remarkId && request.method === 'PATCH' ? await remark.PATCH(request,{params:Promise.resolve({userId:remarkId})})
        : postId && request.method === 'GET' ? await detail.GET(request, { params: Promise.resolve({ postId }) })
        : new Response(null, { status: 404 })
      outgoing.writeHead(response.status, Object.fromEntries(response.headers))
      outgoing.end(Buffer.from(await response.arrayBuffer()))
    } catch(error) { console.error('isolated history fixture', error); outgoing.destroy() }
  })
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  origin = 'http://127.0.0.1:' + addr.port
  const seed = async (label: string) => {
    const name = 'browse-http-' + suffix + '-' + label
    const user = await prisma.user.create({ data: { username: name, usernameNormalized: name, nickname: name, passwordHash: 'fixture-only', Profile: { create: { displayName: name } } } })
    users.push(user.id)
    const session = await prisma.mobileAuthSession.create({ data: { userId: user.id, refreshTokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now()+900000) } })
    return { id: user.id, token: await createMobileAccessToken(user.id,session.id), session: session.id }
  }
  const a = await seed('a'), b = await seed('b'), author = await seed('author')
  board = (await prisma.board.create({ data: { name: 'browse-' + suffix, slug: 'browse-' + suffix } })).id
  const createPost = async (title: string, owner = author.id) => {
    const row = await prisma.post.create({ data: { authorId: owner, boardId: board, title, content: title, publishedAt: new Date(), status: 'PUBLISHED', publicationStatus: 'PUBLISHED', moderationStatus: 'APPROVED' } })
    posts.push(row.id); return row.id
  }
  const post = await createPost('qa public history canary')
  const request = async (path: string, token?: string, body?: object, method=body?'POST':'GET', extraHeaders:Record<string,string>={}) => {
    const response = await fetch(origin + path, { method, headers: { ...(token ? { authorization:'Bearer '+token } : {}), ...(body ? { 'content-type':'application/json' } : {}), ...extraHeaders }, ...(body ? { body:JSON.stringify(body) } : {}) })
    return { status: response.status, cache: response.headers.get('cache-control'), vary: response.headers.get('vary'), data: await response.json().catch(() => null) }
  }
  const videoBase='/api/media/post-video/upload'
  const policyAdmin=await seed('video-admin'), policySuper=await seed('video-super')
  await prisma.user.update({where:{id:policyAdmin.id},data:{role:'ADMIN'}})
  await prisma.user.update({where:{id:policySuper.id},data:{role:'SUPER_ADMIN'}})
  const policyKey='media.webPostVideo'
  const activeSettings={enabled:true,maxDurationSeconds:15,maxBytes:null,maxCount:null}
  await prisma.siteSetting.create({data:{key:policyKey,value:JSON.stringify(activeSettings),valueType:'JSON',group:'media',label:'qa-video-policy'}})
  try {
    const normal=await request(videoBase+'?role=SUPER_ADMIN',a.token)
    const admin=await request(videoBase,policyAdmin.token), superAdmin=await request(videoBase,policySuper.token)
    assert.equal(normal.status,200); assert.equal(normal.data.maxDurationSeconds,15)
    for(const row of [admin,superAdmin]) {assert.equal(row.status,200);assert.equal(row.data.maxDurationSeconds,null);assert.equal(row.data.maxBytes,normal.data.maxBytes);assert.equal(row.data.maxCount,normal.data.maxCount);assert.equal(row.data.enabled,false)}
    await prisma.siteSetting.update({where:{key:policyKey},data:{value:JSON.stringify({...activeSettings,adminMaxDurationSeconds:30})}})
    assert.equal((await request(videoBase,policyAdmin.token)).data.maxDurationSeconds,30)
    assert.equal((await request(videoBase,b.token)).data.maxDurationSeconds,15)
    await prisma.user.update({where:{id:policyAdmin.id},data:{role:'USER'}})
    assert.equal((await request(videoBase,policyAdmin.token)).data.maxDurationSeconds,15)
  } finally {await prisma.siteSetting.delete({where:{key:policyKey}})}
  // Catalogue permission is a projection, not an authorization credential. No audio
  // object is accessed: the only source key is a synthetic, nonexistent fixture.
  const albumFixture = await prisma.musicAlbum.create({data:{name:'qa-catalogue-'+suffix,artist:'Synthetic fixture',releaseYear:2026,status:'PUBLISHED'}})
  fixtureMusicAlbum=albumFixture.id
  const privateKey='qa-only-nonexistent/'+randomUUID()+'.wav'
  const track = await prisma.musicSong.create({data:{title:'qa fixture source',artist:'Synthetic fixture',albumId:fixtureMusicAlbum,trackNumber:1,releaseYear:2026,sourceAudioPath:privateKey}})
  const missingTrack = await prisma.musicSong.create({data:{title:'qa fixture missing',artist:'Synthetic fixture',albumId:fixtureMusicAlbum,trackNumber:2,releaseYear:2026}})
  const songPath='/api/music/songs/'+track.id, albumPath='/api/music/albums/'+fixtureMusicAlbum
  await prisma.user.update({where:{id:policyAdmin.id},data:{role:'ADMIN',canPlayFullMusic:false}})
  for (const token of [a.token,policyAdmin.token,policySuper.token]) {
    const songResponse=await request(songPath+'?role=SUPER_ADMIN',token)
    const albumResponse=await request(albumPath,token)
    assert.equal(songResponse.status,200);assert.equal(albumResponse.status,200)
    assert.match(songResponse.cache||'',/private.*no-store/);assert.match(albumResponse.cache||'',/private.*no-store/)
    assert.match(songResponse.vary||'',/Authorization/);assert.match(albumResponse.vary||'',/Authorization/)
    assert.equal(songResponse.data.song.fullPlaybackAvailable,token===policySuper.token?true:undefined)
    assert.equal(albumResponse.data.album.songs.find((x:{id:string})=>x.id===track.id).fullPlaybackAvailable,token===policySuper.token?true:undefined)
    assert.equal(albumResponse.data.album.songs.find((x:{id:string})=>x.id===missingTrack.id).fullPlaybackAvailable,undefined)
    assert.ok(!JSON.stringify(songResponse.data).includes(privateKey));assert.ok(!JSON.stringify(albumResponse.data).includes(privateKey))
    assert.ok(!JSON.stringify(albumResponse.data).includes('sourceAudioPath'))
  }
  assert.equal((await request(songPath,'invalid')).status,401)
  assert.equal((await request(songPath+'/playback/audio',a.token)).status,403)
  assert.equal((await request(songPath+'/playback',a.token)).status,404)
  assert.equal((await request('/api/music/songs/'+missingTrack.id+'/playback/audio',policySuper.token)).status,404)
  // Direct fixture writes must mirror the real admin mutation's post-commit cache invalidation.
  await prisma.user.update({where:{id:policyAdmin.id},data:{canPlayFullMusic:true}})
  invalidateCurrentUserCache(policyAdmin.id)
  assert.equal((await request(songPath,policyAdmin.token)).data.song.fullPlaybackAvailable,true)
  assert.equal((await request(albumPath,policyAdmin.token)).data.album.songs.find((x:{id:string})=>x.id===track.id).fullPlaybackAvailable,true)
  assert.equal((await request('/api/music/songs/'+missingTrack.id+'/playback/audio',policyAdmin.token)).status,404)
  await prisma.user.update({where:{id:policyAdmin.id},data:{canPlayFullMusic:false}})
  invalidateCurrentUserCache(policyAdmin.id)
  assert.equal((await request(songPath,policyAdmin.token)).data.song.fullPlaybackAvailable,undefined)
  assert.equal((await request(albumPath,policyAdmin.token)).data.album.songs.find((x:{id:string})=>x.id===track.id).fullPlaybackAvailable,undefined)
  assert.equal((await request(songPath+'/playback/audio',policyAdmin.token)).status,403)
  const videoId=randomUUID();videos.push(videoId)
  await prisma.webPostVideoAsset.create({data:{id:videoId,ownerId:a.id,requestId:randomUUID(),state:'READY',rawKey:'web-post-video/raw/'+videoId,reservedBytes:1048576,partBytes:1048576,partCount:1,expiresAt:new Date(Date.now()+60000),nextAttemptAt:new Date(),durationMs:1000,width:320,height:180}})
  const capability=await request(videoBase,a.token)
  assert.equal(capability.status,200);assert.equal(capability.data.mediaOrderEnabled,true);assert.match(capability.cache||'',/private.*no-store/);assert.match(capability.vary||'',/Authorization/);assert.equal(capability.data.enabled,false,'no storage is configured in isolated HTTP fixture')
  const status=await request(videoBase+'?asset='+videoId,a.token);assert.equal(status.status,200);assert.equal(status.data.id,videoId);assert.equal(status.data.state,'READY');assert.equal(status.data.rawKey,undefined);assert.equal(status.data.ownerId,undefined)
  assert.equal((await request(videoBase+'?asset='+videoId,b.token)).status,404)
  assert.equal((await request(videoBase+'?asset='+videoId)).status,401)
  assert.equal((await request(videoBase+'?asset='+videoId,'invalid')).status,401)
  const beforeVideoCount=await prisma.webPostVideoAsset.count()
  assert.equal((await request(videoBase,a.token,{action:'reserve',requestId:randomUUID(),bytes:1024})).status,503)
  const wrongOrigin=await request(videoBase,a.token,{action:'reserve',requestId:randomUUID(),bytes:1024},'POST',{origin:'https://unrelated.invalid'});assert.equal(wrongOrigin.status,403)
  assert.equal(await prisma.webPostVideoAsset.count(),beforeVideoCount)
  const base = '/api/profile/view-history'
  const visit = await request('/api/posts/' + post, a.token)
  assert.equal(visit.status, 200)
  const permit = visit.data.post.browsePermit
  assert.ok(typeof permit === 'string' && permit.length > 40)
  assert.equal((await request(base)).status, 401)
  assert.equal((await request(base, 'invalid')).status, 401)
  assert.equal((await request(base,b.token,{entityType:'POST',entityId:post,browsePermit:permit})).status,403)
  assert.equal((await request(base,a.token,{entityType:'POST',entityId:post})).status,403)
  const write = { entityType:'POST',entityId:post,browsePermit:permit,userId:b.id }
  const repeated = await Promise.all([request(base,a.token,write),request(base,a.token,write)])
  assert.ok(repeated.every(r=>r.status===200))
  assert.equal(await prisma.profilePostViewHistory.count({where:{userId:a.id,postId:post}}),1)
  assert.equal(await prisma.profilePostViewHistory.count({where:{userId:b.id,postId:post}}),0)
  assert.equal((await prisma.post.findUniqueOrThrow({where:{id:post}})).viewCount,0)
  const own = await request(base+'?page=1',a.token), empty = await request(base+'?userId='+a.id,b.token)
  assert.equal(own.status,200); assert.match(own.cache||'',/private, no-store/)
  assert.deepEqual(own.data.items.map((x:{entityId:string})=>x.entityId),[post])
  assert.deepEqual(empty.data.items,[])
  assert.deepEqual((await request(base+'?entityType=SALON',a.token)).data,{items:[],pagination:{page:1,pageSize:20,hasMore:false},supportedTypes:['POST']})
  const ownPrivate = await createPost('qa owner private',a.id)
  await prisma.post.update({where:{id:ownPrivate},data:{visibility:'PRIVATE'}})
  const privatePermit = (await request('/api/posts/'+ownPrivate,a.token)).data.post.browsePermit
  assert.equal((await request(base,a.token,{entityType:'POST',entityId:ownPrivate,browsePermit:privatePermit})).status,200)
  assert.equal((await request('/api/posts/'+ownPrivate,b.token)).status,404)
  await prisma.post.update({where:{id:post},data:{visibility:'PRIVATE'}})
  assert.equal((await request(base,a.token,write)).status,404)
  assert.ok(!JSON.stringify((await request(base,a.token)).data).includes('qa public history canary'))
  const retained = (await request(base+'?includeUnavailable=1',a.token)).data.items
  const unavailable = retained.find((x:{unavailable?:boolean})=>x.unavailable)
  assert.ok(unavailable)
  assert.deepEqual(Object.keys(unavailable).sort(),['entityId','entityType','id','previewUrl','title','unavailable','viewedAt'].sort())
  assert.equal(unavailable.entityId,null); assert.equal(unavailable.previewUrl,null)
  assert.equal(unavailable.title,'原帖已不可查看')
  assert.ok(!JSON.stringify(retained).includes('qa public history canary'))
  assert.ok(!JSON.stringify(retained).includes(post))
  assert.ok(retained.some((x:{entityId:string|null})=>x.entityId===ownPrivate))
  assert.deepEqual((await request(base+'?includeUnavailable=1&userId='+a.id,b.token)).data.items,[])
  assert.deepEqual((await request(base+'?includeUnavailable=1&q=canary',a.token)).data.items,[])
  assert.ok(!(await request(base,a.token)).data.items.some((x:{unavailable?:boolean})=>x.unavailable))
  // Seed supplemental real rows for deterministic pagination/search independently of throttled visits.
  for(let i=0;i<22;i++){
    const p = await createPost('qa page searchable '+i)
    await prisma.profilePostViewHistory.create({data:{userId:a.id,postId:p,viewedAt:new Date(Date.now()-i*1000)}})
  }
  const search1 = (await request(base+'?entityType=POST&q=searchable&page=1',a.token)).data
  const search2 = (await request(base+'?entityType=POST&q=searchable&page=2',a.token)).data
  assert.equal(search1.items.length,20); assert.equal(search1.pagination.hasMore,true)
  assert.equal(search2.items.length,2); assert.equal(search2.pagination.hasMore,false)
  assert.equal(new Set([...search1.items,...search2.items].map((x:{id:string})=>x.id)).size,22)
  await prisma.post.update({where:{id:ownPrivate},data:{isDeleted:true}})
  assert.deepEqual((await request(base+'?q=owner',a.token)).data.items,[])
  const allRetained = [
    ...(await request(base+'?includeUnavailable=1&page=1',a.token)).data.items,
    ...(await request(base+'?includeUnavailable=1&page=2',a.token)).data.items,
  ]
  assert.equal(allRetained.length,24)
  assert.equal(new Set(allRetained.map((x:{id:string})=>x.id)).size,24)
  assert.equal(allRetained.filter((x:{unavailable?:boolean})=>x.unavailable).length,2)
  assert.ok(!JSON.stringify(allRetained).includes('qa owner private'))
  assert.ok(!JSON.stringify(allRetained).includes(ownPrivate))
  // Native social routes, real middleware, real isolated MySQL, no production data.
  const socialPath=(id:string,kind:string)=>'/api/users/'+id+'/'+kind
  await prisma.friendFollow.createMany({data:[{followerId:a.id,followedId:b.id},{followerId:b.id,followedId:a.id}]})
  await prisma.userPrivacySetting.upsert({where:{userId:a.id},create:{userId:a.id,hideSocialConnections:true},update:{hideSocialConnections:true}})
  await prisma.userPrivacySetting.upsert({where:{userId:b.id},create:{userId:b.id,hideSocialConnections:false},update:{hideSocialConnections:false}})
  const mutual = await request(socialPath(b.id,'relationship'),a.token)
  assert.equal(mutual.status,200);assert.equal(mutual.data.relationship.state,'MUTUAL');assert.equal(mutual.data.relationship.canMessage,true)
  assert.equal(mutual.data.counts.followers,1);assert.equal(mutual.data.counts.following,1)
  assert.match(mutual.cache||'',/private, no-store/)
  const self=await request(socialPath(a.id,'relationship'),a.token)
  assert.equal(self.data.relationship.state,'SELF');assert.equal(self.data.counts.followers,1);assert.equal(self.data.counts.following,1)
  const selfProfile=await request('/api/users/me',a.token)
  assert.equal(selfProfile.status,200);assert.equal(selfProfile.data.profile._count.followers,1);assert.equal(selfProfile.data.profile._count.following,1)
  assert.equal((await request(socialPath(a.id,'followers'),b.token)).status,404)
  const privateOwn=await request(socialPath(a.id,'followers')+'?tab=following',a.token)
  assert.equal(privateOwn.status,200);assert.equal(privateOwn.data.kind,'followers');assert.deepEqual(privateOwn.data.users.map((x:{id:string})=>x.id),[b.id])
  const publicFollowing=await request(socialPath(b.id,'following'),a.token)
  assert.equal(publicFollowing.status,200);assert.deepEqual(publicFollowing.data.users.map((x:{id:string})=>x.id),[a.id])
  for(const kind of ['relationship','followers','following']){
    assert.equal((await request(socialPath(b.id,kind))).status,401)
    assert.equal((await request(socialPath(b.id,kind),'invalid')).status,401)
  }
  assert.equal((await request(socialPath(author.id,'follow'),a.token,{},'POST',{origin:'https://unrelated.invalid','sec-fetch-site':'cross-site'})).status,403)
  assert.equal((await request(socialPath(author.id,'follow'),'invalid',{})).status,401)
  assert.equal((await request(socialPath(author.id,'follow'),a.token,{})).status,200)
  assert.equal((await request(socialPath(author.id,'relationship'),a.token)).data.relationship.state,'FOLLOWING')
  assert.equal((await request(socialPath(author.id,'follow'),a.token,undefined,'DELETE')).status,200)
  assert.equal((await request(socialPath(author.id,'relationship'),a.token)).data.relationship.state,'NONE')
  const mark='/api/friends/'+b.id+'/remark'
  assert.equal((await request(mark,a.token,{remark:'isolated remark'},'PATCH')).status,200)
  assert.equal((await prisma.friendRemark.findUnique({where:{ownerId_friendId:{ownerId:a.id,friendId:b.id}}}))?.remark,'isolated remark')
  assert.equal(await prisma.friendRemark.count({where:{ownerId:b.id,friendId:a.id}}),0)
  assert.equal((await request('/api/friends/'+author.id+'/remark',a.token,{remark:'not allowed'},'PATCH')).status,403)
  await prisma.mobileAuthSession.update({where:{id:a.session},data:{revokedAt:new Date()}})
  assert.equal((await request(base,a.token)).status,401)
})
