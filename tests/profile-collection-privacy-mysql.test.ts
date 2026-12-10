import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Module from 'node:module'
import test from 'node:test'

const database = process.env.PROFILE_COLLECTIONS_PRIVACY_TEST_DATABASE_URL
const parsed = database ? new URL(database) : null
if (parsed && (parsed.protocol !== 'mysql:' || parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/ecfc_collection_privacy_qa')) {
  throw new Error('This test requires the dedicated isolated MySQL schema')
}

test('collection mutations are owner-only and guest endpoints omit private names, counts, covers, and items', { skip: !parsed, timeout: 70_000 }, async () => {
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  let token: string | null = null
  type Load = (request: string, parent?: unknown, isMain?: boolean) => unknown
  const loader = Module as unknown as { _load: Load }
  const load = loader._load
  loader._load = function (request, parent, isMain) {
    const actual = load.call(this, request, parent, isMain)
    if (request !== 'next/headers') return actual
    return { ...(actual as object), cookies: async () => ({ getAll: () => token ? [{ value: token }] : [] }) }
  }
  const openRoutes = () => Promise.all([
    import('../app/api/profile/post-groups/route'),
    import('../app/api/profile/post-groups/[groupId]/route'),
    import('../app/api/profile/post-groups/[groupId]/posts/route'),
    import('../app/api/users/[userId]/post-groups/route'),
    import('../app/api/users/[userId]/public-modules/route'),
    import('../lib/auth'),
  ] as const)
  let routes: Awaited<ReturnType<typeof openRoutes>>
  try { routes = await openRoutes() } finally { loader._load = load }
  const [create, mutation, membership, list, profile, auth] = routes
  const { prisma } = await import('../lib/prisma')
  const origin = 'https://ecfc.fans', marker = 'qa-col-' + randomUUID().slice(0, 8)
  const a = marker + '-a', b = marker + '-b', board = marker + '-board'
  const privatePost = marker + '-private-post', publicPost = marker + '-public-post'
  function request(path: string, method = 'GET', body?: unknown) {
    return new Request(origin + path, { method, headers:{ origin, 'content-type':'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  }
  const groupCtx = (groupId: string) => ({ params: Promise.resolve({ groupId }) })
  async function login(userId: string) {
    const user = await auth.getCurrentUserById(userId)
    assert.ok(user)
    token = await auth.createSessionToken(user)
  }
  const groupFields = { id:true, name:true, description:true, visibility:true, sortOrder:true, coverPostId:true } as const
  try {
    for (const id of [a,b]) await prisma.user.create({ data:{ id, username:id, usernameNormalized:id, passwordHash:'isolated-test-only', nickname:id, Profile:{ create:{ displayName:id } } } })
    // Hosted test starts from the same current schema minus only the two new columns.
    const legacy = marker + '-legacy'
    const legacyPost = marker + '-legacy-post'
    await prisma.$executeRaw`INSERT INTO UserPostGroup (id,userId,name,sortOrder,createdAt,updatedAt)
      VALUES (${legacy}, ${a}, 'Legacy collection', 99, NOW(3), NOW(3))`
    await prisma.board.create({data:{id:board,name:board,slug:board}})
    await prisma.post.create({data:{id:legacyPost,title:'Existing association',content:'synthetic before migration',
      authorId:a,boardId:board,userPostGroupId:legacy,status:'PUBLISHED',publicationStatus:'PUBLISHED',moderationStatus:'APPROVED'}})
    const sql = readFileSync('prisma/migrations/20261209080000_add_profile_post_group_metadata/migration.sql','utf8').trim()
    assert.equal(sql, 'ALTER TABLE `UserPostGroup`\n  ADD COLUMN `description` VARCHAR(240) NULL,\n  ADD COLUMN `visibility` ENUM(\'PUBLIC\', \'PRIVATE\') NOT NULL DEFAULT \'PUBLIC\';')
    await prisma.$executeRawUnsafe(sql) // exact reviewed additive DDL, dedicated loopback schema only.
    assert.deepEqual(await prisma.userPostGroup.findUnique({where:{id:legacy},
      select:{id:true,userId:true,sortOrder:true,visibility:true,description:true}}),
      {id:legacy,userId:a,sortOrder:99,visibility:'PUBLIC',description:null})
    assert.equal((await prisma.post.findUniqueOrThrow({where:{id:legacyPost},select:{userPostGroupId:true}})).userPostGroupId,legacy)
    // Remove legacy fixtures after migration proof; temporary rows only.
    await prisma.post.delete({where:{id:legacyPost}})
    await prisma.userPostGroup.delete({where:{id:legacy}})
    const owner = await prisma.user.findUniqueOrThrow({ where:{id:a},select:{uid:true} })
    const profileCtx = { params:Promise.resolve({ userId:String(owner.uid) }) }
    const endpoint = '/api/users/' + owner.uid
    const publicName = '公开合集', privateName = '私密合集'
    async function listGroups() {
      const response = await list.GET(request(endpoint+'/post-groups'),profileCtx)
      assert.equal(response.status,200)
      assert.match(response.headers.get('cache-control') || '', /no-store/)
      return (await response.json()).groups as Array<{ name:string; postCount:number; coverUrl:string; description:string }>
    }
    async function profilePosts(groupId: string) {
      const response = await profile.GET(request(endpoint+'/public-modules?module=posts&groupId='+encodeURIComponent(groupId)),profileCtx)
      assert.equal(response.status,200)
      assert.match(response.headers.get('cache-control') || '', /no-store/)
      return await response.json()
    }
    const post = { content:'synthetic post', authorId:a, boardId:board, status:'PUBLISHED', publicationStatus:'PUBLISHED', moderationStatus:'APPROVED' } as const
    await prisma.post.createMany({ data:[{...post,id:publicPost,title:'已公开'}, {...post,id:privatePost,title:'合集内的公开帖'}] })
    await prisma.postMedia.createMany({data:[
      {type:'IMAGE', postId:publicPost,url:'/media/'+marker+'-public.webp'},
      {type:'IMAGE', postId:privatePost,url:'/media/'+marker+'-hidden.webp'},
    ]})
    const createRequest = (name: string, visibility: 'PUBLIC'|'PRIVATE') => request('/api/profile/post-groups','POST',{name,visibility,description:name+'说明'})
    assert.equal((await create.POST(createRequest(publicName,'PUBLIC'))).status,401)
    await login(a)
    delete process.env.PROFILE_PRIVATE_COLLECTIONS_ENABLED
    delete process.env.PROFILE_PRIVATE_COLLECTIONS_READ_FLOOR
    assert.equal((await create.POST(createRequest(privateName,'PRIVATE'))).status,409)
    process.env.PROFILE_PRIVATE_COLLECTIONS_ENABLED='1'
    assert.equal((await create.POST(createRequest(privateName,'PRIVATE'))).status,409)
    process.env.PROFILE_PRIVATE_COLLECTIONS_READ_FLOOR='reader-v1'
    delete process.env.PROFILE_PRIVATE_COLLECTIONS_ENABLED
    assert.equal((await create.POST(createRequest(privateName,'PRIVATE'))).status,409)
    process.env.PROFILE_PRIVATE_COLLECTIONS_ENABLED='1'
    const publicResult = await create.POST(createRequest(publicName,'PUBLIC'))
    const privateResult = await create.POST(createRequest(privateName,'PRIVATE'))
    assert.equal(publicResult.status,200)
    assert.equal(privateResult.status,200)
    const pub: string = (await publicResult.json()).group.id
    const priv: string = (await privateResult.json()).group.id
    const assign = (id:string,postId:string) => membership.PATCH(request('/api/profile/post-groups/'+id+'/posts','PATCH',{ postIds:[postId],mode:'add' }),groupCtx(id))
    const update = (id:string,body:object) => mutation.PATCH(request('/api/profile/post-groups/'+id,'PATCH',body),groupCtx(id))
    const remove = (id:string) => mutation.DELETE(request('/api/profile/post-groups/'+id,'DELETE'),groupCtx(id))
    assert.equal((await assign(pub,publicPost)).status,200)
    assert.equal((await assign(priv,privatePost)).status,200)
    assert.equal((await update(priv,{ coverPostId:privatePost })).status,200)
    const before = await prisma.userPostGroup.findMany({where:{userId:a},select:groupFields,orderBy:{id:'asc'}})
    assert.equal((await update(priv,{ coverPostId:publicPost, direction:'up', name:'不应写入', description:'也不写入',visibility:'PUBLIC' })).status,403)
    assert.deepEqual(await prisma.userPostGroup.findMany({where:{userId:a},select:groupFields,orderBy:{id:'asc'}}),before)
    assert.equal((await update(priv,{ direction:'up' })).status,200)
    assert.deepEqual((await listGroups()).map(row=>row.name),[privateName,publicName])
    const mine=await profilePosts(priv)
    assert.deepEqual(mine.items.map((item:{id:string})=>item.id),[privatePost])
    assert.match((await listGroups()).find(row=>row.name===privateName)?.coverUrl || '',/-hidden\.webp/)
    for (const visitor of [b, null]) {
      if (visitor) await login(visitor); else token=null
      const publicData=await listGroups()
      assert.deepEqual(publicData.map(row=>row.name),[publicName])
      assert.equal(publicData[0].postCount,1)
      assert.doesNotMatch(JSON.stringify(publicData),/私密合集|-hidden\.webp/)
      const guessed=await profilePosts(priv)
      assert.deepEqual(guessed.items,[])
      assert.equal(guessed.pagination.total,0)
      assert.doesNotMatch(JSON.stringify(guessed),/私密合集|-hidden\.webp/)
    }
    await login(a)
    assert.equal((await update(priv,{ visibility:'PUBLIC' })).status,200)
    await login(b)
    assert.deepEqual((await profilePosts(priv)).items.map((item:{id:string})=>item.id),[privatePost])
    await login(a)
    assert.equal((await update(priv,{ visibility:'PRIVATE' })).status,200)
    delete process.env.PROFILE_PRIVATE_COLLECTIONS_ENABLED
    await login(b)
    assert.deepEqual((await profilePosts(priv)).items,[])
    assert.equal((await update(priv,{ name:'拒绝更新' })).status,404)
    assert.equal((await remove(priv)).status,404)
    assert.equal((await assign(priv,publicPost)).status,403)
    await login(a)
    assert.equal((await remove(priv)).status,200)
    assert.deepEqual(await prisma.post.findUnique({where:{id:privatePost},select:{ isDeleted:true,userPostGroupId:true,visibility:true }}),
      { isDeleted:false,userPostGroupId:null,visibility:'PUBLIC' })
  } finally { await prisma.$disconnect() }
})
