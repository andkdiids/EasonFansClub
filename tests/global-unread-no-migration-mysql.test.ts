import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import Module from 'node:module'
import { performance } from 'node:perf_hooks'
import test from 'node:test'

const database = process.env.GLOBAL_UNREAD_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_unread_qa'))
  throw new Error('Unread acceptance requires the isolated loopback QA schema')

test('legacy schema: real mutual follows stay in history without DM unread; private list/read/clear and notification entry remains read-only', {
  skip: !database, timeout: 180_000,
}, async (t) => {
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  let session: string | null = null
  const loader = Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }
  const previousLoad = loader._load
  loader._load = function (request, parent, isMain) {
    const actual = previousLoad.call(this, request, parent, isMain)
    if (request !== 'next/headers') return actual
    return { ...(actual as object), cookies: async () => ({ getAll: () => session ? [{ value: session }] : [] }) }
  }
  const auth = await import('../lib/auth').finally(() => { loader._load = previousLoad })
  const { prisma } = await import('../lib/prisma')
  const { Prisma } = await import('@prisma/client')
  const { actionableDirectMessagesByConversation } = await import('../lib/direct-message-unread-policy')
  const { followUser } = await import('../lib/friends')
  const { getUnreadSummary } = await import('../lib/notifications')
  const [{ GET: list }, { POST: read }, { POST: clear }, { PATCH: notify }] = await Promise.all([
    import('../app/api/direct-conversations/route'),
    import('../app/api/direct-conversations/[conversationId]/read/route'),
    import('../app/api/direct-conversations/[conversationId]/clear/route'),
    import('../app/api/notifications/route'),
  ])
  const suffix = randomUUID().slice(0, 8)
  const viewer = 'zz-unread-reader-' + suffix
  const peers = Array.from({ length: 100 }, (_, i) => 'aa-unread-peer-' + suffix + '-' + i)
  const origin = 'https://ecfc.fans'
  const request = (path: string, method = 'GET', body?: unknown) => new Request(origin + path, {
    method, headers: { origin, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const login = async (id: string) => {
    const user = await auth.getCurrentUserById(id)
    assert.ok(user)
    session = await auth.createSessionToken(user)
  }
  const rows = async () => {
    const response = await list(request('/api/direct-conversations'))
    assert.equal(response.status, 200)
    assert.match(response.headers.get('cache-control') || '', /private.*no-store/)
    return (await response.json()).conversations as { id: string; unreadCount: number; latestMessage: { type: string } }[]
  }
  const notice = (viewerId: string, ids: { id: string; source: 'personal' | 'system' }[]) => notify(
    request('/api/notifications', 'PATCH', { mode: 'visible', viewerId, ids }),
  )
  try {
    await prisma.user.createMany({ data: [viewer, ...peers].map(id => ({
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolated-test-only',
    })) })
    await prisma.profile.createMany({ data: [viewer, ...peers].map(userId => ({ userId, displayName: userId })) })
    for (let i = 0; i < peers.length; i += 8) {
      await Promise.all(peers.slice(i, i + 8).map(async (peer) => {
        assert.equal((await followUser({ id: viewer, nickname: 'Synthetic reader' }, peer)).status, 200)
        const reciprocal = await followUser({ id: peer, nickname: 'Synthetic peer' }, viewer)
        assert.equal(reciprocal.status, 200)
        assert.equal(reciprocal.body.friendshipCreated, true)
      }))
    }
    const history = await prisma.directMessage.findMany({
      where: {
        senderId: { in: peers }, type: 'SYSTEM', clientMessageId: { startsWith: 'mutual-follow:' },
        Conversation: { ConversationParticipant: { some: { userId: viewer, isDeleted: false } } },
      },
      select: { id: true, content: true, conversationId: true, senderId: true },
    })
    assert.equal(history.length, 100)
    // The fixture system greeting also goes through sequence-aware system writes.
    // Pick a genuinely visible thread instead of assuming an unsequenced row
    // with a future fixture timestamp can override its latest committed greeting.
    await login(viewer)
    const visibleThread = (await rows())[0]?.id
    const chosen = history.find(row => row.conversationId === visibleThread)
    assert.ok(chosen, 'a seeded greeting belongs to the visible inbox page')
    const at = Date.now()
    const base = { conversationId: chosen.conversationId, senderId: chosen.senderId }
    await prisma.directMessage.create({ data: {
      ...base, type: 'SYSTEM', content: 'fixture with the historic alternate message',
      clientMessageId: ['mutual-follow', chosen.senderId, viewer, suffix].join(':'),
      createdAt: new Date(at + 100),
    } })
    const initial = await rows()
    assert.equal(initial.length, 30, 'unchanged list presentation limit')
    assert.ok(initial.every(row => row.unreadCount === 0))
    assert.equal(initial.find(row => row.id === chosen.conversationId)?.latestMessage.type, 'SYSTEM')
    const before = await getUnreadSummary(viewer)
    assert.equal(before.directMessages, 0)
    assert.equal(before.total, before.notifications)
    assert.ok(before.notifications > 0)
    assert.equal(await prisma.notification.count({ where: { recipientId: viewer, type: 'FOLLOW' } }), 100)
    assert.equal(await prisma.mobilePushDelivery.count({ where: { userId: viewer, dedupeKey: { startsWith: 'dm:' } } }), 0)

    // An unrelated SYSTEM with a NULL key and a real TEXT copied verbatim
    // from the greeting are each real unread; a deleted message is not.
    await prisma.directMessage.create({ data: { ...base, type: 'SYSTEM', content: 'unrelated system fixture', createdAt: new Date(at + 200) } })
    await prisma.directMessage.create({ data: { ...base, type: 'TEXT', isDeleted: true, content: 'recalled fixture', createdAt: new Date(at + 300) } })
    const real = await prisma.directMessage.create({ data: { ...base, type: 'TEXT', content: chosen.content, createdAt: new Date(at + 400) } })
    assert.deepEqual((await rows()).filter(row => row.unreadCount).map(row => [row.id, row.unreadCount]), [[chosen.conversationId, 2]])
    const after = await getUnreadSummary(viewer)
    assert.deepEqual([after.directMessages, after.notifications], [2, before.notifications])
    const ctx = { params: Promise.resolve({ conversationId: chosen.conversationId }) }
    const path = '/api/direct-conversations/' + chosen.conversationId
    assert.equal((await read(request(path + '/read', 'POST', { messageId: real.id }), ctx)).status, 200)
    assert.equal((await getUnreadSummary(viewer)).directMessages, 0)
    await prisma.directMessage.create({ data: { ...base, type: 'TEXT', content: 'before clear', createdAt: new Date(at + 500) } })
    assert.equal((await getUnreadSummary(viewer)).directMessages, 1)
    await login(chosen.senderId)
    assert.equal((await clear(request(path + '/clear', 'POST', {}), ctx)).status, 200)
    assert.equal((await getUnreadSummary(viewer)).directMessages, 1, 'peer clearing their own view cannot suppress viewer unread')
    await login(viewer)
    assert.equal((await rows()).find(row => row.id === chosen.conversationId)?.unreadCount, 1)
    // Seed all synthetic messages before the real clear timestamp.
    const waitForClock = at + 510 - Date.now()
    if (waitForClock > 0) await new Promise(resolve => setTimeout(resolve, waitForClock))
    assert.equal((await clear(request(path + '/clear', 'POST', {}), ctx)).status, 200)
    assert.equal((await getUnreadSummary(viewer)).directMessages, 0)
    assert.ok(!(await rows()).some(row => row.id === chosen.conversationId))
    assert.equal(await prisma.directMessage.count({ where: { id: { in: history.map(row => row.id) } } }), 100)

    const ranked = history.filter(item => item.id !== chosen.id)
    const manual = ranked[0]
    const olderUnread = ranked.slice(1, 7)
    const newerRead = ranked.slice(7, 37)
    const olderTime = new Date(at + 2_000), newerTime = new Date(at + 4_000)
    await prisma.directMessage.createMany({ data: [
      ...olderUnread.map(item => ({ conversationId: item.conversationId, senderId: item.senderId, type: 'TEXT' as const, content: 'Actual unread', createdAt: olderTime })),
      ...newerRead.map(item => ({ conversationId: item.conversationId, senderId: item.senderId, type: 'SYSTEM' as const, clientMessageId: 'mutual-follow:ranking-fixture:' + suffix, content: 'Automatic greeting', createdAt: newerTime })),
    ] })
    await prisma.conversationParticipant.update({ where: { conversationId_userId: { conversationId: manual.conversationId, userId: viewer } }, data: { pinnedAt: new Date(at) } })
    const orphan = ranked[37]
    await prisma.conversationParticipant.update({ where: { conversationId_userId: { conversationId: orphan.conversationId, userId: orphan.senderId } }, data: { isDeleted: true } })
    await prisma.directMessage.create({ data: { conversationId: orphan.conversationId, senderId: orphan.senderId, type: 'TEXT', content: 'Hidden peer fixture', createdAt: newerTime } })
    assert.equal((await getUnreadSummary(viewer)).directMessages, 6)
    // Exercise the same SQL template under EXPLAIN in the isolated schema.
    let plan = ''
    let exactUnreadSql = ''
    const plannedDb = {
      $queryRaw: async <T>(strings: TemplateStringsArray, ...params: unknown[]): Promise<T> => {
        const statement = Prisma.sql(strings, ...params)
        // Use MySQL's raw CLI output for EXPLAIN; Prisma's prepared response
        // does not expose this non-SELECT result's column in hosted MySQL.
        // Prisma's MySQL DDL uses utf8mb4_unicode_ci. Align the CLI session and
        // generated hex literals to it rather than changing indexed columns.
        const sql = statement.strings[0] + statement.values.map((value, i) => {
          assert.ok(typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value)))
          const literal = typeof value === 'string' ? 'CONVERT(0x' + Buffer.from(value).toString('hex') + ' USING utf8mb4) COLLATE utf8mb4_unicode_ci' : String(value)
          return literal + statement.strings[i + 1]
        }).join('')
        exactUnreadSql = sql
        assert.ok(isolated)
        plan = execFileSync(process.env.MYSQL_BINARY || 'mysql', [
          '--no-defaults', '--protocol=TCP', '--batch', '--raw', '--skip-column-names', '--connect-timeout=5',
          '--host=' + isolated.hostname, '--port=' + (isolated.port || '3306'),
          '--user=' + decodeURIComponent(isolated.username), '--database=ecfc_unread_qa',
        ], {
          input: 'SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;\nEXPLAIN FORMAT=JSON ' + sql + ';\n',
          encoding: 'utf8', env: { ...process.env, MYSQL_PWD: decodeURIComponent(isolated.password) },
          stdio: ['pipe', 'pipe', 'pipe'],
        }).trim()
        return prisma.$queryRaw<T>(statement)
      },
    } as Pick<typeof prisma, '$queryRaw'>
    assert.equal((await actionableDirectMessagesByConversation(plannedDb, viewer)).size, 6)
    const legacyUnreadSql = exactUnreadSql
    assert.equal((await actionableDirectMessagesByConversation(plannedDb, viewer, undefined, true)).size, 6)
    assert.notEqual(exactUnreadSql, legacyUnreadSql, "the live sequence query must be measured separately")
    assert.match(exactUnreadSql, /dm\.sequence > cp\.lastReadSequence/)
    assert.ok(plan.trim(), 'isolated MySQL returned an empty EXPLAIN plan')
    const explainedPlan: unknown = JSON.parse(plan)
    assert.ok(explainedPlan && typeof explainedPlan === 'object' && 'query_block' in explainedPlan)
    const nodes: Array<Record<string, unknown>> = []
    const collect = (value: unknown) => {
      if (!value || typeof value !== 'object') return
      if ('table_name' in value) nodes.push(value as Record<string, unknown>)
      for (const child of Object.values(value)) collect(child)
    }
    collect(explainedPlan)
    assert.ok(nodes.some(node => node.table_name === 'dm'))
    const planDigest = nodes.map(({ table_name, access_type, key, rows_examined_per_scan }) =>
      ({ table_name, access_type, key, rows_examined_per_scan }))
    const samples: number[] = []
    for (let sample = 0; sample < 3; sample++) {
      const start = performance.now()
      assert.equal((await rows()).length, 30)
      samples.push(Math.round(performance.now() - start))
    }
    t.diagnostic('100 synthetic threads, exact unread SQL EXPLAIN: ' + JSON.stringify(planDigest) + '; list request ms: ' + samples.join(','))
    // All unrelated conversations belong exclusively to existing synthetic peers.
    // Exercise a disproportionate shared message table without inflating the target's inbox.
    const unrelatedThreads = 6_000
    const messagesPerUnrelatedThread = 10
    for (let start = 0; start < unrelatedThreads; start += 300) {
      const threads = Array.from({ length: 300 }, (_, i) => {
        const n = start + i
        return { id: 'perf-thread-' + suffix + '-' + n, first: peers[n % peers.length],
          second: peers[(n + 1 + Math.floor(n / peers.length)) % peers.length] }
      })
      await prisma.conversation.createMany({ data: threads.map(({ id }) => ({ id })) })
      await prisma.conversationParticipant.createMany({ data: threads.flatMap(({ id, first, second }) =>
        [first, second].map(userId => ({ conversationId: id, userId }))) })
      await prisma.directMessage.createMany({ data: threads.flatMap(({ id, first, second }) =>
        Array.from({ length: messagesPerUnrelatedThread }, (_, n) => ({
          conversationId: id, senderId: n % 2 ? first : second, type: 'TEXT' as const,
          createdAt: new Date(at + n), content: 'Synthetic unrelated message',
        }))) })
    }
    // Use synchronized stats for deterministic comparison; loopback guard remains mandatory.
    await prisma.$queryRaw`ANALYZE TABLE ConversationParticipant, DirectMessage`
    assert.ok(isolated && exactUnreadSql)
    const benchCli = (statement: string) => execFileSync(process.env.MYSQL_BINARY || 'mysql', [
      '--no-defaults', '--protocol=TCP', '--batch', '--raw', '--skip-column-names', '--connect-timeout=5',
      '--host=' + isolated.hostname, '--port=' + (isolated.port || '3306'),
      '--user=' + decodeURIComponent(isolated.username), '--database=ecfc_unread_qa',
    ], {
      input: 'SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;\n' + statement + ';\n',
      encoding: 'utf8', env: { ...process.env, MYSQL_PWD: decodeURIComponent(isolated.password) },
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim()
    const candidate = exactUnreadSql.replace(/^SELECT\s+/i, 'SELECT STRAIGHT_JOIN ')
    assert.notEqual(candidate, exactUnreadSql, 'comparison variant must force viewer-first join')
    for (const [name, sql] of [['legacy', legacyUnreadSql], ['baseline', exactUnreadSql], ['viewer-first', candidate]] as const) {
      const tree = benchCli('EXPLAIN ANALYZE ' + sql)
      // Match the DirectMessage iterator, not the filter above it. Indexed
      // probe work is average rows per loop × actual loops.
      const trace = tree.split('\n').find(line => /(?:index|table scan).*\bdm\b/i.test(line))
      assert.ok(trace, name + ': missing DirectMessage iterator: ' + tree)
      const actual = /actual time=[^)]*?rows=([\d.]+) loops=(\d+)/.exec(trace)
      assert.ok(actual, name + ': missing actual rows/loops: ' + trace)
      const visited = Number(actual[1]) * Number(actual[2])
      t.diagnostic(name + ' actual DirectMessage visits=' + visited + ': ' + trace.trim())
      // Expected target work is ~140; threshold >20× that but <5% of
      // unrelated rows. Assert operations, not noisy CI wall-clock.
      assert.ok(visited < unrelatedThreads * messagesPerUnrelatedThread * 0.05,
        name + ' visited too many unrelated rows: ' + visited + '\n' + tree)
      // Either index can probe the same conversationId prefix. Adding the
      // sequence key must not make a full table or cross-thread scan pass.
      assert.match(trace, /index (?:lookup|range scan|skip scan) on dm using DirectMessage_conversationId_(?:createdAt_idx|sequence_key)\b[^\n]*\(conversationId=cp\.conversationId\)/i)
    }
    const loadedSamples: number[] = []
    for (let sample = 0; sample < 5; sample++) {
      const start = performance.now()
      assert.equal((await rows()).length, 30)
      assert.equal((await getUnreadSummary(viewer)).directMessages, 6)
      loadedSamples.push(Math.round(performance.now() - start))
    }
    t.diagnostic('100 target threads / 60000 unrelated messages: combined HTTP inbox + summary getter ms: ' + loadedSamples.join(','))
    const inspect = await list(request('/api/direct-conversations?inspect=unread-counts&userId=' + encodeURIComponent(peers[1])))
    assert.equal(inspect.status, 200)
    assert.match(inspect.headers.get('cache-control') || '', /private.*no-store/)
    const breakdown = (await inspect.json()).directMessages
    assert.deepEqual(Object.keys(breakdown).sort(), ['actionable', 'automaticGreeting', 'unavailablePeer'])
    assert.equal(breakdown.actionable, 6)
    assert.ok(breakdown.automaticGreeting >= 30)
    assert.equal(breakdown.unavailablePeer, 1)
    const rankedRows = await rows()
    assert.equal(rankedRows[0].id, manual.conversationId, 'manual pin remains first')
    assert.deepEqual(rankedRows.slice(1, 7).map(row=>row.id).sort(), olderUnread.map(r=>r.conversationId).sort(), 'six old genuine unread chats are reachable on the first page')
    assert.deepEqual(rankedRows.slice(1,7).map(row=>row.unreadCount), [1,1,1,1,1,1])
    const pageOne = await (await list(request('/api/direct-conversations'))).json()
    assert.ok(pageOne.nextOffset, 'older chats can be paged instead of being silently hidden')
    const secondPath = '/api/direct-conversations?offset=' + pageOne.nextOffset + '&orderVersion=' + pageOne.orderVersion
    assert.match(pageOne.orderVersion, /^[A-Za-z0-9_-]{43}$/)
    assert.equal((await list(request('/api/direct-conversations?offset=30030'))).status, 400)
    assert.equal((await list(request('/api/direct-conversations?offset=30'))).status, 400)
    assert.equal((await list(request('/api/direct-conversations?offset=30&orderVersion=bad'))).status, 400)
    const second = await (await list(request(secondPath))).json()
    assert.equal(second.conversations.length, 30)
    assert.equal(second.conversations.some((row: { id: string }) => rankedRows.some(one=>one.id===row.id)), false)
    const originalFirstOverflow = second.conversations[0].id
    for (const [i, row] of olderUnread.entries()) {
      const newest = await prisma.directMessage.findFirstOrThrow({ where: { conversationId: row.conversationId, type: 'TEXT' }, orderBy: { createdAt: 'desc' } })
      assert.equal((await read(request('/api/direct-conversations/' + row.conversationId + '/read', 'POST', { messageId: newest.id }), {params:Promise.resolve({conversationId:row.conversationId})})).status, 200)
      if (i === 0) {
        const stale = await list(request(secondPath))
        assert.equal(stale.status, 409)
        assert.equal((await stale.json()).code, 'INBOX_ORDER_CHANGED')
        const restarted = await (await list(request('/api/direct-conversations'))).json()
        assert.notEqual(restarted.orderVersion, pageOne.orderVersion)
        assert.ok(restarted.conversations.some((entry: { id: string }) => entry.id === originalFirstOverflow), 'the original 31st row is recovered on the fresh first page')
      }
    }
    assert.equal((await getUnreadSummary(viewer)).directMessages, 0)
    const afterRankingRead = await rows()
    assert.equal(afterRankingRead[0].id, manual.conversationId)
    assert.ok(afterRankingRead.slice(1).every(row => !olderUnread.some(old=>old.conversationId===row.id)), 'after read, prior unread no longer receives auto priority')
    assert.equal(await prisma.conversationParticipant.count({where:{userId:viewer,pinnedAt:{not:null}}}), 1, 'only the manual pin was persisted')

    const [valid, mirror, other, later, live, expiry] = ['valid', 'mirror', 'other', 'later', 'live', 'expiry'].map(id => id + suffix)
    await prisma.notification.createMany({ data: [
      { id: valid, recipientId: viewer, type: 'FOLLOW', title: 'Valid follow' },
      { id: mirror, recipientId: viewer, type: 'MESSAGE', title: 'Legacy mirror' },
      { id: other, recipientId: peers[0], type: 'SYSTEM', title: 'Other account' },
    ] })
    await prisma.systemNotification.createMany({ data: [
      { id: live, createdById: peers[0], title: 'Visible', content: 'Fixture' },
      { id: expiry, createdById: peers[0], title: 'Expired', content: 'Fixture', expireAt: new Date('2020-01-01') },
    ] })
    const review = 'hidden-review-' + suffix
    await prisma.notification.create({ data: { id: review, recipientId: viewer, type: 'REVIEW', title: 'Reviewer only' } })
    const captured = [
      { id: valid, source: 'personal' }, { id: mirror, source: 'personal' }, { id: other, source: 'personal' },
      { id: live, source: 'system' }, { id: expiry, source: 'system' },
    ] as const
    await prisma.notification.create({ data: { id: later, recipientId: viewer, type: 'SYSTEM', title: 'Arrived later' } })
    const { GET: notificationList } = await import('../app/api/notifications/route')
    const { POST: readOne } = await import('../app/api/notifications/[notificationId]/read/route')
    const { POST: readAll } = await import('../app/api/notifications/read-all/route')
    const { markAllUnifiedNotificationsRead } = await import('../lib/notifications')
    assert.equal((await notificationList(request('/api/notifications?page=1&pageSize=5'))).status, 200)
    assert.equal((await notificationList(request('/api/notifications?page=2&pageSize=5&category=application'))).status, 200)
    for (const viewerId of [viewer, peers[0]]) {
      assert.deepEqual((await (await notice(viewerId, [...captured])).json()).receipts, [])
    }
    assert.equal((await notify(request('/api/notifications', 'PATCH', { ids: [] }))).status, 400)
    for (const id of [valid, mirror, other, later]) {
      assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id } })).readAt, null, id)
    }
    const one = (id: string, createdAt?: Date) => readOne(
      request('/api/notifications/' + id + '/read', 'POST', { source: 'personal', createdAt }),
      { params: Promise.resolve({ notificationId: id }) },
    )
    assert.equal((await one(other)).status, 404)
    assert.equal((await one(mirror)).status, 404)
    assert.equal((await one(review)).status, 404)
    const firstRead = await (await one(valid)).json()
    assert.ok(firstRead.readAt)
    assert.equal((await (await one(valid)).json()).readAt, firstRead.readAt)
    assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: later } })).readAt, null)

    // Supply the fixed timestamp captured when handling an explicit action.
    // Other writes have committed by the time the bulk predicates execute.
    const cutoff = new Date(Date.now() + 30_000)
    const afterCutoff = new Date(cutoff.getTime() + 1)
    const [newNotice, aggregate, newSystem] = ['new-notice', 'aggregate', 'new-system'].map(id => id + suffix)
    await prisma.notification.createMany({ data: [
      { id: newNotice, recipientId: viewer, type: 'SYSTEM', title: 'Arrived during request', createdAt: afterCutoff, updatedAt: afterCutoff },
      { id: aggregate, recipientId: viewer, type: 'LIKE', title: 'Aggregate received a new interaction', createdAt: new Date(cutoff.getTime() - 1), updatedAt: afterCutoff },
    ] })
    await prisma.systemNotification.create({
      data: { id: newSystem, createdById: peers[0], title: 'After cutoff', content: 'Fixture', createdAt: afterCutoff, updatedAt: afterCutoff, publishAt: afterCutoff },
    })
    assert.equal((await one(aggregate, new Date(cutoff.getTime() - 2))).status, 404, 'old aggregate revision must not clear the new item')
    await markAllUnifiedNotificationsRead(viewer, cutoff)
    assert.ok((await prisma.notification.findUniqueOrThrow({ where: { id: later } })).readAt)
    for (const id of [mirror, other, newNotice, aggregate, review]) {
      assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id } })).readAt, null, id)
    }
    assert.deepEqual((await prisma.systemNotificationRead.findMany({
      where: { userId: viewer, notificationId: { in: [live, expiry, newSystem] } }, select: { notificationId: true },
    })).map(row => row.notificationId), [live])
    const unreadConversation = ranked[38]
    await prisma.directMessage.create({ data: { conversationId: unreadConversation.conversationId, senderId: unreadConversation.senderId, type: 'TEXT', content: 'Unrelated DM' } })
    assert.equal((await getUnreadSummary(viewer)).directMessages, 1)
    assert.equal((await readAll(request('/api/notifications/read-all', 'POST'))).status, 200)
    assert.equal((await getUnreadSummary(viewer)).directMessages, 1)
    assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: review } })).readAt, null)
    // Make the actor privileged from creation. Direct role mutation on a
    // previously used peer can leave the current-user auth cache stale.
    const reviewer = 'synthetic-reviewer-' + suffix
    const reviewerNotice = 'authorized-review-' + suffix
    const reviewerBulkNotice = 'authorized-review-bulk-' + suffix
    await prisma.user.create({ data: {
      id: reviewer, username: reviewer, usernameNormalized: reviewer, nickname: reviewer,
      passwordHash: 'isolated-test-only', role: 'SUPER_ADMIN',
    } })
    await prisma.profile.create({ data: { userId: reviewer, displayName: 'Synthetic reviewer' } })
    const beforeReviewClick = new Date(Date.now() - 1_000)
    await prisma.notification.createMany({ data: [reviewerNotice, reviewerBulkNotice].map(id => ({
      id, recipientId: reviewer, type: 'REVIEW', title: 'Authorized review',
      key: 'post-review:' + id, link: '/admin/posts/review?postId=' + id,
      createdAt: beforeReviewClick, updatedAt: beforeReviewClick,
    })) })
    assert.equal((await auth.getCurrentUserById(reviewer))?.role, 'SUPER_ADMIN')
    await login(reviewer)
    const reviewPage = await notificationList(request('/api/notifications?page=1&pageSize=10&category=review'))
    assert.equal(reviewPage.status, 200)
    const reviewBody = await reviewPage.json()
    assert.ok(reviewBody.items.some((item: { id: string }) => item.id === reviewerNotice))
    assert.deepEqual((await (await notice(reviewer, [{ id: reviewerNotice, source: 'personal' }])).json()).receipts, [])
    for (const id of [reviewerNotice, reviewerBulkNotice]) {
      assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id } })).readAt, null)
    }
    assert.equal((await one(reviewerNotice, beforeReviewClick)).status, 200)
    assert.ok((await prisma.notification.findUniqueOrThrow({ where: { id: reviewerNotice } })).readAt)
    assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: reviewerBulkNotice } })).readAt, null)
    assert.equal((await readAll(request('/api/notifications/read-all', 'POST'))).status, 200)
    assert.ok((await prisma.notification.findUniqueOrThrow({ where: { id: reviewerBulkNotice } })).readAt)
    assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: newNotice } })).readAt, null)
  } finally {
    await prisma.$disconnect()
  }
})
