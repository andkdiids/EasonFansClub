import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Module from 'node:module'
import test from 'node:test'

const database = process.env.DIRECT_QUOTE_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_direct_quote_qa'))
  throw new Error('Quote acceptance must use the isolated loopback QA schema')

test('real private HTTP/MySQL quote reference, replay, bounded anchor, other viewer, recall and individual clear', {
  skip: !database, timeout: 180_000,
}, async () => {
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  let session: string | null = null
  const loader = Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }
  const previousLoad = loader._load
  loader._load = function(request, parent, isMain) {
    const actual = previousLoad.call(this, request, parent, isMain)
    if (request !== 'next/headers') return actual
    return { ...(actual as object), cookies: async () => ({ getAll: () => session ? [{ value: session }] : [] }) }
  }
  const auth = await import('../lib/auth').finally(() => { loader._load = previousLoad })
  const { prisma } = await import('../lib/prisma')
  const { followUser } = await import('../lib/friends')
  const { GET, POST } = await import('../app/api/direct-conversations/[conversationId]/messages/route')
  const { POST: recall } = await import('../app/api/direct-conversations/[conversationId]/messages/[messageId]/recall/route')
  const { POST: clear } = await import('../app/api/direct-conversations/[conversationId]/clear/route')
  const suffix = randomUUID().slice(0, 8)
  const viewer = 'quote-a-' + suffix, friend = 'quote-b-' + suffix, outsider = 'quote-c-' + suffix
  const originalId = 'original-' + suffix, recentId = 'recent-' + suffix, imageId = 'legacy-image-' + suffix
  const origin = 'https://ecfc.fans'
  const request = (path: string, method = 'GET', body?: unknown) => new Request(origin + path, {
    method, headers: { origin, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const context = (conversationId: string) => ({ params: Promise.resolve({ conversationId }) })
  const path = (id: string) => '/api/direct-conversations/' + id + '/messages'
  const login = async (id: string) => {
    const user = await auth.getCurrentUserById(id)
    assert.ok(user)
    session = await auth.createSessionToken(user)
  }
  const get = (thread: string, suffix = '') => GET(request(path(thread) + suffix), context(thread))
  const send = (thread: string, body: unknown) => POST(request(path(thread), 'POST', body), context(thread))
  const privateJson = async (response: Response, status: number) => {
    assert.equal(response.status, status, response.status === status ? undefined : await response.clone().text())
    assert.match(response.headers.get('cache-control') || '', /private.*no-store/)
    return response.json()
  }
  try {
    await prisma.user.createMany({ data: [viewer, friend, outsider].map(id => ({
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolated-test-only',
    })) })
    await prisma.profile.createMany({ data: [viewer, friend, outsider].map(userId => ({ userId, displayName: userId })) })
    for (const peer of [friend, outsider]) {
      assert.equal((await followUser({ id: viewer, nickname: 'Fixture A' }, peer)).status, 200)
      assert.equal((await followUser({ id: peer, nickname: 'Fixture peer' }, viewer)).status, 200)
    }
    const conversation = (peer: string) => prisma.conversation.findFirstOrThrow({
      where: { AND: [viewer, peer].map(userId => ({ ConversationParticipant: { some: { userId, isDeleted: false } } })) },
      select: { id: true },
    })
    const thread = (await conversation(friend)).id
    const wrongThread = (await conversation(outsider)).id
    const olderPrivateText = 'authorized original summary https://private.invalid/old-url'
    const recentPrivateText = 'secret after recall https://private.invalid/recalled-url'
    const now = Date.now()
    const pack = await prisma.stickerPack.create({ data: { name: 'Quote fixture pack', status: 'APPROVED', creatorId: viewer, isOfficial: true } })
    const sticker = await prisma.sticker.create({ data: { packId: pack.id, name: 'Quote fixture', url: 'https://private.invalid/sticker.png' } })
    const unavailableShareId = 'unavailable-share-' + suffix
    await prisma.directMessage.createMany({ data: [
      { id: originalId, conversationId: thread, senderId: friend, createdAt: new Date(now - 900000), content: olderPrivateText },
      { id: recentId, conversationId: thread, senderId: friend, createdAt: new Date(now - 2000), content: recentPrivateText },
      { id: imageId, conversationId: thread, senderId: friend, createdAt: new Date(now - 890000), content: '', type: 'IMAGE', imageUrl: 'https://private.invalid/image.png' },
      { id: unavailableShareId, conversationId: thread, senderId: friend, createdAt: new Date(now - 880000), content: 'shared fixture',
        type: 'POST_SHARE', metadata: { postId: 'nonexistent-' + suffix, title: 'must not expose preview', imageUrl: 'https://private.invalid/inaccessible.png' } },
      ...Array.from({ length: 72 }, (_, i) => ({
        id: 'history-' + suffix + '-' + i, conversationId: thread, senderId: friend,
        createdAt: new Date(now - 500000 + i * 3000), content: 'synthetic newer page',
      })),
    ] })
    await login(viewer)
    const originalMissing = await privateJson(await get(thread), 200)
    assert.equal(originalMissing.messages.some((row: { id: string }) => row.id === originalId), false)
    const around = await privateJson(await get(thread, '?anchor=' + originalId), 200)
    assert.equal(around.anchorMessageId, originalId)
    assert.ok(around.messages.length <= 25)
    assert.equal(around.messages.find((row: { id: string }) => row.id === originalId)?.content, olderPrivateText)
    await privateJson(await get(wrongThread, '?anchor=' + originalId), 404)
    const attempt = { clientMessageId: randomUUID(), content: 'This is a reply', quoteMessageId: originalId }
    await privateJson(await send(wrongThread, attempt), 404)
    const first = await privateJson(await send(thread, attempt), 201)
    assert.deepEqual(first.message.quote, {
      available: true, targetMessageId: originalId, senderId: friend, summary: 'authorized original summary [链接]',
    })
    const persisted = await prisma.directMessage.findUniqueOrThrow({ where: { id: first.message.id } })
    assert.deepEqual(persisted.metadata, { kind: 'DIRECT_REPLY', version: 1, targetMessageId: originalId })
    const replay = await privateJson(await send(thread, attempt), 200)
    assert.equal(replay.duplicate, true)
    assert.equal(replay.message.id, first.message.id)
    assert.equal((await privateJson(await send(thread, { ...attempt, quoteMessageId: recentId }), 409)).code, 'DUPLICATE_MESSAGE')
    assert.equal((await privateJson(await send(thread, { ...attempt, quoteMessageId: null }), 409)).code, 'DUPLICATE_MESSAGE')
    const image = await privateJson(await send(thread, { clientMessageId: randomUUID(), content: 'image received', quoteMessageId: imageId }), 201)
    assert.equal(image.message.quote.summary, '[图片]')
    assert.doesNotMatch(JSON.stringify(image.message.quote), /private\.invalid/)
    const stickerAttempt = { clientMessageId: randomUUID(), stickerId: sticker.id, quoteMessageId: originalId }
    const stickerReply = await privateJson(await send(thread, stickerAttempt), 201)
    assert.equal(stickerReply.message.type, 'STICKER')
    assert.equal(stickerReply.message.quote.targetMessageId, originalId)
    assert.equal((await privateJson(await send(thread, stickerAttempt), 200)).duplicate, true)
    assert.equal((await privateJson(await send(thread, { ...stickerAttempt, quoteMessageId: recentId }), 409)).code, 'DUPLICATE_MESSAGE')
    const stickerAsTarget = await privateJson(await send(thread, { clientMessageId: randomUUID(), content: 'quoted a sticker', quoteMessageId: stickerReply.message.id }), 201)
    assert.equal(stickerAsTarget.message.quote.summary, '[表情包]')
    await prisma.stickerPack.update({ where: { id: pack.id }, data: { assetsDisabled: true } })
    const stickerReceipt = await privateJson(await get(thread, '?quoteReply=' + stickerAsTarget.message.id), 200)
    assert.deepEqual(stickerReceipt.quoteReceipts, [{ messageId: stickerAsTarget.message.id, quote: { available: false } }])
    const forbiddenShare = await privateJson(await send(thread, { clientMessageId: randomUUID(), content: 'blocked link', quoteMessageId: unavailableShareId }), 404)
    assert.doesNotMatch(JSON.stringify(forbiddenShare), /inaccessible\.png|must not expose preview/)
    const recent = { clientMessageId: randomUUID(), content: 'recent reply', quoteMessageId: recentId }
    const pending = await privateJson(await send(thread, recent), 201)
    assert.equal(pending.message.quote.available, true)
    await login(outsider)
    assert.equal((await get(thread, '?anchor=' + originalId)).status, 404)
    assert.equal((await send(thread, { ...attempt, clientMessageId: randomUUID() })).status, 404)
    await login(friend)
    const incoming = await privateJson(await get(thread), 200)
    const beforeReceipt = await privateJson(await get(thread, '?quoteReply=' + first.message.id), 200)
    assert.deepEqual(beforeReceipt.quoteReceipts, [{ messageId: first.message.id, quote: first.message.quote }])
    assert.equal(incoming.messages.find((row: { id: string }) => row.id === first.message.id)?.quote.summary, 'authorized original summary [链接]')
    await privateJson(await recall(request(path(thread) + '/' + recentId + '/recall', 'POST'), {
      params: Promise.resolve({ conversationId: thread, messageId: recentId }),
    }), 200)

    await login(viewer)
    const newerOnly = await privateJson(await get(thread,
      '?after=' + encodeURIComponent(new Date().toISOString() + '|zzz') + '&quoteReply=' + pending.message.id), 200)
    assert.deepEqual(newerOnly.quoteReceipts, [{ messageId: pending.message.id, quote: { available: false } }])
    assert.doesNotMatch(JSON.stringify(newerOnly), /secret after recall|recalled-url/)
    assert.deepEqual((await privateJson(await send(thread, recent), 200)).message.quote, { available: false })
    await privateJson(await get(thread, '?anchor=' + recentId), 404)
    await privateJson(await send(thread, { ...recent, clientMessageId: randomUUID() }), 404)
    await login(friend)
    await privateJson(await clear(request('/api/direct-conversations/' + thread + '/clear', 'POST'), context(thread)), 200)
    await privateJson(await get(thread, '?anchor=' + originalId), 404)
    await privateJson(await send(thread, { ...attempt, clientMessageId: randomUUID() }), 404)
    await login(viewer)
    // A different participant's clear hides only that participant's original.
    await new Promise(resolve => setTimeout(resolve, 20))
    const newReply = await privateJson(await send(thread, { ...attempt, clientMessageId: randomUUID() }), 201)
    assert.equal(newReply.message.quote.available, true)
    await login(friend)
    const afterClear = await privateJson(await get(thread), 200)
    const received = afterClear.messages.find((row: { id: string }) => row.id === newReply.message.id)
    assert.deepEqual(received?.quote, { available: false })
    assert.doesNotMatch(JSON.stringify(afterClear), /authorized original summary|old-url/)
    const legacy = await privateJson(await send(thread, { clientMessageId: randomUUID(), content: 'legacy app request' }), 201)
    assert.equal(Object.hasOwn(legacy.message, 'quote'), false)
  } finally {
    await prisma.$disconnect()
  }
})
