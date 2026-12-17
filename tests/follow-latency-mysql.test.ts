import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import test from 'node:test'
import { assertLoopbackFollowQa } from '../lib/follow-perf-qa'

function explainFixture(query: { sql: string; values: unknown[] }, qa: string) {
  // Explain is not permitted in SQL PREPARE on MySQL 8. Use only encoded
  // synthetic fixture literals here; application queries stay parameterized.
  const url = new URL(assertLoopbackFollowQa(qa, process.env.NODE_ENV))
  assert.match(query.sql, /^\s*SELECT\s/i)
  assert.ok(!query.sql.includes(';'))
  let binding = 0
  const sql = query.sql.replace(/\?/g, () => {
    const value = query.values[binding++]
    if (value instanceof Date) {
      assert.ok(Number.isFinite(value.getTime()))
      const utc = value.toISOString().slice(0, 23).replace('T', ' ')
      return "CAST('" + utc + "' AS DATETIME(3))"
    }
    assert.equal(typeof value, 'string')
    const bytes = Buffer.from(value as string, 'utf8').toString('hex')
    return "_utf8mb4 X'" + bytes + "' COLLATE utf8mb4_unicode_ci"
  })
  assert.equal(binding, query.values.length)
  const out = spawnSync('mysql', [
    '--no-defaults', '--protocol=TCP', '--host=127.0.0.1', '--port=' + url.port,
    '--user=' + url.username, '--database=ecfc_follow_perf_qa', '--default-character-set=utf8mb4',
    '--batch', '--raw', '--skip-column-names', '--binary-mode', '--connect-timeout=3',
  ], {
    encoding: 'utf8', input: 'SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;\nEXPLAIN FORMAT=JSON ' + sql + ';\n', timeout: 7500, maxBuffer: 256 * 1024,
    env: { ...process.env, MYSQL_PWD: url.password },
  })
  // The SQL plan can contain literal values. Never print stdout or stderr.
  if (out.error || out.status !== 0) {
    const spawnCode = (out.error as NodeJS.ErrnoException | undefined)?.code
    const serverCode = /\bERROR\s+(\d{3,5})\b/i.exec(out.stderr ?? '')?.[1]
    const failure = serverCode ? 'mysql-' + serverCode
      : spawnCode === 'ENOENT' ? 'client-not-installed'
      : spawnCode === 'EACCES' ? 'client-not-executable'
      : spawnCode === 'ETIMEDOUT' ? 'client-timeout'
      : spawnCode === 'ENOBUFS' ? 'client-output-limit'
      : /unknown (?:option|variable)|unrecognized option/i.test(out.stderr ?? '') ? 'client-option'
      : out.signal ? 'client-interrupted'
      : out.error ? 'client-launch'
      : 'client-exit-' + String(out.status)
    throw new Error('Isolated MySQL execution plan failed [' + failure + ']')
  }
  try { return JSON.parse(out.stdout) as unknown }
  catch { throw new Error('Isolated MySQL execution plan failed [invalid-json]') }
}

function indexedOperations(plan: unknown) {
  const operations: Array<{ table: string; access: string; key: string | null; possibleKeyCount: number }> = []
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    const node = value as Record<string, unknown>
    if (typeof node.table_name === 'string' && typeof node.access_type === 'string') {
      operations.push({
        table: node.table_name,
        access: node.access_type,
        key: typeof node.key === 'string' ? node.key : null,
        possibleKeyCount: Array.isArray(node.possible_keys) ? node.possible_keys.length : 0,
      })
    }
    for (const nested of Object.values(node)) visit(nested)
  }
  visit(plan)
  return operations
}


const enabled = process.env.FOLLOW_PERF_QA === '1'

test('compare one-way hot recipient vs dispersed recipients on disposable MySQL 8', { skip: !enabled, timeout: 90_000 }, async t => {
  // Validate before importing any Prisma client or allowing any write.
  const qa = assertLoopbackFollowQa(process.env.FOLLOW_PERF_DATABASE_URL, process.env.NODE_ENV)
  if ('prisma' in globalThis) throw new Error('Run the dedicated fixture in its own process with no existing client')
  process.env.DATABASE_URL = qa
  process.env.FOLLOW_OBSERVABILITY = '1'
  const { prisma } = await import('../lib/prisma')
  const { followUser } = await import('../lib/friends')
  const { readAndResetFollowMetrics } = await import('../lib/follow-observability')
  const prefix = 'fps-' + randomUUID().slice(0, 8)
  const createdIds: string[] = []
  const lastInfo = console.info
  const deadline = performance.now() + 50_000
  // The older generic notification logger includes user IDs. Keep test output purely aggregate.
  console.info = (...args) => { if (args[0] !== '[notifications.write]') lastInfo(...args) }
  try {
    const [rows, engine] = await Promise.all([
      prisma.user.count(),
      prisma.$queryRaw<Array<{ version: string }>>`SELECT VERSION() AS version`,
    ])
    assert.equal(rows, 0, 'Refusing nonempty test schema')
    assert.match(engine[0]?.version ?? '', /^8\./, 'Use a disposable MySQL 8 service')
    const large = process.env.FOLLOW_PERF_LARGE_QA === '1'
    const compare = process.env.FOLLOW_PERF_COMPARE_QA === '1'
    const levels = compare ? (large ? [10, 25] : [10]) : (large ? [1, 5, 10, 25, 50, 100] : [1, 5, 10])
    for (const wave of levels.flatMap(concurrency => Array.from({ length: large ? 1 : 3 }, (_, trial) => ({ concurrency, trial })))) {
      const { concurrency, trial } = wave
      const reverse = (concurrency + trial) % 2 === 1
      const arms = compare
        ? [['baseline', 'hot'], ['candidate', 'spread'], ['baseline', 'spread'], ['candidate', 'hot']]
        : [['baseline', 'hot'], ['baseline', 'spread']]
      if (reverse) arms.reverse()
      for (const [variant, shape] of arms) {
        process.env.FOLLOW_COMBINED_PAIR_READS = variant === 'candidate' ? '1' : '0'
        assert.ok(performance.now() < deadline, 'Stopped benchmark before further ramp; time budget exhausted')
        const fixture = prefix + '-' + concurrency + '-' + trial + '-' + variant + '-' + shape
        const actors = Array.from({ length: concurrency }, (_, i) => fixture + '-a' + i)
        const recipients = Array.from({ length: shape === 'hot' ? 1 : concurrency }, (_, i) => fixture + '-b' + i)
        const ids = [...actors, ...recipients]
        await prisma.user.createMany({ data: ids.map(id => ({ id, username: id, usernameNormalized: id, passwordHash: 'synthetic-test', nickname: 'Synthetic' })) })
        createdIds.push(...ids)
        await prisma.profile.createMany({ data: ids.map(userId => ({ userId, displayName: 'Synthetic' })) })
        readAndResetFollowMetrics()
        const wall = performance.now()
        const outcomes = await Promise.allSettled(actors.map(async (actor, i) => {
          const start = performance.now()
          const recipient = recipients[shape === 'hot' ? 0 : i]
          const result = await followUser({ id: actor, nickname: 'Synthetic' }, recipient)
          return { status: result.status, relation: result.body.relation, ms: performance.now() - start }
        }))
        const wallMs = performance.now() - wall
        const metrics = readAndResetFollowMetrics()
        const successes = outcomes.filter(o => o.status === 'fulfilled' && o.value.status === 200 && o.value.relation === 'FOLLOWING')
        const elapsed = outcomes.flatMap(o => o.status === 'fulfilled' ? [o.value.ms] : []).sort((a,b) => a-b)
        const percentile = (p: number) => elapsed.length ? Math.round(elapsed[Math.ceil(elapsed.length * p) - 1] * 100) / 100 : null
        t.diagnostic(JSON.stringify({
          label: 'isolated synthetic service call, not HTTP/production', shape, variant, concurrency, trial, pool: 8,
          successful: successes.length, failed: concurrency - successes.length,
          wallMs: Math.round(wallMs * 100) / 100, p50Ms: percentile(.50), p95Ms: percentile(.95), p99Ms: percentile(.99),
          metrics,
        }))
        assert.equal(successes.length, concurrency, 'Failed follow; stop instead of increasing concurrency')
        assert.equal(metrics.outcomes.ok, concurrency)
        assert.equal(metrics.outcomes.notice_error, 0)
        assert.ok(metrics.histograms.relation_lock_query.count >= concurrency)
        assert.ok(metrics.histograms.notice_lock_query.count >= concurrency)
        const [authority, projection, notices] = await Promise.all([
          prisma.friendFollow.count({ where: { followerId: { in: actors }, followedId: { in: recipients } } }),
          prisma.follow.count({ where: { followerId: { in: actors }, followingId: { in: recipients } } }),
          prisma.notification.count({ where: { actorId: { in: actors }, recipientId: { in: recipients }, type: 'FOLLOW' } }),
        ])
        assert.deepEqual([authority, projection, notices], [concurrency, concurrency, concurrency])
      }
    }

    if (compare) {
      // Match literal encoding to the known disposable schema, without
      // casting any indexed column or changing either application query.
      const [collations] = await prisma.$queryRaw<Array<{ total: bigint; matching: bigint }>>`
        SELECT COUNT(*) AS total, SUM(COLLATION_NAME = 'utf8mb4_unicode_ci') AS matching
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND (
          (TABLE_NAME = 'User' AND COLUMN_NAME IN ('id', 'status')) OR
          (TABLE_NAME = 'Profile' AND COLUMN_NAME = 'userId') OR
          (TABLE_NAME = 'Block' AND COLUMN_NAME IN ('blockerId', 'blockedId')) OR
          (TABLE_NAME = 'FriendFollow' AND COLUMN_NAME IN ('followerId', 'followedId')) OR
          (TABLE_NAME = 'Notification' AND COLUMN_NAME IN ('recipientId', 'actorId', 'type', 'title'))
        )
      `
      assert.deepEqual([Number(collations?.total), Number(collations?.matching)], [11, 11],
        'Refusing an EXPLAIN literal adapter that does not match all compared fixture columns')
      const { evaluateFollowPairRead, pairEligibilityQuery, followNoticeQuery, followNoticeTitles } = await import('../lib/follow-pair-reads')
      const [a, b] = [prefix + '-policy-a', prefix + '-policy-b']
      createdIds.push(a, b)
      const actor = { id: a, nickname: 'Synthetic' }
      const since = new Date(Date.now() - 5 * 60_000)
      async function seed(id: string, profile: boolean) {
        await prisma.user.create({ data: { id, username: id, usernameNormalized: id, passwordHash: 'synthetic-test', nickname: 'Synthetic', ...(profile ? { Profile: { create: { displayName: 'Synthetic' } } } : {}) } })
      }
      await seed(a, false)
      await seed(b, true)
      process.env.FOLLOW_COMBINED_PAIR_READS = '1'
      assert.equal((await followUser(actor, b)).status, 403, 'Locked guard rejects source with missing profile')
      await prisma.profile.create({ data: { userId: a, displayName: 'Synthetic' } })
      for (const update of [{ status: 'DISABLED' as const }, { isDeleted: true }]) {
        await prisma.user.update({ where: { id: a }, data: update })
        assert.equal((await followUser(actor, b)).status, 403, 'Locked guard rejects disabled/soft-deleted source')
        await prisma.user.update({ where: { id: a }, data: { status: 'ACTIVE', isDeleted: false } })
      }
      for (const [blockerId, blockedId] of [[a, b], [b, a]]) {
        await prisma.block.create({ data: { blockerId, blockedId } })
        const allowed = await evaluateFollowPairRead(prisma, pairEligibilityQuery(a, b))
        assert.equal(allowed, false, 'Locked query predicate rejects a block in either direction')
        assert.equal((await followUser(actor, b)).status, 403)
        await prisma.block.delete({ where: { blockerId_blockedId: { blockerId, blockedId } } })
      }
      assert.equal(await evaluateFollowPairRead(prisma, pairEligibilityQuery(a, a)), false, 'One matching row never becomes two eligible users')
      assert.equal(await evaluateFollowPairRead(prisma, followNoticeQuery(a, b, since, followNoticeTitles)), false, 'No notice without an existing canonical edge')
      assert.equal((await followUser(actor, b)).status, 200)
      const existing = await prisma.notification.findFirstOrThrow({ where: { actorId: a, recipientId: b, type: 'FOLLOW' }, select: { title: true } })
      assert.equal(existing.title, followNoticeTitles[0])
      assert.equal(await evaluateFollowPairRead(prisma, followNoticeQuery(a, b, since, followNoticeTitles)), false, 'Recent existing notice suppresses a duplicate')
      assert.equal(await evaluateFollowPairRead(prisma, followNoticeQuery(a, b, new Date(Date.now() + 1000), followNoticeTitles)), true, 'Out-of-window notice does not suppress a new one')
      for (const [phase, query] of [
        ['relation_guard', pairEligibilityQuery(a, b)],
        ['notice_guard', followNoticeQuery(a, b, since, followNoticeTitles)],
      ] as const) {
        const operations = indexedOperations(explainFixture(query, qa))
        assert.ok(operations.length > 0, 'Explain contains actual indexed-table access rows')
        for (const operation of operations) {
          assert.ok(operation.key || operation.possibleKeyCount > 0, 'Critical predicate has an indexed access path in isolated MySQL')
          assert.notEqual(operation.access, 'ALL', 'Critical candidate predicate does not full-table scan in this fixture')
        }
        t.diagnostic(JSON.stringify({ label: 'isolated candidate execution plan (table aliases and keys only)', phase, operations }))
      }
      t.diagnostic('Candidate policy tests verified active/profile/soft-deleted, blocks both ways, anti-notice on vanished edge and cooldown boundaries.')
    }

  } finally {
    delete process.env.FOLLOW_COMBINED_PAIR_READS
    try {
      if (createdIds.length) {
        await prisma.notification.deleteMany({ where: { OR: [{ actorId: { in: createdIds } }, { recipientId: { in: createdIds } }] } })
        await prisma.friendFollow.deleteMany({ where: { OR: [{ followerId: { in: createdIds } }, { followedId: { in: createdIds } }] } })
        await prisma.follow.deleteMany({ where: { OR: [{ followerId: { in: createdIds } }, { followingId: { in: createdIds } }] } })
        await prisma.user.deleteMany({ where: { id: { in: createdIds } } })
      }
    } finally {
      console.info = lastInfo
      await prisma.$disconnect()
    }
  }
})
