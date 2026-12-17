import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { getUnreadSystemCategoryCounts } from '@/lib/notifications'
import { effectiveSystemNotificationWhere } from '@/lib/system-notifications'

// Opt-in only; pass a dedicated disposable MySQL fixture, never the app DSN.
const connection = process.env.NOTIFICATION_AGGREGATE_TEST_DATABASE_URL

test('MySQL: one system unread aggregate matches both prior Prisma counts', { skip: !connection }, async () => {
  const url = new URL(connection!)
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.username, 'fixture')
  assert.equal(url.pathname, '/ecfc_notification_aggregate_test')
  assert.ok(url.port && url.port !== '3306', 'Use a disposable container with a mapped loopback port')

  const db = new PrismaClient({ datasources: { db: { url: url.href } }, log: [{ emit: 'event', level: 'query' }] })
  const queries: string[] = []
  db.$on('query', ({ query }) => { queries.push(query) })
  const now = new Date('2026-12-17T00:00:00.000Z')
  const past = new Date('2026-12-16T23:59:00.000Z')
  const future = new Date('2026-12-17T00:01:00.000Z')

  try {
    // Deliberately fail if these tables already exist. The fixture is disposable.
    await db.$executeRaw`
      CREATE TABLE SystemNotification (
        id VARCHAR(191) PRIMARY KEY, link VARCHAR(191), type VARCHAR(32) NOT NULL,
        published BOOLEAN NOT NULL, publishAt DATETIME(3) NOT NULL, expireAt DATETIME(3),
        isPublished BOOLEAN NOT NULL, publishedAt DATETIME(3) NOT NULL,
        INDEX active_broadcasts (published, publishAt)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `
    await db.$executeRaw`
      CREATE TABLE SystemNotificationRead (
        id VARCHAR(191) PRIMARY KEY, notificationId VARCHAR(191) NOT NULL, userId VARCHAR(191) NOT NULL,
        UNIQUE KEY notification_user (notificationId, userId)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `

    async function compare(userId: string, expected: { system: number; feedback: number }) {
      const base = {
        ...effectiveSystemNotificationWhere(now),
        type: { not: 'UPDATE' as const },
        SystemNotificationRead: { none: { userId } },
      }
      queries.length = 0
      const [system, feedback] = await Promise.all([
        db.systemNotification.count({
          where: { ...base, AND: [{ OR: [{ link: null }, { link: { not: { startsWith: '/feedback/' } } }] }] },
        }),
        db.systemNotification.count({ where: { ...base, link: { startsWith: '/feedback/' } } }),
      ])
      assert.equal(queries.filter((query) => query.includes('SystemNotification')).length, 2)
      assert.deepEqual({ system, feedback }, expected)

      queries.length = 0
      const actual = await getUnreadSystemCategoryCounts(userId, now, db)
      assert.deepEqual(actual, { system, feedback })
      assert.equal(queries.filter((query) => query.includes('SystemNotification')).length, 1)
    }

    await compare('mine', { system: 0, feedback: 0 })

    const rows: Array<[string, string | null, string, boolean, Date, Date | null, boolean, Date]> = [
      ['null', null, 'SYSTEM', true, now, null, false, future],
      ['normal', '/events/a', 'SYSTEM', true, past, future, true, past],
      ['feedback', '/feedback/a', 'SYSTEM', true, past, null, true, past],
      ['case', '/FEEDBACK/b', 'SYSTEM', true, past, null, true, past],
      ['not-prefix', '/feedback', 'SYSTEM', true, past, null, true, past],
      ['expired', '/feedback/expired', 'SYSTEM', true, past, past, true, past],
      ['expires-now', null, 'SYSTEM', true, past, now, true, past],
      ['scheduled', null, 'SYSTEM', true, future, null, true, past],
      ['unpublished', '/feedback/hidden', 'SYSTEM', false, past, null, true, past],
      ['update', '/feedback/update', 'UPDATE', true, past, null, true, past],
    ]
    for (const row of rows) {
      const [id, link, type, published, publishAt, expireAt, isPublished, publishedAt] = row
      await db.$executeRaw`INSERT INTO SystemNotification (id, link, type, published, publishAt, expireAt, isPublished, publishedAt)
        VALUES (${id}, ${link}, ${type}, ${published}, ${publishAt}, ${expireAt}, ${isPublished}, ${publishedAt})`
    }
    await db.$executeRaw`INSERT INTO SystemNotificationRead (id, notificationId, userId)
      VALUES ('mine-read', 'feedback', 'mine'), ('someone-read', 'normal', 'someone')`
    await compare('mine', { system: 3, feedback: 1 })
    await compare('someone', { system: 2, feedback: 2 })
    await compare('new-user', { system: 3, feedback: 2 })
  } finally {
    await db.$disconnect()
  }
})
