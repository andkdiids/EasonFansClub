import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import Module from 'node:module'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { NextRequest as RequestContext } from 'next/server'

test('real post management HTTP middleware + MySQL: capabilities, author/admin boundaries, attachments, profile pins and group ownership', {
  skip: process.env.NATIVE_POST_MANAGEMENT_QA !== '1',
  timeout: 180_000,
}, async t => {
  assert.equal(process.env.NATIVE_POST_MANAGEMENT_QA, '1')
  const url = new URL(process.env.DATABASE_URL || '')
  assert.deepEqual([url.protocol, url.hostname, url.port, url.pathname, url.search],
    ['mysql:', '127.0.0.1', '33445', '/ecfc_native_post_management_qa', ''])
  assert.equal((globalThis as { prisma?: unknown }).prisma, undefined)
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomBytes(48).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(48).toString('hex')
  process.env.POST_REVIEW_AGGREGATE_RECORD_EVENTS = 'false'
  process.env.POST_REVIEW_AGGREGATE_ENABLED = 'false'
  process.env.POST_REJECTION_RETENTION_ENABLED = 'false'

  const context = new AsyncLocalStorage<RequestContext>()
  const loader = Module as unknown as { _load: (name: string, parent?: unknown, main?: boolean) => unknown }
  const previousLoad = loader._load
  loader._load = function (name, parent, main) {
    const actual = previousLoad.call(this, name, parent, main)
    // Only adapt framework-local request and cache context. The real signed
    // session resolver, mobile beta gate, middleware, authorization and DB run.
    if (name === 'next/headers') return { ...(actual as object),
      cookies: async () => context.getStore()?.cookies || { getAll: () => [] },
      headers: async () => context.getStore()?.headers || new Headers(),
    }
    if (name === 'next/cache') return { ...(actual as object), revalidatePath: () => {}, revalidateTag: () => {} }
    return actual
  }
  t.after(() => { loader._load = previousLoad })
  const { prisma: db } = await import('@/lib/prisma')
  t.after(() => db.$disconnect())
  assert.equal(await db.user.count(), 0)
  const { createMobileAccessToken } = await import('@/lib/mobile-auth')
  const { setBetaAccessRequired } = await import('@/lib/mobile-beta')
  const { getCurrentUserById, createSessionToken, authCookieName } = await import('@/lib/auth')
  await setBetaAccessRequired(false)
  const { middleware } = await import('../middleware')
  const { NextRequest } = await import('next/server')
  const post = await import('../app/api/posts/[postId]/route')
  const edit = await import('../app/api/posts/[postId]/edit/route')
  const group = await import('../app/api/posts/[postId]/profile-group/route')
  const pin = await import('../app/api/posts/[postId]/profile-pin/route')
  const createGroup = await import('../app/api/profile/post-groups/route')
  const privacy = await import('../app/api/settings/privacy/route')
  const me = await import('../app/api/users/me/route')
  const view = await import('../app/api/posts/[postId]/view/route')
  const {createPostViewKey,parsePostViewHistory,shouldCountPostView,POST_VIEW_HISTORY_COOKIE}=await import('@/lib/post-views')

  async function seed(label: string, permission?: 'post_manage' | 'reply_manage') {
    const name = 'qa-native-post-' + label + '-' + randomUUID()
    const u = await db.user.create({ data: {
      username: name, usernameNormalized: name, nickname: label, passwordHash: 'fixture-only',
      status: 'ACTIVE', role: permission ? 'ADMIN' : 'USER', Profile: { create: { displayName: label } },
    } })
    if (permission) await db.adminPermission.create({ data: { userId: u.id, permissionKey: permission, enabled: true } })
    const session = await db.mobileAuthSession.create({ data: {
      userId: u.id, refreshTokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + 900_000),
    } })
    const actor = await getCurrentUserById(u.id)
    assert.ok(actor)
    return { ...u, sessionId: session.id, token: await createMobileAccessToken(u.id, session.id), cookieToken: await createSessionToken(actor) }
  }
  const [owner, other, moderator, replyModerator] = await Promise.all([
    seed('owner'), seed('other'), seed('post-admin', 'post_manage'), seed('reply-admin', 'reply_manage'),
  ])
  const board = await db.board.create({ data: { name: 'fixture-' + randomUUID(), slug: 'fixture-' + randomUUID() } })
  const rich = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'isolated formatted content' }] }] }
  const createPost = (authorId: string, extra: { visibility?: 'PUBLIC' | 'PRIVATE'; publicationStatus?: 'CANCELLED' } = {}) => db.post.create({ data: {
    title: 'fixture post', content: 'isolated formatted content', richContent: rich, authorId, boardId: board.id,
    status: 'PUBLISHED', publicationStatus: 'PUBLISHED', moderationStatus: 'APPROVED', publishedAt: new Date(),
    ...extra,
  } })
  const a = await createPost(owner.id)
  const b = await createPost(other.id)
  const privateA = await createPost(owner.id, { visibility: 'PRIVATE' })
  const cancelled = await createPost(owner.id, { publicationStatus: 'CANCELLED' })
  const ownPins = await Promise.all(Array.from({ length: 4 }, () => createPost(owner.id)))
  const foreignGroup = await db.userPostGroup.create({ data: { userId: other.id, name: 'foreign group' } })
  const storedUrl = 'https://media.fixture.invalid/qa-original-image.png'
  const media = await db.postMedia.create({ data: { postId: a.id, type: 'IMAGE', url: storedUrl, sortOrder: 0 } })
  const prior = await db.post.findUniqueOrThrow({ where: { id: a.id } })

  let origin = ''
  const server = createServer(async (req, res) => {
    try {
      const headers = new Headers()
      for (const [key, val] of Object.entries(req.headers)) if (typeof val === 'string') headers.set(key, val)
      const full = origin + req.url, path = new URL(full).pathname, method = req.method || 'GET'
      const nextRequest = new NextRequest(full, { method, headers })
      const ingress = await middleware(nextRequest)
      const send = async (response: Response, admitted = false) => {
        if (admitted) {
          // Next merges middleware response headers into the business response.
          for (const key of ['cache-control', 'vary', 'cdn-cache-control']) {
            const value = ingress.headers.get(key)
            if (value) response.headers.set(key, value)
          }
        }
        res.writeHead(response.status, Object.fromEntries(response.headers))
        res.end(Buffer.from(await response.arrayBuffer()))
      }
      if (ingress.headers.get('x-middleware-next') !== '1') { await send(ingress); return }
      const request = new Request(full, { method, headers,
        ...(['POST', 'PATCH'].includes(method) ? { body: Readable.toWeb(req) as ReadableStream, duplex: 'half' } : {}),
      } as RequestInit)
      const result = await context.run(nextRequest, async () => {
        if (path === '/api/users/me' && method === 'GET') return me.GET(request)
        if (path === '/api/users/me' && method === 'PATCH') return me.PATCH(request)
        if (path === '/api/settings/privacy' && method === 'GET') return privacy.GET(request)
        if (path === '/api/settings/privacy' && method === 'PATCH') return privacy.PATCH(request)
        if (path === '/api/profile/post-groups' && method === 'POST') return createGroup.POST(request)
        const match = /^\/api\/posts\/([A-Za-z0-9_-]+)(?:\/(edit|profile-group|profile-pin|view))?$/.exec(path)
        if (!match) return new Response(null, { status: 404 })
        const params = { params: Promise.resolve({ postId: match[1]! }) }
        if (!match[2]) {
          if (method === 'GET') return post.GET(request, params)
          if (method === 'PATCH') return post.PATCH(request, params)
          if (method === 'DELETE') return post.DELETE(request, params)
        }
        if (match[2] === 'view' && method === 'POST') return view.POST(request, params)
        if (match[2] === 'edit' && method === 'GET') return edit.GET(request, params)
        if (match[2] === 'profile-group' && method === 'PATCH') return group.PATCH(request, params)
        if (match[2] === 'profile-pin' && method === 'POST') return pin.POST(request, params)
        if (match[2] === 'profile-pin' && method === 'DELETE') return pin.DELETE(request, params)
        return new Response(null, { status: 405 })
      })
      await send(result, true)
    } catch (error) {
      console.error('isolated native post management HTTP failure', error)
      res.writeHead(500); res.end()
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const path = (id: string, suffix = '') => '/api/posts/' + id + suffix
  const call = (p: string, token?: string, method = 'GET', body?: unknown, extra: Record<string, string> = {}) =>
    fetch(origin + p, {
      method, headers: { ...(token ? { authorization: 'Bearer ' + token, 'X-ECFC-Client': 'android' } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...extra },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    })
  const privateHeaders = (r: Response) => {
    assert.match(r.headers.get('Cache-Control') || '', /private.*no-store/i)
    assert.match(r.headers.get('Vary') || '', /Cookie/i)
    assert.match(r.headers.get('Vary') || '', /Authorization/i)
  }
  const expect = async (r: Response, code: number) => {
    assert.equal(r.status, code, await r.clone().text()); privateHeaders(r); return r
  }
  const describe = async (id: string, token: string) => (await (await expect(await call(path(id), token), 200)).json()).post
  const flags = (value: Record<string, unknown>) => [value.canEdit, value.canManagePosts, value.canManageReplies, value.canDelete, value.canProfilePin]

  // The signed mobile actor is authoritative even when an old, valid web
  // Cookie exists. No browser fallback on invalid or revoked Bearer.
  // Negative method/route admission: a valid token must not open adjacent
  // reserved collection paths or methods for which no new route is authorized.
  for (const [closedPath, method] of [
    ['/api/posts/scheduled', 'PATCH'],
    ['/api/posts/reference-search', 'DELETE'],
    [path(a.id, '/profile-pin'), 'PATCH'],
    [path(a.id, '/profile-group'), 'POST'],
    ['/api/profile/post-groups', 'GET'],
  ]) {
    assert.equal((await call(closedPath!, owner.token, method!, method === 'PATCH' || method === 'POST' ? {} : undefined)).status, 401)
  }
  const validCookie = { cookie: authCookieName + '=' + owner.cookieToken }
  // Drive the real Cookie-authenticated view route with a full legacy history.
  const now=Date.now(), oldKeys=Array.from({length:50},(_,i)=>createPostViewKey('fixture-other-post-'+i,'user:'+owner.id))
  const legacy=Buffer.from(JSON.stringify(Object.fromEntries(oldKeys.map((key,i)=>[key,now-i*10])))).toString('base64url')
  const beforeView=await db.post.findUniqueOrThrow({where:{id:a.id},select:{viewCount:true}})
  const viewed=await call(path(a.id,'/view'),undefined,'POST',{}, {cookie:validCookie.cookie+'; '+POST_VIEW_HISTORY_COOKIE+'='+legacy})
  assert.equal(viewed.status,200,await viewed.clone().text())
  const compactCookie=viewed.headers.getSetCookie().find(v=>v.startsWith(POST_VIEW_HISTORY_COOKIE+'='))
  assert.ok(compactCookie);const compactValue=compactCookie.split(';',1)[0]!.slice(POST_VIEW_HISTORY_COOKIE.length+1)
  assert.ok(compactValue.startsWith('v2.'));assert.ok(compactValue.length<=1470)
  const restored=parsePostViewHistory(compactValue,Date.now())
  assert.equal(Object.keys(restored).length,50)
  assert.equal(shouldCountPostView(restored,oldKeys[0]!,Date.now()),false)
  assert.equal((await viewed.json()).viewCount,beforeView.viewCount+1)
  const repeated=await call(path(a.id,'/view'),undefined,'POST',{}, {cookie:validCookie.cookie+'; '+POST_VIEW_HISTORY_COOKIE+'='+compactValue})
  assert.equal(repeated.status,200);assert.equal((await repeated.json()).viewCount,beforeView.viewCount+1)
  assert.ok(!repeated.headers.getSetCookie().some(v=>v.startsWith(POST_VIEW_HISTORY_COOKIE+'=')), 'same compact cookie is not resent')
  assert.equal((await db.post.findUniqueOrThrow({where:{id:a.id},select:{viewCount:true}})).viewCount,beforeView.viewCount+1)
  const mePath='/api/users/me'
  const lunarFields={lunarBirthMonth:6,lunarBirthDay:30,lunarBirthIsLeap:true}
  assert.equal((await call(mePath)).status,401)
  assert.equal((await call(mePath,'invalid-token','GET',undefined,validCookie)).status,401)
  assert.equal((await call(mePath,owner.token,'PATCH',{lunarBirthMonth:1})).status,400)
  assert.equal((await call(mePath,owner.token,'PATCH',{...lunarFields},{origin:'https://unrelated.invalid','sec-fetch-site':'cross-site'})).status,403)
  assert.equal((await call(mePath,owner.token,'PATCH',lunarFields)).status,200)
  const lunarStored=await db.user.findUniqueOrThrow({where:{id:owner.id}})
  assert.deepEqual([lunarStored.lunarBirthMonth,lunarStored.lunarBirthDay,lunarStored.lunarBirthIsLeap],[6,30,true])
  assert.equal(lunarStored.birthMonth,null);assert.equal(lunarStored.birthDay,null);assert.equal(lunarStored.birthdateSelfEditCount,0)
  const ownRead=await call(mePath,owner.token);assert.equal(ownRead.status,200);const ownProfile=(await ownRead.json()).profile
  assert.deepEqual([ownProfile.lunarBirthMonth,ownProfile.lunarBirthDay,ownProfile.lunarBirthIsLeap],[6,30,true])
  const otherRead=await call(mePath,other.token);assert.equal(otherRead.status,200);const otherProfile=(await otherRead.json()).profile
  assert.deepEqual([otherProfile.lunarBirthMonth,otherProfile.lunarBirthDay,otherProfile.lunarBirthIsLeap],[null,null,null])
  assert.equal((await call(mePath,owner.token,'PATCH',{lunarBirthMonth:null,lunarBirthDay:null,lunarBirthIsLeap:null})).status,200)
  const cleared=await db.user.findUniqueOrThrow({where:{id:owner.id}})
  assert.deepEqual([cleared.lunarBirthMonth,cleared.lunarBirthDay,cleared.lunarBirthIsLeap],[null,null,null]);assert.equal(cleared.birthdateSelfEditCount,0)
  const privacyPath='/api/settings/privacy'
  const privacyOwner=await expect(await call(privacyPath,owner.token),200)
  assert.equal((await privacyOwner.json()).privacy.showPosts,true)
  await expect(await call(privacyPath),401)
  await expect(await call(privacyPath,'invalid-token','GET',undefined,validCookie),401)
  await expect(await call(privacyPath,owner.token,'PATCH',{showPosts:false,profilePostWindow:'THREE_DAYS',profileCheckInMessageWindow:'ONLY_ME'}),200)
  assert.equal((await (await expect(await call(privacyPath,other.token),200)).json()).privacy.showPosts,true)
  assert.equal((await (await expect(await call(privacyPath+'?userId='+other.id,owner.token),200)).json()).privacy.showPosts,false)
  await expect(await call(privacyPath,owner.token,'PATCH',{showFavorites:false}),400)
  await expect(await call(privacyPath,owner.token,'PATCH',{userId:other.id,showPosts:false}),400)
  await expect(await call(privacyPath,owner.token,'PATCH',{showPosts:true},{origin:'https://unrelated.invalid','sec-fetch-site':'cross-site'}),403)
  await expect(await call(privacyPath,undefined,'PATCH',{showPosts:true},{...validCookie,origin:'https://unrelated.invalid','sec-fetch-site':'cross-site'}),403)
  assert.equal((await (await expect(await call(privacyPath,undefined,'GET',undefined,validCookie),200)).json()).privacy.showPosts,false)
  await expect(await call(privacyPath,undefined,'PATCH',{showPosts:true,profilePostWindow:'ALL',profileCheckInMessageWindow:'ALL'},{...validCookie,origin}),200)
  assert.equal((await db.userPrivacySetting.findUniqueOrThrow({where:{userId:owner.id}})).showPosts,true)
  assert.equal(await db.userPrivacySetting.count({where:{userId:other.id}}),0)
  assert.equal((await call(privacyPath,owner.token,'POST',{})).status,401)
  await expect(await call(path(a.id, '/edit')), 401)
  await expect(await call(path(a.id, '/edit'), 'invalid-token', 'GET', undefined, validCookie), 401)
  assert.deepEqual(flags(await describe(a.id, owner.token)), [true, false, false, true, true])
  assert.deepEqual(flags(await describe(a.id, other.token)), [false, false, false, false, false])
  assert.deepEqual(flags(await describe(a.id, moderator.token)), [true, true, false, true, false])
  assert.deepEqual(flags(await describe(a.id, replyModerator.token)), [false, false, true, false, false])
  assert.equal((await describe(cancelled.id, owner.token)).canEdit, false)
  await expect(await call(path(privateA.id), other.token), 404)
  assert.equal((await (await expect(await call(path(a.id), undefined, 'GET', undefined, validCookie), 200)).json()).post.canEdit, true)
  const mixed = await expect(await call(path(a.id), other.token, 'GET', undefined, validCookie), 200)
  assert.equal((await mixed.json()).post.canEdit, false)
  await expect(await call(path(a.id, '/edit'), other.token), 403)
  await expect(await call(path(a.id, '/edit'), replyModerator.token), 403)
  await expect(await call(path(a.id, '/edit'), moderator.token), 200)
  const editable = await (await expect(await call(path(a.id, '/edit'), owner.token), 200)).json()
  assert.equal(editable.post.media[0].id, media.id)
  assert.equal(editable.post.visibility, 'PUBLIC')
  assert.equal(editable.post.publicationStatus, 'PUBLISHED')
  assert.ok(editable.post.updatedAt)

  await expect(await call(path(a.id), other.token, 'PATCH', { title: 'unauthorized edit' }), 403)
  await expect(await call(path(a.id), owner.token, 'PATCH', { isPinned: true }), 403)
  await expect(await call(path(a.id), owner.token, 'PATCH', { isFeatured: true }), 403)
  await expect(await call(path(a.id), replyModerator.token, 'PATCH', { isPinned: true }), 403)
  await expect(await call(path(a.id), owner.token, 'PATCH', { title: 'blocked cross-site' }, { origin: 'https://outside.invalid', 'sec-fetch-site': 'cross-site' }), 403)
  assert.equal((await db.post.findUniqueOrThrow({ where: { id: a.id } })).title, prior.title)
  // Title-only request must not discard the original body or media.
  const saved = await expect(await call(path(a.id), owner.token, 'PATCH', { title: 'owner edited title' }), 200)
  assert.equal((await saved.json()).moderationStatus, 'PENDING')
  const after = await db.post.findUniqueOrThrow({ where: { id: a.id } })
  assert.equal(after.id, a.id); assert.equal(after.authorId, owner.id)
  assert.equal(after.title, 'owner edited title')
  assert.equal(after.content, prior.content); assert.deepEqual(after.richContent, prior.richContent)
  assert.equal(after.createdAt.getTime(), prior.createdAt.getTime())
  assert.equal((await db.postMedia.findUniqueOrThrow({ where: { id: media.id } })).url, storedUrl)
  assert.equal(await db.postMedia.count({ where: { postId: a.id } }), 1)
  assert.equal((await db.post.findUniqueOrThrow({ where: { id: a.id } })).moderationStatus, 'PENDING')
  await expect(await call(path(a.id), other.token), 404)
  await expect(await call(path(b.id), moderator.token, 'PATCH', { isPinned: true }), 200)
  assert.equal((await db.post.findUniqueOrThrow({ where: { id: b.id } })).isPinned, true)
  assert.equal((await db.post.findUniqueOrThrow({ where: { id: b.id } })).profilePinnedAt, null)

  const pinPath = (id: string) => path(id, '/profile-pin')
  await expect(await call(pinPath(ownPins[0]!.id), other.token, 'POST'), 403)
  await expect(await call(pinPath(ownPins[0]!.id), moderator.token, 'POST'), 403)
  const outcomes = await Promise.all(ownPins.map(p => call(pinPath(p.id), owner.token, 'POST')))
  assert.deepEqual(outcomes.map(r => r.status).sort((x, y) => x-y), [200,200,200,409])
  const pinned = await db.post.findMany({ where: { authorId: owner.id, profilePinnedAt: { not: null } }, orderBy: { id: 'asc' } })
  assert.equal(pinned.length, 3)
  assert.ok(pinned.every(p => p.isPinned === false && p.isFeatured === false))
  const pinId = pinned[0]!.id, stamp = pinned[0]!.profilePinnedAt!.toISOString()
  const repeat = await expect(await call(pinPath(pinId), owner.token, 'POST'), 200)
  assert.equal((await repeat.json()).profilePinnedAt, stamp)
  await expect(await call(pinPath(pinId), owner.token, 'DELETE'), 200)
  assert.equal((await db.post.findUniqueOrThrow({ where: { id: pinId } })).profilePinnedAt, null)

  await expect(await call('/api/profile/post-groups', undefined, 'POST', { name: 'not authenticated' }), 401)
  const created = await expect(await call('/api/profile/post-groups', owner.token, 'POST', { name: 'owner collection' }), 200)
  const groupId = (await created.json()).group.id as string
  assert.equal((await db.userPostGroup.findUniqueOrThrow({ where: { id: groupId } })).userId, owner.id)
  await expect(await call(path(b.id, '/profile-group'), owner.token, 'PATCH', { groupId }), 403)
  await expect(await call(path(a.id, '/profile-group'), owner.token, 'PATCH', { groupId: foreignGroup.id }), 403)
  await expect(await call(path(a.id, '/profile-group'), moderator.token, 'PATCH', { groupId }), 403)
  await expect(await call(path(ownPins[3]!.id, '/profile-group'), owner.token, 'PATCH', { groupId }), 200)
  const assigned = ownPins[3]!.id
  assert.equal((await describe(assigned, owner.token)).userPostGroupId, groupId)
  assert.equal((await describe(assigned, other.token)).userPostGroupId, null)
  assert.equal((await db.post.findUniqueOrThrow({ where: { id: assigned } })).userPostGroupId, groupId)
  await expect(await call(path(assigned, '/profile-group'), owner.token, 'PATCH', { groupId: null }), 200)
  assert.equal((await db.post.findUniqueOrThrow({ where: { id: assigned } })).userPostGroupId, null)

  await expect(await call(path(assigned), other.token, 'DELETE'), 403)
  await expect(await call(path(assigned), owner.token, 'DELETE'), 200)
  assert.equal((await db.post.findUniqueOrThrow({ where: { id: assigned } })).isDeleted, true)
  assert.equal((await db.post.findUniqueOrThrow({ where: { id: assigned } })).profilePinnedAt, null)
  await expect(await call(path(b.id), replyModerator.token, 'DELETE'), 403)
  await expect(await call(path(b.id), moderator.token, 'DELETE'), 200)
  assert.equal((await db.post.findUniqueOrThrow({ where: { id: b.id } })).isDeleted, true)
  await db.mobileAuthSession.update({ where: { id: owner.sessionId }, data: { revokedAt: new Date() } })
  await expect(await call(path(a.id, '/edit'), owner.token, 'GET', undefined, validCookie), 401)
  await expect(await call('/api/profile/post-groups', owner.token, 'POST', { name: 'revoked' }, validCookie), 401)
  assert.equal(await db.userPostGroup.count({ where: { userId: owner.id } }), 1)
  console.info(JSON.stringify({ realHttp:true, realMiddleware:true, realMySQL:true, accounts:4,
    independentPermissions:true, profilePinLimit:3, attachmentPreserved:true, groupIsolation:true, cookieAndBearerIsolation:true }))
})
