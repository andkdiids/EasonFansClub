import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import test from 'node:test'
import { assertLoopbackFollowQa } from '../lib/follow-perf-qa'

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
    const levels = large ? [1, 5, 10, 25, 50, 100] : [1, 5, 10]
    for (const wave of levels.flatMap(concurrency => Array.from({ length: large ? 1 : 3 }, (_, trial) => ({ concurrency, trial })))) {
      const { concurrency, trial } = wave
      for (const shape of ((concurrency + trial) % 2 === 1 ? ['hot', 'spread'] : ['spread', 'hot'])) {
        assert.ok(performance.now() < deadline, 'Stopped benchmark before further ramp; time budget exhausted')
        const fixture = prefix + '-' + concurrency + '-' + trial + '-' + shape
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
          label: 'isolated synthetic service call, not HTTP/production', shape, concurrency, trial, pool: 8,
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
  } finally {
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
