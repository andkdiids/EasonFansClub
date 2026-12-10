import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Module from 'node:module'
import test from 'node:test'

const database = process.env.PROFILE_COLLECTION_MANAGEMENT_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' ||
    isolated.pathname !== '/ecfc_collection_management_qa')) {
  throw new Error('Collection management requires its dedicated synthetic loopback schema')
}

test('collection management authenticates real requests, validates all fields before writing, and deletes only membership', {
  skip: !isolated, timeout: 65_000,
}, async () => {
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  let cookie: string | null = null
  type Load = (request: string, parent?: unknown, isMain?: boolean) => unknown
  const loader = Module as unknown as { _load: Load }
  const load = loader._load
  loader._load = function (request, parent, isMain) {
    const actual = load.call(this, request, parent, isMain)
    if (request !== 'next/headers') return actual
    return { ...(actual as object), cookies: async () => ({ getAll: () => cookie ? [{ value: cookie }] : [] }) }
  }
  const init = () => Promise.all([
    import('../app/api/profile/post-groups/route'),
    import('../app/api/profile/post-groups/[groupId]/route'),
    import('../app/api/profile/post-groups/[groupId]/posts/route'),
    import('../lib/auth'),
  ] as const)
  let apis: Awaited<ReturnType<typeof init>>
  try { apis = await init() } finally { loader._load = load }
  const [collection, group, members, auth] = apis
  const { prisma } = await import('../lib/prisma')
  const tag = 'qa-cm-' + randomUUID().slice(0, 8)
  const owner = tag + '-owner', other = tag + '-other', board = tag + '-board'
  const onePost = tag + '-one', anotherPost = tag + '-two', otherPost = tag + '-other-post'
  const origin = 'https://ecfc.fans'
  function request(method: string, id = '', body?: object, from = origin) {
    return new Request(origin + '/api/profile/post-groups' + (id ? '/' + id : ''), {
      method, headers: { origin: from, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    })
  }
  const params = (groupId: string) => ({ params: Promise.resolve({ groupId }) })
  const create = (name: string) => collection.POST(request('POST', '', { name }))
  const edit = (id: string, body: object) => group.PATCH(request('PATCH', id, body), params(id))
  const remove = (id: string) => group.DELETE(request('DELETE', id), params(id))
  const move = (id: string, postIds: string[], mode = 'add') => members.PATCH(request('PATCH', id + '/posts', { postIds, mode }), params(id))
  const groups = () => prisma.userPostGroup.findMany({ where: {userId:owner}, orderBy:[{sortOrder:'asc'},{id:'asc'}],
    select: {id:true,name:true,sortOrder:true,coverPostId:true} })
  async function login(id: string) {
    const user=await auth.getCurrentUserById(id)
    assert.ok(user)
    cookie=await auth.createSessionToken(user)
  }
  try {
    for (const id of [owner,other]) await prisma.user.create({data:{
      id,username:id,usernameNormalized:id,nickname:id,passwordHash:'isolated-only',Profile:{create:{displayName:id}},
    }})
    await prisma.board.create({data:{id:board,name:board,slug:board}})
    for(const id of [onePost,anotherPost,otherPost]) await prisma.post.create({data:{
      id,title:id,content:'test',boardId:board,authorId:id===otherPost?other:owner,
      status:'PUBLISHED',publicationStatus:'PUBLISHED',moderationStatus:'APPROVED',
    }})
    assert.equal((await create('访客拒绝')).status,401)
    await login(owner)
    assert.equal((await collection.POST(request('POST','',{name:'外部来源'},'https://outside.invalid'))).status,403)
    async function id(name:string):Promise<string>{
      const res=await create(name)
      assert.equal(res.status,200)
      return (await res.json()).group.id
    }
    const first=await id('一'), second=await id('二'), third=await id('三')
    assert.equal((await move(first,[onePost])).status,200)
    assert.equal((await move(second,[anotherPost])).status,200)
    assert.equal((await edit(second,{coverPostId:anotherPost})).status,200)
    const before=await groups()
    for(const invalid of [onePost,otherPost,tag+'-not-found']) {
      assert.equal((await edit(second,{name:'不应写入',direction:'up',coverPostId:invalid})).status,403)
      assert.deepEqual(await groups(),before)
    }
    assert.equal((await edit(second,{direction:'up',name:'有效新名'})).status,200)
    assert.deepEqual((await groups()).map(row=>row.id),[second,first,third])
    assert.equal((await remove(first)).status,200)
    const last=await id('四')
    assert.deepEqual((await groups()).map(row=>row.id),[second,third,last])
    assert.equal((await move(second,[onePost,otherPost])).status,403)
    await login(other)
    assert.equal((await edit(second,{name:'未授权'})).status,404)
    assert.equal((await remove(second)).status,404)
    assert.equal((await move(second,[otherPost])).status,403)
    await login(owner)
    assert.equal((await remove(second)).status,200)
    const remaining=await prisma.post.findMany({where:{id:{in:[onePost,anotherPost]}},select:{id:true,isDeleted:true,userPostGroupId:true,visibility:true},orderBy:{id:'asc'}})
    assert.deepEqual(remaining,[onePost,anotherPost].sort().map(id=>({id,isDeleted:false,userPostGroupId:null,visibility:'PUBLIC'})))
  } finally {
    await prisma.$disconnect()
  }
})
