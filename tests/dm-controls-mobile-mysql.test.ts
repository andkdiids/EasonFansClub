import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

// Copy to tests/ only with the corresponding DM controls routes. Never use a
// production or shared database: the existing dedicated relation CI schema has
// all the actual tables and migration history.
const QA_URL = process.env.FRIEND_V3_DATABASE_URL
const HTTP_ORIGIN = process.env.DM_CONTROLS_HTTP_ORIGIN
if (QA_URL && HTTP_ORIGIN !== 'http://127.0.0.1:3139') throw new Error('Isolated loopback DM HTTP server required')
if (QA_URL) {
  const url = new URL(QA_URL)
  if (url.protocol !== 'mysql:' || url.hostname !== '127.0.0.1' || url.pathname !== '/ecfc_relation_v3_qa') throw new Error('Isolated DM controls QA required')
}

test('native Bearer DM controls: own mute/pin, private search scope, recall within two minutes', { skip: !QA_URL, timeout: 240_000 }, async () => {
  process.env.DATABASE_URL = QA_URL
  assert.ok(process.env.JWT_SECRET && process.env.MOBILE_ACCESS_TOKEN_SECRET, 'shared synthetic CI signing configuration required')


  const { prisma } = await import('../lib/prisma')
  const { getMobileUserById, issueMobileSession } = await import('../lib/mobile-auth')
  const run = randomUUID().slice(0, 8)
  const ids = ['a','b','c'].map(x => `qa-dm-controls-${run}-${x}`)
  const [a,b,c] = ids
  const conversations: string[] = []
  const origin = HTTP_ORIGIN!
  const request = (path: string, token: string, body?: unknown) => fetch(origin + path, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer '+token, origin, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  // Next dev replaces route Cache-Control with its own stricter no-store/no-cache
  // header. Assert the effective HTTP no-store guarantee and forbid public/shared
  // caching; production handlers separately declare private, no-store.
  const privateOK = async (response: Response) => {
    assert.equal(response.status, 200)
    const cache = response.headers.get('cache-control') || ''
    assert.match(cache, /(?:^|,\s*)no-store(?:,|$)/i)
    assert.doesNotMatch(cache, /(?:^|,\s*)(?:public|s-maxage\s*=)/i)
    return await response.json()
  }
  try {
    await Promise.all(ids.map(id => prisma.user.create({ data: { id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'fixture-not-a-real-login', status: 'ACTIVE', Profile: { create: { displayName: id } } } })))
    await prisma.friendFollow.create({ data: { followerId: a, followedId: b } })
    async function token(id: string) { const u = await getMobileUserById(id); assert.ok(u); return (await issueMobileSession(u)).accessToken }
    const [ta,tb,tc] = await Promise.all(ids.map(token))
    const thread = await prisma.conversation.create({ data: { pairKey: [a,b].sort().join(':') } })
    conversations.push(thread.id)
    const group = await prisma.conversation.create({ data: {} }); conversations.push(group.id)
    await prisma.conversationParticipant.createMany({ data: [...[a,b].map(userId => ({ userId, conversationId: thread.id })), ...ids.map(userId => ({userId, conversationId:group.id}))] })
    const created = new Date()
    const seed = async (senderId: string, content: string, sequence: number, ageMs = 0, flags: { isDeleted?: boolean; moderationStatus?: 'NORMAL' | 'VIOLATION' } = {}) => prisma.directMessage.create({ data: { conversationId: thread.id, senderId, content, createdAt: new Date(created.getTime()-ageMs), sequence: BigInt(sequence), ...flags } })
    const prefix = 'private-'+run
    const old = await seed(a, prefix+' before clear', 1, 180_000)
    const visible = await seed(b, prefix+' visible', 2, 95_000)
    const deleted = await seed(b, prefix+' recalled secret', 3, 15_000, {isDeleted:true})
    const moderated = await seed(b, prefix+' moderated secret', 4, 12_000, {moderationStatus:'VIOLATION'})
    const expired = await seed(b, prefix+' expired visible', 5, 135_000)
    const recent = await seed(a, prefix+' current visible', 6, 2_000)
    await prisma.conversation.update({where:{id:thread.id},data:{lastMessageAt:created,lastMessageSequence:BigInt(6)}})
    const member = (userId:string) => prisma.conversationParticipant.findUniqueOrThrow({where:{conversationId_userId:{conversationId:thread.id,userId}}})
    const p = '/api/direct-conversations/'+thread.id
    const m = (t:string,muted:boolean) => request(p+'/mute',t,{muted})
    const initial = await member(a)
    await privateOK(await m(ta,true)); await privateOK(await m(ta,true))
    assert.equal((await member(a)).isMuted,true);assert.equal((await member(b)).isMuted,false)
    assert.equal((await member(a)).lastReadSequence,initial.lastReadSequence)
    assert.deepEqual((await member(a)).lastReadAt,initial.lastReadAt)
    const aInbox=await privateOK(await request('/api/direct-conversations',ta))
    const bInbox=await privateOK(await request('/api/direct-conversations',tb))
    assert.equal(aInbox.conversations.find((x:{id:string})=>x.id===thread.id)?.isMuted,true)
    assert.equal(bInbox.conversations.find((x:{id:string})=>x.id===thread.id)?.isMuted,false)
    assert.equal((await m(tc,true)).status,404)
    assert.equal((await request(p+'/mute',ta,{muted:'yes'})).status,400)
    const groupResponse=await request('/api/direct-conversations/'+group.id+'/mute',ta,{muted:true})
    assert.ok([403,404].includes(groupResponse.status));assert.equal(await prisma.conversationParticipant.count({where:{conversationId:group.id,isMuted:true}}),0)
    await privateOK(await m(ta,false));assert.equal((await member(a)).isMuted,false)
    await privateOK(await request(p+'/pin',ta,{pinned:true}))
    assert.ok((await member(a)).pinnedAt);assert.equal((await member(b)).pinnedAt,null)
    const query=(t:string,q=prefix)=>request(p+'/search?q='+encodeURIComponent(q),t)
    await prisma.conversationParticipant.update({where:{conversationId_userId:{conversationId:thread.id,userId:a}},data:{clearedSequence:BigInt(1),clearedAt:new Date(created.getTime()-170_000)}})
    const aResult=JSON.stringify(await privateOK(await query(ta)))
    assert.ok(aResult.includes(visible.id));assert.ok(aResult.includes(recent.id))
    assert.ok(!aResult.includes(old.id));assert.ok(!aResult.includes(deleted.id));assert.ok(!aResult.includes(moderated.id))
    assert.ok(!aResult.includes('recalled secret'));assert.ok(!aResult.includes('moderated secret'))
    assert.equal((await request('/api/direct-conversations/'+group.id+'/search?q='+prefix,ta)).status,404)
    const bResult=JSON.stringify(await privateOK(await query(tb)))
    assert.ok(bResult.includes(old.id));assert.ok(bResult.includes(visible.id))
    assert.equal((await query(tc)).status,404)
    assert.equal((await query('invalid-bearer')).status,401)
    assert.equal((await query(ta,'x'.repeat(65))).status,400)
    const recallAs=(t:string,id:string)=>request(p+'/messages/'+id+'/recall',t,{})
    assert.equal((await recallAs(ta,visible.id)).status,403)
    assert.equal((await recallAs(tc,visible.id)).status,404)
    assert.equal((await recallAs(tb,expired.id)).status,410)
    // Date comes from the server fixture, not a client-supplied timestamp. Refresh
    // to exactly 90s so slow CI setup cannot push the 120s boundary.
    await prisma.directMessage.update({where:{id:visible.id},data:{createdAt:new Date(Date.now()-90_000)}})
    const results=await Promise.all([recallAs(tb,visible.id),recallAs(tb,visible.id)])
    const receipts=await Promise.all(results.map(privateOK));assert.equal(receipts.filter(r=>r.duplicate===false).length,1);assert.equal(receipts.filter(r=>r.duplicate===true).length,1)
    assert.equal((await prisma.directMessage.findUniqueOrThrow({where:{id:visible.id}})).isDeleted,true)
    assert.ok(!JSON.stringify(await privateOK(await query(ta))).includes(visible.id))
    assert.ok(!JSON.stringify(await privateOK(await query(tb))).includes(visible.id))
    await prisma.conversationParticipant.update({where:{conversationId_userId:{conversationId:thread.id,userId:a}},data:{isDeleted:true}})
    assert.equal((await query(ta)).status,404)
    assert.equal((await m(ta,true)).status,404)
  } finally {
    await prisma.conversation.deleteMany({where:{id:{in:conversations}}})
    await prisma.friendFollow.deleteMany({where:{OR:[{followerId:{in:ids}},{followedId:{in:ids}}]}})
    await prisma.user.deleteMany({where:{id:{in:ids}}})
    await prisma.$disconnect()
  }
})
