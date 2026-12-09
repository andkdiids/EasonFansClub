import assert from 'node:assert/strict'
import { readFileSync, statfsSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { tmpdir, totalmem } from 'node:os'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

const rehearsalFlag = process.env.DIRECT_INDEX_REHEARSAL
const fixtureUrl = 'mysql://root:direct-read-qa-only@127.0.0.1:3306/ecfc_direct_read_qa'
const source = 'prisma/migrations/20261209090000_add_direct_conversation_read_sequence/migration.sql'
const exactStatements = [
  "ALTER TABLE `Conversation` ADD COLUMN `lastMessageSequence` BIGINT NOT NULL DEFAULT 0",
  "ALTER TABLE `ConversationParticipant` ADD COLUMN `lastReadSequence` BIGINT NOT NULL DEFAULT 0, ADD COLUMN `clearedSequence` BIGINT NOT NULL DEFAULT 0",
  "ALTER TABLE `DirectMessage` ADD COLUMN `sequence` BIGINT NULL, ADD UNIQUE INDEX `DirectMessage_conversationId_sequence_key`(`conversationId`, `sequence`)"
]
const targetIndex = 'DirectMessage_conversationId_sequence_key'
const sequenceColumns = ['lastMessageSequence', 'lastReadSequence', 'clearedSequence', 'sequence']
const GIB = 1024 ** 3

function approvedUrl(value: unknown) {
  if (value !== fixtureUrl) throw new Error('Rehearsal requires the exact loopback CI fixture URL; DATABASE_URL is never used')
  return new URL(fixtureUrl)
}

function parseStatements(value: string) {
  const prepared = value.replace(/^\s*--.*$/gm, '').split(';').map(sql => sql.trim()).filter(Boolean)
  assert.deepEqual(prepared.map(sql => sql.replace(/\s+/g, ' ')), exactStatements,
    'revalidate this rehearsal before running a different DDL migration')
  return prepared
}

const round = (n: number) => Number(n.toFixed(2))
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
type Sample = { kind: 'page-read' | 'legacy-write'; started: number; ended: number; code: string | null }
const errorCode = (error: unknown) => {
  const row = error && typeof error === 'object' ? error as { code?: string; meta?: { code?: string | number } } : {}
  return String(row.meta?.code ?? row.code ?? 'unknown')
}

function statistics(samples: Sample[]) {
  const ok = samples.filter(row => !row.code).map(row => row.ended - row.started).sort((a, b) => a - b)
  const percentile = (p: number) => ok.length ? round(ok[Math.max(0, Math.ceil(ok.length * p) - 1)]) : null
  return {
    attempts: samples.length, ok: ok.length, lockWaitTimeouts: samples.filter(row => row.code === '1205').length,
    otherErrors: samples.flatMap(row => row.code && row.code !== '1205' ? [row.code] : []),
    p50Ms: percentile(.50), p95Ms: percentile(.95), p99Ms: percentile(.99), maxMs: percentile(1),
  }
}

test('index rehearsal fixture guard accepts only its synthetic service and pins exact checked-in additive DDL', () => {
  assert.equal(approvedUrl(fixtureUrl).hostname, '127.0.0.1')
  for (const value of [
    null, 'mysql://root:direct-read-qa-only@localhost:3306/ecfc_direct_read_qa',
    'mysql://root:direct-read-qa-only@127.0.0.1:3306/production',
    'mysql://root:other@127.0.0.1:3306/ecfc_direct_read_qa',
    'mysql://root:direct-read-qa-only@public.invalid:3306/ecfc_direct_read_qa',
    fixtureUrl + '?socket=/unsafe',
  ]) assert.throws(() => approvedUrl(value), /exact loopback CI fixture URL/)
  assert.equal(parseStatements(readFileSync(source, 'utf8')).length, 3)
  assert.throws(() => parseStatements('ALTER TABLE test ADD COLUMN other INT;'))
})

test('optional synthetic MySQL migration scale and metadata-lock rehearsal (never production)', {
  skip: rehearsalFlag !== 'synthetic-only', timeout: 380_000,
}, async () => {
  const url = approvedUrl(process.env.DIRECT_INDEX_REHEARSAL_DATABASE_URL)
  // Local runs must also pin the ephemeral container ID obtained before connecting.
  const expectedContainer = process.env.DIRECT_INDEX_REHEARSAL_LOCAL_CONTAINER
  const ghService = process.env.GITHUB_ACTIONS === 'true' && process.env.CI === 'true'
  assert.ok(ghService || (expectedContainer && /^[0-9a-f]{12}$/.test(expectedContainer)),
    'requires the disposable GitHub service or an explicitly pinned local Docker container')
  const rowTarget = process.env.DIRECT_INDEX_REHEARSAL_ROWS ?? '100000'
  assert.ok(rowTarget === '100000' || rowTarget === '1000000', 'allowed scale rungs: 100000, 1000000')
  const requested = Number(rowTarget)
  if (requested === 1_000_000) {
    assert.equal(process.env.DIRECT_INDEX_REHEARSAL_LARGE, 'approved-synthetic', '1m rung must be explicitly enabled')
    const disk = statfsSync(tmpdir(), { bigint: true })
    assert.ok(totalmem() >= 5 * GIB && disk.bavail * disk.bsize >= BigInt(6 * GIB),
      '1m rung needs at least 5 GiB host RAM and 6 GiB free scratch on the disposable runner')
  }

  const { Prisma, PrismaClient } = await import('@prisma/client')
  url.searchParams.set('connection_limit', '1')
  const client = () => new PrismaClient({ datasourceUrl: url.href, log: [] })
  const ddl = client(), blocker = client(), reader = client(), writer = client()
  const threads = requested === 100_000 ? 4_000 : 20_000
  const width = 18
  const people = 512
  const prefix = (tag: string, value: number) => tag + String(value).padStart(width, '0')
  const userId = (i: number) => prefix('qa-u-', i)
  const conversationId = prefix('qa-c-', 0)
  const digits = Prisma.sql`digit(n) AS (
    SELECT 0 UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
    UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9
  ), numbers(n) AS (
    SELECT a.n + 10*b.n + 100*c.n + 1000*d.n
    FROM digit a CROSS JOIN digit b CROSS JOIN digit c CROSS JOIN digit d
  )`
  const begin = performance.now()
  const ddlTimes: Array<{ statement: number; elapsedMs: number; start: number; end: number }> = []
  const baseline: Sample[] = []
  const during: Sample[] = []
  let writeId = 0
  let running = false
  let releaseHolder: () => void = () => undefined
  let enteredHolder: () => void = () => undefined
  const release = new Promise<void>(resolve => { releaseHolder = resolve })
  const entered = new Promise<void>(resolve => { enteredHolder = resolve })
  let held: Promise<void> | undefined
  let concurrent: Promise<unknown> | undefined

  const runProbe = async (kind: Sample['kind'], into: Sample[]) => {
    const started = performance.now()
    let code: string | null = null
    try {
      if (kind === 'page-read') {
        await reader.$queryRaw`SELECT id FROM DirectMessage WHERE conversationId = ${conversationId}
          ORDER BY createdAt DESC, id DESC LIMIT 20`
      } else {
        await writer.$executeRaw`INSERT INTO DirectMessage (id, conversationId, senderId, type, content)
          VALUES (${prefix('qa-w-', ++writeId)}, ${conversationId}, ${userId(0)}, 'TEXT', 'concurrent synthetic legacy write')`
      }
    } catch (error) { code = errorCode(error) }
    into.push({ kind, started, ended: performance.now(), code })
  }

  try {
    // Confirm engine and completely empty legacy tables before the first mutation.
    const [identity] = await ddl.$queryRaw<Array<{ databaseName: string; serverHost: string; serverVersion: string }>>`
      SELECT DATABASE() AS databaseName, @@hostname AS serverHost, VERSION() AS serverVersion`
    assert.equal(identity.databaseName, 'ecfc_direct_read_qa')
    assert.match(identity.serverVersion, /^8\.0\./)
    assert.match(identity.serverHost, /^[0-9a-f]{12}$/)
    if (expectedContainer) assert.equal(identity.serverHost, expectedContainer)
    const [empty] = await ddl.$queryRaw<Array<{ users: bigint; conversations: bigint; participants: bigint; messages: bigint }>>`
      SELECT (SELECT COUNT(*) FROM User) AS users, (SELECT COUNT(*) FROM Conversation) AS conversations,
        (SELECT COUNT(*) FROM ConversationParticipant) AS participants, (SELECT COUNT(*) FROM DirectMessage) AS messages
    `
    assert.deepEqual([empty.users, empty.conversations, empty.participants, empty.messages].map(Number), [0, 0, 0, 0],
      'refusing to seed a previously used fixture; create a fresh disposable service (the test never resets one)')
    const migrated = await ddl.$queryRaw<Array<{ columnName: string }>>`
      SELECT COLUMN_NAME AS columnName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
        AND TABLE_NAME IN ('Conversation','ConversationParticipant','DirectMessage') AND COLUMN_NAME IN (${Prisma.join(sequenceColumns)})
    `
    assert.deepEqual(migrated, [], 'run the checked-in legacy schema setup first, not migration deploy')
    const sql = parseStatements(readFileSync(source, 'utf8'))

    const seededPeople = await ddl.user.createMany({ data: Array.from({ length: people }, (_, n) => ({
      id: userId(n), username: userId(n), usernameNormalized: userId(n), nickname: userId(n),
      passwordHash: 'synthetic-rehearsal-not-a-user-password',
    })) })
    assert.equal(seededPeople.count, people)
    for (let base = 0; base < threads; base += 4_000) {
      const count = Math.min(4_000, threads - base)
      const conversationRows = await ddl.$executeRaw(Prisma.sql`
        INSERT INTO Conversation (id, createdAt, updatedAt, lastMessageAt)
        WITH ${digits}, block(i) AS (SELECT ${base}+n FROM numbers WHERE n < ${count})
        SELECT CONCAT('qa-c-', LPAD(CAST(i AS UNSIGNED), ${width}, '0')), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), UTC_TIMESTAMP(3)
        FROM block
      `)
      assert.equal(conversationRows, count)
      const participantRows = await ddl.$executeRaw(Prisma.sql`
        INSERT INTO ConversationParticipant (id, conversationId, userId, lastReadAt, clearedAt)
        WITH ${digits}, block(i) AS (SELECT ${base}+n FROM numbers WHERE n < ${count})
        SELECT CONCAT('qa-p-', LPAD(CAST(i*2 + peer.n AS UNSIGNED), ${width}, '0')),
          seed_conversation.id, seed_user.id,
          IF(MOD(i+peer.n,9)=0,NULL,TIMESTAMPADD(DAY,-MOD(i+peer.n,370),UTC_TIMESTAMP(3))),
          IF(MOD(i+peer.n,41)=0,TIMESTAMPADD(DAY,-17,UTC_TIMESTAMP(3)),NULL)
        FROM block CROSS JOIN (SELECT 0 AS n UNION ALL SELECT 1) peer
        INNER JOIN Conversation seed_conversation
          ON seed_conversation.id = CONCAT('qa-c-', LPAD(CAST(i AS UNSIGNED), ${width}, '0'))
        INNER JOIN User seed_user
          ON seed_user.id = CONCAT('qa-u-', LPAD(CAST(MOD(i*13 + peer.n*17, ${people}) AS UNSIGNED), ${width}, '0'))
      `)
      assert.equal(participantRows, count * 2, 'each synthetic conversation has two persisted participants')
    }
    for (let base = 0; base < requested; base += 5_000) {
      const count = Math.min(5_000, requested - base)
      const messageRows = await ddl.$executeRaw(Prisma.sql`
        INSERT INTO DirectMessage (id, conversationId, senderId, type, content, createdAt)
        WITH ${digits}, block(i) AS (SELECT ${base}+n FROM numbers WHERE n < ${count}),
        weighted AS (
          SELECT i, CASE WHEN MOD(i,100)<55 THEN MOD(i*31 + FLOOR(i/100), ${threads})
            WHEN MOD(i,100)<88 THEN MOD(i*7 + FLOOR(i/100), ${Math.floor(threads / 8)})
            ELSE MOD(i*3 + FLOOR(i/100), ${Math.floor(threads / 80)}) END AS conv
          FROM block
        )
        SELECT CONCAT('qa-dm-', LPAD(CAST(w.i AS UNSIGNED), ${width}, '0')),
          seed_conversation.id, seed_user.id,
          IF(MOD(w.i,211)=0,'SYSTEM','TEXT'),
          CASE WHEN MOD(w.i,40)=0 THEN REPEAT('长',180)
            WHEN MOD(w.i,8)=0 THEN REPEAT('中等内容',32)
            ELSE CONCAT('synthetic ordinary chat ', REPEAT('x', 15 + MOD(w.i,100))) END,
          TIMESTAMPADD(SECOND, w.i - 3*${requested}, UTC_TIMESTAMP(3))
        FROM weighted w
        INNER JOIN Conversation seed_conversation
          ON seed_conversation.id = CONCAT('qa-c-', LPAD(CAST(w.conv AS UNSIGNED), ${width}, '0'))
        INNER JOIN ConversationParticipant seed_participant ON seed_participant.conversationId = seed_conversation.id
          AND seed_participant.id = CONCAT('qa-p-', LPAD(CAST(w.conv*2 + MOD(w.i,2) AS UNSIGNED), ${width}, '0'))
        INNER JOIN User seed_user ON seed_user.id = seed_participant.userId
      `)
      assert.equal(messageRows, count, 'every weighted synthetic row must resolve its actual sender and thread')
    }
    const [seeded] = await ddl.$queryRaw<Array<{ total: bigint; threads: bigint }>>`
      SELECT COUNT(*) AS total, COUNT(DISTINCT conversationId) AS threads FROM DirectMessage`
    assert.equal(Number(seeded.total), requested)
    assert.ok(Number(seeded.threads) > threads / 2)
    const [shape] = await ddl.$queryRaw<Array<{ minimum: bigint; maximum: bigint }>>`
      SELECT MIN(messageCount) AS minimum, MAX(messageCount) AS maximum FROM (
        SELECT COUNT(*) AS messageCount FROM DirectMessage GROUP BY conversationId
      ) AS histogram`
    assert.ok(Number(shape.maximum) > Number(shape.minimum) * 20, 'seed should include both sparse and hot conversations')
    await ddl.$executeRaw`SET SESSION information_schema_stats_expiry = 0`
    const tableSizes = await ddl.$queryRaw<Array<{ tableName: string; bytes: bigint }>>`
      SELECT TABLE_NAME AS tableName, DATA_LENGTH+INDEX_LENGTH AS bytes
      FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()
        AND TABLE_NAME IN ('Conversation','ConversationParticipant','DirectMessage') ORDER BY TABLE_NAME`
    const prepMs = round(performance.now() - begin)

    for (const connection of [ddl, reader, writer]) await connection.$executeRaw`SET SESSION lock_wait_timeout = 2`
    for (let i = 0; i < 12; i++) await Promise.all([runProbe('page-read', baseline), runProbe('legacy-write', baseline)])
    assert.ok(baseline.every(row => !row.code), 'quiet baseline must permit both reads and compatible writes')

    // One deliberately blocked index attempt is measured separately from apply.
    // An actual transaction holds a metadata lock on the same DirectMessage table.
    held = blocker.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM DirectMessage WHERE id = ${prefix('qa-dm-', 0)}`
      enteredHolder()
      await release
    }, { timeout: 6_000, maxWait: 2_000 })
    await Promise.race([entered, held.then(() => { throw new Error('metadata holder ended before acquisition') })])
    await ddl.$executeRaw`SET SESSION lock_wait_timeout = 1`
    const contendedAt = performance.now()
    let contentionCode = ''
    try { await ddl.$executeRawUnsafe(sql[2]) }
    catch (error) { contentionCode = errorCode(error) }
    finally { releaseHolder() }
    const contendedMs = round(performance.now() - contendedAt)
    await held
    assert.equal(contentionCode, '1205', 'held transaction must trigger the bounded metadata lock timeout')
    assert.ok(contendedMs >= 700 && contendedMs <= 4_000, 'intentional lock must be bounded')
    await ddl.$executeRaw`SET SESSION lock_wait_timeout = 4`

    running = true
    const loop = async (kind: Sample['kind']) => {
      for (let i = 0; running && i < 3_000; i++) {
        await runProbe(kind, during)
        if (running) await sleep(15)
      }
    }
    concurrent = Promise.all([loop('page-read'), loop('legacy-write')])
    try {
      for (const [index, statement] of sql.entries()) {
        const start = performance.now()
        await ddl.$executeRawUnsafe(statement) // exact read-only-checked, hardcoded migration; no user interpolation
        const end = performance.now()
        ddlTimes.push({ statement: index + 1, elapsedMs: round(end - start), start, end })
      }
    } finally { running = false; await concurrent }
    assert.equal(ddlTimes.length, 3)
    const relevant = during.filter(sample => ddlTimes.some(statement => sample.started < statement.end && sample.ended > statement.start))
    assert.ok(relevant.some(row => row.kind === 'page-read') && relevant.some(row => row.kind === 'legacy-write'),
      'must observe both request classes overlapping DDL client time')
    assert.deepEqual(statistics(during).otherErrors, [])
    const [after] = await ddl.$queryRaw<Array<{ legacyRows: bigint; sequenceAssigned: bigint }>>`
      SELECT COUNT(*) AS legacyRows, COUNT(sequence) AS sequenceAssigned FROM DirectMessage WHERE id LIKE 'qa-dm-%'`
    assert.equal(Number(after.legacyRows), requested)
    assert.equal(Number(after.sequenceAssigned), 0, 'existing synthetic messages remain NULL; no backfill')
    const [unexpectedMarker] = await ddl.$queryRaw<Array<{ conversations: bigint; participants: bigint }>>`
      SELECT (SELECT COUNT(*) FROM Conversation WHERE lastMessageSequence <> 0) AS conversations,
        (SELECT COUNT(*) FROM ConversationParticipant WHERE lastReadSequence <> 0 OR clearedSequence <> 0) AS participants
    `
    assert.deepEqual([unexpectedMarker.conversations, unexpectedMarker.participants].map(Number), [0, 0])
    const afterBytes = await ddl.$queryRaw<Array<{ dataBytes: bigint; indexBytes: bigint }>>`
      SELECT DATA_LENGTH AS dataBytes, INDEX_LENGTH AS indexBytes
      FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='DirectMessage'
    `
    const index = await ddl.$queryRaw<Array<{ keyColumn: string; nonUnique: bigint | number }>>`
      SELECT COLUMN_NAME AS keyColumn, NON_UNIQUE AS nonUnique FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='DirectMessage' AND INDEX_NAME=${targetIndex} ORDER BY SEQ_IN_INDEX`
    assert.deepEqual(index.map(row => [row.keyColumn, Number(row.nonUnique)]), [['conversationId', 0], ['sequence', 0]])

    console.log(JSON.stringify({
      kind: 'synthetic-direct-index-rehearsal', engine: identity.serverVersion,
      legacyRows: requested, syntheticConversationCount: threads, populatedThreads: Number(seeded.threads),
      sparseMin: Number(shape.minimum), hotMax: Number(shape.maximum), preparationMs: prepMs,
      estimatedBytesBefore: Object.fromEntries(tableSizes.map(row => [row.tableName, Number(row.bytes)])),
      estimatedMessageBytesAfter: { data: Number(afterBytes[0].dataBytes), indexes: Number(afterBytes[0].indexBytes) },
      metadataLockProbe: { code: contentionCode, elapsedMs: contendedMs, released: true },
      actualAlter: ddlTimes.map(({ statement, elapsedMs }) => ({ statement, elapsedMs })),
      quiet: { read: statistics(baseline.filter(row => row.kind === 'page-read')), write: statistics(baseline.filter(row => row.kind === 'legacy-write')) },
      whileApplying: { read: statistics(relevant.filter(row => row.kind === 'page-read')), write: statistics(relevant.filter(row => row.kind === 'legacy-write')) },
      productionEquivalent: false,
    }))
  } finally {
    running = false
    releaseHolder()
    await Promise.allSettled([held, concurrent])
    await Promise.allSettled([ddl, blocker, reader, writer].map((connection: PrismaClient) => connection.$disconnect()))
  }
})
