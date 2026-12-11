import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Module from 'node:module'
import test from 'node:test'

const db = process.env.FEEDBACK_FIRST_MYSQL_URL
if (db) {
  const url = new URL(db)
  if (url.protocol !== 'mysql:' || url.hostname !== '127.0.0.1' || url.pathname !== '/ecfc_feedback_first_qa')
    throw new Error('Feedback first-attachment test requires a dedicated local database')
}

test('actual feedback POST, replay and administrator detail preserve the first and subsequent images', {
  skip: !db, timeout: 60_000,
}, async () => {
  process.env.DATABASE_URL = db!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  let session: string | null = null
  const loader = Module as unknown as { _load: (specifier: string, parent?: unknown, isMain?: boolean) => unknown }
  const realLoad = loader._load
  loader._load = function (specifier, parent, isMain) {
    const actual = realLoad.call(this, specifier, parent, isMain)
    if (specifier !== 'next/headers') return actual
    return { ...(actual as object), cookies: async () => ({ getAll: () => session ? [{ value: session }] : [] }) }
  }
  const auth = await import('../lib/auth').finally(() => { loader._load = realLoad })
  const { prisma } = await import('../lib/prisma')
  const [{ POST: create }, { POST: add }, { GET: selfDetail }, { GET: adminDetail }] = await Promise.all([
    import('../app/api/feedback/route'),
    import('../app/api/feedback/[feedbackId]/replies/route'),
    import('../app/api/feedback/[feedbackId]/route'),
    import('../app/api/admin/feedback/[feedbackId]/route'),
  ])
  const suffix = randomUUID().slice(0, 8)
  const [owner, stranger, moderator] = ['owner', 'stranger', 'super'].map(role => 'feedback-' + role + '-' + suffix)
  const login = async (id: string) => {
    const account = await auth.getCurrentUserById(id)
    assert.ok(account)
    session = await auth.createSessionToken(account)
  }
  const host = 'https://ecfc.fans'
  const request = (path: string, method = 'GET', body?: unknown, key?: string) => new Request(host + path, {
    method, headers: { origin: host, 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const makeImage = (name: string) => ({ url: 'https://media.ecfc.fans/media/feedback/' + owner + '/fixture-' + name + '/source.webp', mimeType: 'image/webp' })
  type Payload = { id: string; replies: Array<{ id: string; content: string; attachments: Array<{ url: string }> }> }
  const expected = (images: ReturnType<typeof makeImage>[]) => images.map(x => x.url).sort()
  const urls = (row: Payload['replies'][number]) => row.attachments.map(x => x.url).sort()
  try {
    for (const id of [owner, stranger, moderator]) {
      await prisma.user.create({ data: { id, username: id, usernameNormalized: id, nickname: id,
        passwordHash: 'isolated-only', role: id === moderator ? 'SUPER_ADMIN' : 'USER', Profile: { create: { displayName: id } } } })
    }
    await login(owner)
    const description = 'Synthetic message whose later follow-up repeats verbatim.'
    const firstImages = [makeImage('one'), makeImage('two')]
    const body = { title: 'Real creation path with two attachments', type: 'BUG', description, attachments: firstImages }
    const invalid = await create(request('/api/feedback', 'POST', { ...body, attachments: [...firstImages, { url: '' }] }, randomUUID()))
    assert.equal(invalid.status, 400, 'invalid attachment cannot be silently omitted')
    const retryKey = randomUUID()
    const first = await create(request('/api/feedback', 'POST', body, retryKey))
    assert.equal(first.status, 201)
    const ticket = (await first.json()).feedback as Payload
    assert.deepEqual(urls(ticket.replies[0]), expected(firstImages))
    const replay = await create(request('/api/feedback', 'POST', body, retryKey))
    assert.equal(replay.status, 200)
    assert.equal((await replay.json()).feedback.id, ticket.id)
    assert.equal(await prisma.feedback.count({ where: { userId: owner } }), 1)
    assert.equal(await prisma.feedbackAttachment.count({ where: { feedbackId: ticket.id } }), 2)

    // The first authorized administrator load sees original attachments before any follow-up.
    const context = { params: Promise.resolve({ feedbackId: ticket.id }) }
    await login(moderator)
    const view = await adminDetail(request('/api/admin/feedback/' + ticket.id), context)
    assert.equal(view.status, 200)
    assert.deepEqual(urls((await view.json()).feedback.replies[0]), expected(firstImages))

    await login(owner)
    const followup = [makeImage('later')]
    const reply = await add(request('/api/feedback/' + ticket.id + '/replies', 'POST', { content: description, attachments: followup }), context)
    assert.equal(reply.status, 200)
    await login(moderator)
    const after = (await (await adminDetail(request('/api/admin/feedback/' + ticket.id), context)).json()).feedback as Payload
    assert.deepEqual(after.replies.map(urls), [expected(firstImages), expected(followup)])
    assert.equal(after.replies[0].content, after.replies[1].content)

    await login(stranger)
    assert.equal((await selfDetail(request('/api/feedback/' + ticket.id), context)).status, 404)
    const forbidden = await adminDetail(request('/api/admin/feedback/' + ticket.id), context)
    assert.ok([401, 403].includes(forbidden.status))
  } finally {
    await prisma.notification.deleteMany({ where: { recipientId: moderator } })
    await prisma.feedback.deleteMany({ where: { userId: owner } })
    await prisma.user.deleteMany({ where: { id: { in: [owner, stranger, moderator] } } })
    await prisma.$disconnect()
  }
})
