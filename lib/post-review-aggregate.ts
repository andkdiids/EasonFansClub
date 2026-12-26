import { createHash, randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isDeploymentDbMaintenanceHeld } from '@/lib/deployment-db-maintenance-hold'

export const POST_REVIEW_AGGREGATE_KEY = 'post-review-aggregate:v2'
export const POST_REVIEW_CONTROL_KEY = 'post-review-aggregate-control:v2'
const BATCH_SIZE = 32
const MAX_REVIEWERS = 256
const MAX_BOOTSTRAP_POSTS = 2000
const MAX_VISIBLE_ENTRIES = 4096
const ARCHIVE_BATCH_SIZE = 100
const wakeKey = Symbol.for('ecfc.post-review-aggregate-wake-v2')
const activationKey = Symbol.for('ecfc.post-review-activation-v2')
type ActivationCache = { active: boolean; retryAt: number; inFlight?: Promise<boolean> }
const processState = globalThis as typeof globalThis & { [wakeKey]?: () => void; [activationKey]?: ActivationCache }
const activationCache = () => processState[activationKey] ??= { active: false, retryAt: 0 }
export function registerPostReviewAggregateWake(wake: () => void) {
  processState[wakeKey] = wake
  return () => { if (processState[wakeKey] === wake) delete processState[wakeKey] }
}
export function requestPostReviewAggregateWake() {
  if (wantsPostReviewAggregate()) processState[wakeKey]?.()
}

export function recordsPostReviewEvents() {
  return process.env.POST_REVIEW_AGGREGATE_RECORD_EVENTS === 'true'
}
export function wantsPostReviewAggregate() {
  return recordsPostReviewEvents() && process.env.POST_REVIEW_AGGREGATE_ENABLED === 'true'
}

export const pendingPostReviewWhere: Prisma.PostWhereInput = {
  moderationStatus: 'PENDING', isDeleted: false,
  NOT: { WebVideoSubmission: { is: { state: { in: ['PROCESSING', 'FAILED'] } } } },
}
export const postReviewerWhere: Prisma.UserWhereInput = {
  status: 'ACTIVE', isDeleted: false,
  OR: [
    { role: 'SUPER_ADMIN' },
    { role: 'ADMIN', AdminPermission: { some: { permissionKey: 'post_manage', enabled: true } } },
  ],
}

export const legacyPostReviewWhere: Prisma.NotificationWhereInput = {
  type: { in: ['ADMIN', 'REVIEW'] },
  key: { startsWith: 'post-review:' },
  OR: [
    { link: '/admin/posts/review' },
    { link: { startsWith: '/admin/posts/review?' } },
    { link: '/admin/review?type=post' },
    { link: { startsWith: '/admin/review?type=post&' } },
    { link: '/admin/review?type=posts' },
    { link: { startsWith: '/admin/review?type=posts&' } },
  ],
}

export const legacyPostReviewSql = Prisma.raw("(n.type IN ('ADMIN', 'REVIEW') AND COALESCE(n.`key`, '') LIKE 'post-review:%' AND (COALESCE(n.link, '') IN ('/admin/posts/review','/admin/review?type=post','/admin/review?type=posts') OR COALESCE(n.link, '') LIKE '/admin/posts/review?%' OR COALESCE(n.link, '') LIKE '/admin/review?type=post&%' OR COALESCE(n.link, '') LIKE '/admin/review?type=posts&%'))")

type Database = Prisma.TransactionClient
type ProjectionScope = { active: boolean; canPostReview: boolean; pendingPostCount?: number; postReviewUpdatedAt?: Date }
function stringArray(value: unknown, maximum: number): string[] {
  if (!Array.isArray(value)) return []
  if (value.length > maximum || value.some(item => typeof item !== 'string')) throw Error('REVIEW_AGGREGATE_INVALID_CONTROL')
  return value as string[]
}
function controlState(value: unknown) {
  const state = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const queueCount = typeof state.queueCount === 'number' && Number.isSafeInteger(state.queueCount) && state.queueCount >= 0 ? state.queueCount : undefined
  const queueUpdatedAt = typeof state.queueUpdatedAt === 'string' && Number.isFinite(Date.parse(state.queueUpdatedAt)) ? state.queueUpdatedAt : undefined
  return { reviewers: stringArray(state.reviewers, MAX_REVIEWERS), visibleEntries: stringArray(state.visibleEntries, MAX_VISIBLE_ENTRIES), queueCount, queueUpdatedAt }
}
function acknowledgementKey(recipientId: string) {
  return 'ack:' + createHash('sha256').update(recipientId).digest('hex').slice(0, 60)
}
export function postReviewControlRecipients(value: unknown) { return controlState(value).reviewers }

export async function isPostReviewAggregationActive(db: Pick<Database, 'postReviewQueueEvent'> = prisma) {
  if (!wantsPostReviewAggregate()) { delete processState[activationKey]; return false }
  const lookup = async () => Boolean((await db.postReviewQueueEvent.findUnique({ where: { eventKey: POST_REVIEW_CONTROL_KEY }, select: { processedAt: true } }))?.processedAt)
  // A transaction must observe its own consistent DB snapshot. Only shared
  // client reads memoize the monotonic marker; rollback requires disabling
  // the flags on every process before any control-row reset.
  if (db !== prisma) return lookup()
  const cached = activationCache()
  if (cached.active) return true
  if (Date.now() < cached.retryAt) return false
  if (cached.inFlight) return cached.inFlight
  const request = lookup().then(active => {
    if (!wantsPostReviewAggregate() || processState[activationKey] !== cached) return false
    if (active) cached.active = true
    else cached.retryAt = Date.now() + 1000
    return cached.active
  }).finally(() => { if (cached.inFlight === request) cached.inFlight = undefined })
  cached.inFlight = request
  return request
}

export async function getPostReviewProjectionScope(userId: string, canReview: boolean, includeBusinessTime = false): Promise<ProjectionScope> {
  const active = await isPostReviewAggregationActive()
  const canPostReview = active && canReview && Boolean(await prisma.user.findFirst({
    where: { id: userId, ...postReviewerWhere }, select: { id: true },
  }))
  if (!canPostReview) return { active, canPostReview }
  const [pendingPostCount, control] = await Promise.all([
    prisma.post.count({ where: pendingPostReviewWhere }),
    includeBusinessTime ? prisma.postReviewQueueEvent.findUnique({ where: { eventKey: POST_REVIEW_CONTROL_KEY }, select: { state: true } }) : null,
  ])
  const queueUpdatedAt = control ? controlState(control.state).queueUpdatedAt : undefined
  return { active, canPostReview, pendingPostCount, ...(queueUpdatedAt ? { postReviewUpdatedAt: new Date(queueUpdatedAt) } : {}) }
}

// The stable row is never exposed in legacy mode, and historical rows never
// become duplicates in aggregate mode. Use exactly the same scope in SQL and Prisma.
export function postReviewVisibilityWhere(scope: ProjectionScope): Prisma.NotificationWhereInput {
  const aggregate: Prisma.NotificationWhereInput = { key: POST_REVIEW_AGGREGATE_KEY }
  const nonAggregate: Prisma.NotificationWhereInput = { OR: [{ key: null }, { key: { not: POST_REVIEW_AGGREGATE_KEY } }] }
  if (!scope.active) return nonAggregate
  return {
    AND: [
      { OR: [{ key: null }, { link: null }, { NOT: legacyPostReviewWhere }] },
      scope.canPostReview && scope.pendingPostCount !== 0
        ? { OR: [nonAggregate, { ...aggregate, completedAt: null, aggregateCount: { gt: 0 } }] }
        : nonAggregate,
    ],
  }
}
export function postReviewVisibilitySql(scope: ProjectionScope) {
  const nonAggregate = Prisma.sql`COALESCE(n.\`key\`, '') <> ${POST_REVIEW_AGGREGATE_KEY}`
  if (!scope.active) return Prisma.sql`AND (${nonAggregate})`
  return Prisma.sql`AND NOT ${legacyPostReviewSql} AND (${nonAggregate} ${scope.canPostReview && scope.pendingPostCount !== 0 ? Prisma.sql`OR (n.\`key\` = ${POST_REVIEW_AGGREGATE_KEY} AND n.completedAt IS NULL AND n.aggregateCount > 0)` : Prisma.empty})`
}

// A caller must hold the Post row lock before reading its prior membership.
// Creation already holds an exclusive lock. Disabled rollout never queries the
// new table or adds reads to the existing business transaction.
export async function readPostReviewMembership(tx: Database, postId: string) {
  if (!recordsPostReviewEvents()) return false
  return Boolean(await tx.post.findFirst({ where: { id: postId, ...pendingPostReviewWhere }, select: { id: true } }))
}
export async function lockPostReviewMembership(tx: Database, postId: string) {
  if (!recordsPostReviewEvents()) return false
  await tx.$queryRaw`SELECT id FROM Post WHERE id = ${postId} FOR UPDATE`
  return readPostReviewMembership(tx, postId)
}
export async function recordPostReviewTransition(tx: Database, postId: string, before: boolean) {
  if (!recordsPostReviewEvents()) return
  const after = await readPostReviewMembership(tx, postId)
  if (before === after) return
  // Post lock serializes real state changes; retry of the same state is a no-op.
  // Auto-increment ID is ordered per Post, not by millisecond timestamps.
  await tx.postReviewQueueEvent.create({ data: { postId, eventKey: randomUUID(), kind: after ? 'ENTRY' : 'EXIT' } })
}

// Never reset a user's read state solely because the queue count changes.
async function initialReadAt(tx: Database, recipientId: string, postIds: string[], now: Date) {
  if (!postIds.length) return now
  const covered = new Set<string>()
  for (let i = 0; i < postIds.length; i += 32) {
    const ids = postIds.slice(i, i + 32)
    const rows = await tx.notification.findMany({
      where: { recipientId, AND: [legacyPostReviewWhere, { OR: ids.flatMap(id => [
        { key: 'post-review:' + id }, { key: { startsWith: 'post-review:' + id + ':' } },
      ]) }] },
      select: { key: true, readAt: true }, take: 5000,
    })
    // Missing or ambiguous data is never an acknowledgement.
    if (rows.length === 5000 || rows.some(row => row.readAt === null)) return null
    for (const row of rows) {
      const id = row.key?.slice('post-review:'.length).split(':', 1)[0]
      if (id) covered.add(id)
    }
  }
  return postIds.every(id => covered.has(id)) ? now : null
}

export async function reconcilePostReviewAggregate(db: PrismaClient = prisma) {
  if (!wantsPostReviewAggregate() || isDeploymentDbMaintenanceHeld()) return { changedRecipients: [] as string[], processed: 0 }
  await db.postReviewQueueEvent.upsert({
    where: { eventKey: POST_REVIEW_CONTROL_KEY }, create: { eventKey: POST_REVIEW_CONTROL_KEY, kind: 'CONTROL' }, update: {},
  })
  const result = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM PostReviewQueueEvent WHERE eventKey = ${POST_REVIEW_CONTROL_KEY} FOR UPDATE`
    const control = await tx.postReviewQueueEvent.findUniqueOrThrow({ where: { eventKey: POST_REVIEW_CONTROL_KEY } })
    const events = await tx.postReviewQueueEvent.findMany({
      where: { processedAt: null, kind: { in: ['ENTRY', 'EXIT'] } }, orderBy: { id: 'asc' }, take: BATCH_SIZE,
    })
    const postCount = await tx.post.count({ where: pendingPostReviewWhere })
    const reviewers = await tx.user.findMany({ where: postReviewerWhere, select: { id: true }, take: MAX_REVIEWERS + 1 })
    if (reviewers.length > MAX_REVIEWERS) throw new Error('REVIEW_AGGREGATE_REVIEWER_LIMIT')
    const initial = !control.processedAt
    // Bootstrap retains the legacy interface while draining older recorded
    // entries in short batches. A lower auto-increment ID can commit late on
    // a different Post; never treat a global numeric watermark as an ack.
    if (initial && events.length === BATCH_SIZE) {
      await tx.postReviewQueueEvent.updateMany({ where: { id: { in: events.map(event => event.id) }, processedAt: null }, data: { processedAt: new Date() } })
      return { changedRecipients: [] as string[], processed: events.length, activated: false }
    }
    const bootstrapPosts = initial && postCount ? await tx.post.findMany({
      where: pendingPostReviewWhere, select: { id: true }, orderBy: { id: 'asc' }, take: MAX_BOOTSTRAP_POSTS + 1,
    }) : []
    if (initial && bootstrapPosts.length !== postCount) throw new Error('REVIEW_AGGREGATE_BOOTSTRAP_LIMIT')
    // A delayed ENTRY is effective only if it is still the latest generation
    // for that Post and the actual Post currently belongs to the queue.
    const effectiveEntries: string[] = []
    let latestEffectiveEntryAt = 0
    for (const event of initial ? [] : events) {
      if (event.kind !== 'ENTRY' || !event.postId) continue
      const latest = await tx.postReviewQueueEvent.findFirst({ where: { postId: event.postId }, orderBy: { id: 'desc' }, select: { id: true } })
      if (latest?.id === event.id && await tx.post.findFirst({ where: { id: event.postId, ...pendingPostReviewWhere }, select: { id: true } })) {
        effectiveEntries.push(event.id.toString())
        latestEffectiveEntryAt = Math.max(latestEffectiveEntryAt, event.createdAt.getTime())
      }
    }
    // This is the exact set of queued ENTRY generations already visible in
    // this projection's Post count snapshot. An explicit read can acknowledge
    // those generations, not later events that happen to arrive before the
    // worker processes another batch. It avoids repeated unread resets for
    // a single previously displayed backlog.
    const visibleEntries = initial ? [] : (await tx.postReviewQueueEvent.findMany({
      where: { processedAt: null, kind: 'ENTRY' }, select: { id: true }, orderBy: { id: 'asc' }, take: MAX_VISIBLE_ENTRIES,
    })).map(row => row.id.toString())
    const now = new Date()
    const changedRecipients = new Set<string>()
    const reviewerIds = reviewers.map(row => row.id)
    // The dedicated unique recipient/key rows are bounded by the reviewer cap.
    // A role change cannot leave a prior active aggregate readable.
    const previous = controlState(control.state)
    const previousReviewers = previous.reviewers
    const revokedIds = previousReviewers.filter(id => !reviewerIds.includes(id))
    const revokedRows = revokedIds.length ? await tx.notification.findMany({
      where: { key: POST_REVIEW_AGGREGATE_KEY, completedAt: null, recipientId: { in: revokedIds } },
      select: { id: true, recipientId: true }, take: MAX_REVIEWERS,
    }) : []
    if (revokedRows.length) {
      await tx.notification.updateMany({
        where: { id: { in: revokedRows.map(row => row.id) }, key: POST_REVIEW_AGGREGATE_KEY },
        data: { aggregateCount: 0, completedAt: now },
      })
      for (const row of revokedRows) changedRecipients.add(row.recipientId)
    }
    for (const recipientId of reviewerIds) {
      const key = POST_REVIEW_AGGREGATE_KEY
      const where = { recipientId_key: { recipientId, key } }
      const existing = await tx.notification.findUnique({ where, select: { id: true, aggregateCount: true, completedAt: true, readAt: true, createdAt: true } })
      if (!postCount) {
        if (existing && (existing.completedAt === null || existing.aggregateCount !== 0)) {
          await tx.notification.update({ where, data: { aggregateCount: 0, completedAt: now } })
          changedRecipients.add(recipientId)
        }
        continue
      }
      const newCycle = !existing || existing.completedAt !== null
      const acknowledged = existing?.readAt && effectiveEntries.length
        ? new Set(stringArray((await tx.postReviewQueueEvent.findUnique({ where: { eventKey: acknowledgementKey(recipientId) }, select: { state: true } }))?.state, MAX_VISIBLE_ENTRIES))
        : new Set<string>()
      const reset = effectiveEntries.some(id => !acknowledged.has(id)) || newCycle
      const countChanged = existing?.aggregateCount !== postCount
      if (!reset && !countChanged) continue
      const content = '当前有 ' + postCount + ' 条帖子待审核'
      // Monotonic version for expectedCreatedAt fences, even within one ms.
      const createdAt = new Date(Math.max(now.getTime(), (existing?.createdAt.getTime() ?? 0) + 1))
      if (!existing) {
        const readAt = initial ? await initialReadAt(tx, recipientId, bootstrapPosts.map(row => row.id), now) : null
        await tx.notification.create({ data: { recipientId, key, type: 'REVIEW', title: '新帖子待审核', content,
          link: '/admin/review?type=post', aggregateCount: postCount, completedAt: null, createdAt, readAt, isRead: readAt !== null } })
      } else {
        await tx.notification.update({ where, data: { aggregateCount: postCount, content, completedAt: null,
          // A pure exit updates count, never readAt or notification order.
          ...(reset ? { createdAt, readAt: null, isRead: false } : {}) } })
      }
      changedRecipients.add(recipientId)
    }
    if (events.length) await tx.postReviewQueueEvent.updateMany({
      where: { id: { in: events.map(event => event.id) }, processedAt: null }, data: { processedAt: now },
    })
    // Publication and aggregate state commit together; readers see legacy
    // notifications until the entire initial projection is valid.
    // The last queue-business time is independent of Notification.updatedAt.
    // A pure exit updates count and this display timestamp, not readAt or
    // createdAt. A delayed batch already represented by the prior projection
    // cannot artificially advance it to the later worker execution time.
    const previousBusinessTime = previous.queueUpdatedAt ? Date.parse(previous.queueUpdatedAt) : 0
    const countChanged = initial || previous.queueCount !== postCount || !previous.queueUpdatedAt
    const newObservedEntry = effectiveEntries.some(id => !previous.visibleEntries.includes(id))
    const queueUpdatedAt = new Date(Math.max(previousBusinessTime, countChanged || newObservedEntry ? now.getTime() : latestEffectiveEntryAt)).toISOString()
    const businessChanged = queueUpdatedAt !== previous.queueUpdatedAt
    const revisionChanged = initial || businessChanged || changedRecipients.size > 0 || revokedIds.length > 0 || reviewerIds.some(id => !previousReviewers.includes(id))
    const visibleChanged = previous.visibleEntries.length !== visibleEntries.length || previous.visibleEntries.some((id, i) => id !== visibleEntries[i])
    if (revisionChanged || visibleChanged) {
      await tx.postReviewQueueEvent.update({ where: { eventKey: POST_REVIEW_CONTROL_KEY }, data: { ...(initial ? { processedAt: now } : {}), ...(revisionChanged ? { checkpoint: randomUUID() } : {}), state: { reviewers: reviewerIds, visibleEntries, queueCount: postCount, queueUpdatedAt } } })
    }
    return { changedRecipients: [...changedRecipients], processed: events.length, activated: initial }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000, maxWait: 3_000 })
  if (result.activated && db === prisma && wantsPostReviewAggregate()) activationCache().active = true
  return result
}

// Root-controlled historical cleanup only: one indexed recipient/key batch.
// No automatic global history scan. Each scope has a durable checkpoint;
// rerunning after a crash cannot erase another notice or acknowledgement.
export async function archiveLegacyPostReviewBatch(recipientId: string, db: PrismaClient = prisma) {
  if (process.env.POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED !== 'true' || !wantsPostReviewAggregate() || isDeploymentDbMaintenanceHeld()) {
    throw new Error('REVIEW_ARCHIVE_DISABLED')
  }
  if (!recipientId) throw new Error('REVIEW_ARCHIVE_RECIPIENT_REQUIRED')
  const eventKey = 'archive:' + createHash('sha256').update(recipientId).digest('hex').slice(0, 56)
  await db.postReviewQueueEvent.upsert({ where: { eventKey }, create: { eventKey, kind: 'ARCHIVE' }, update: {} })
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM PostReviewQueueEvent WHERE eventKey = ${eventKey} FOR UPDATE`
    const archive = await tx.postReviewQueueEvent.findUniqueOrThrow({ where: { eventKey } })
    const control = await tx.postReviewQueueEvent.findUniqueOrThrow({ where: { eventKey: POST_REVIEW_CONTROL_KEY } })
    if (!control.processedAt) throw new Error('REVIEW_AGGREGATE_NOT_INITIALIZED')
    const rows = await tx.notification.findMany({
      where: { recipientId, completedAt: null, AND: [legacyPostReviewWhere, ...(archive.checkpoint ? [{ key: { gt: archive.checkpoint } }] : [])] },
      select: { id: true, key: true }, orderBy: { key: 'asc' }, take: ARCHIVE_BATCH_SIZE,
    })
    // Raw scoped UPDATE deliberately changes only completedAt. Prisma's
    // automatic updatedAt would otherwise rewrite original history metadata.
    const updated = rows.length ? await tx.$executeRaw`UPDATE Notification n SET completedAt = ${control.processedAt}
      WHERE n.recipientId = ${recipientId} AND n.id IN (${Prisma.join(rows.map(row => row.id))})
        AND n.completedAt IS NULL AND ${legacyPostReviewSql}` : 0
    // Reset checkpoint at the end so a late legacy write on an earlier key
    // can be picked up by another owner-directed pass without scanning anew.
    await tx.postReviewQueueEvent.update({ where: { eventKey }, data: {
      checkpoint: rows.length ? rows[rows.length - 1].key : null,
      processedAt: rows.length ? null : new Date(),
    } })
    return { archived: updated, scanned: rows.length, complete: rows.length === 0 }
  }, { timeout: 5000, maxWait: 2000 })
}

// Rollback is explicit, bounded and scoped to the exact archive timestamp.
// Do not reset readAt, title, content, or any post/review or reward data.
export async function rollbackLegacyPostReviewArchiveBatch(recipientId: string, db: PrismaClient = prisma) {
  if (wantsPostReviewAggregate() || process.env.POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED === 'true' || isDeploymentDbMaintenanceHeld()) {
    throw new Error('REVIEW_ARCHIVE_ROLLBACK_REQUIRES_DISABLED_FLAGS')
  }
  return db.$transaction(async tx => {
    const control = await tx.postReviewQueueEvent.findUniqueOrThrow({ where: { eventKey: POST_REVIEW_CONTROL_KEY } })
    if (!control.processedAt) throw new Error('REVIEW_AGGREGATE_NOT_INITIALIZED')
    const rows = await tx.notification.findMany({
      where: { recipientId, completedAt: control.processedAt, AND: [legacyPostReviewWhere] },
      select: { id: true }, orderBy: { key: 'asc' }, take: ARCHIVE_BATCH_SIZE,
    })
    const restored = rows.length ? await tx.$executeRaw`UPDATE Notification n SET completedAt = NULL
      WHERE n.recipientId = ${recipientId} AND n.id IN (${Prisma.join(rows.map(row => row.id))})
        AND n.completedAt = ${control.processedAt} AND ${legacyPostReviewSql}` : 0
    return { restored, complete: rows.length === 0 }
  }, { timeout: 5000, maxWait: 2000 })
}

// The existing account deletion transaction already removes all of this
// author's posts. Capture only eligible rows in short ordered chunks before
// deletion commits; a later retained ENTRY cannot revive a missing Post.
export async function recordDeletedAuthorPostReviews(tx: Database, authorId: string) {
  if (!recordsPostReviewEvents()) return
  let cursor: string | undefined
  for (;;) {
    const posts = await tx.post.findMany({ where: { ...pendingPostReviewWhere, authorId, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true }, orderBy: { id: 'asc' }, take: BATCH_SIZE })
    if (!posts.length) return
    const data = []
    for (const post of posts) {
      if (await lockPostReviewMembership(tx, post.id)) data.push({ postId: post.id, eventKey: randomUUID(), kind: 'EXIT' })
    }
    if (data.length) await tx.postReviewQueueEvent.createMany({ data })
    cursor = posts[posts.length - 1].id
  }
}

// Explicit acknowledgements lock the same control row as the worker. Only
// the generations already represented by the committed projection are
// acknowledged; a later real ENTRY will still reopen this recipient's row.
export async function markPostReviewAggregateRead(tx: Database, recipientId: string, input: {
  id?: string; expectedCreatedAt?: Date; cutoff?: Date; now: Date
}): Promise<{ ok: boolean; readAt: Date | null }> {
  if (!wantsPostReviewAggregate()) return { ok: false, readAt: null }
  await tx.$queryRaw`SELECT id FROM PostReviewQueueEvent WHERE eventKey = ${POST_REVIEW_CONTROL_KEY} FOR UPDATE`
  const control = await tx.postReviewQueueEvent.findUnique({ where: { eventKey: POST_REVIEW_CONTROL_KEY }, select: { processedAt: true, state: true } })
  if (!control?.processedAt || !await tx.user.findFirst({ where: { ...postReviewerWhere, id: recipientId }, select: { id: true } })) {
    return { ok: false, readAt: null }
  }
  const where = { recipientId_key: { recipientId, key: POST_REVIEW_AGGREGATE_KEY } }
  const row = await tx.notification.findUnique({ where, select: { id: true, readAt: true, completedAt: true, aggregateCount: true, createdAt: true, updatedAt: true } })
  if (!row || row.completedAt || !row.aggregateCount || (input.id && input.id !== row.id)
      || (input.expectedCreatedAt && row.createdAt.getTime() !== input.expectedCreatedAt.getTime())
      || (input.cutoff && (row.createdAt >= input.cutoff || row.updatedAt >= input.cutoff))
      || !await tx.post.count({ where: pendingPostReviewWhere })) {
    return { ok: false, readAt: null }
  }
  const readAt = row.readAt || input.now
  if (!row.readAt) await tx.notification.update({ where, data: { readAt, isRead: true } })
  const eventKey = acknowledgementKey(recipientId)
  const state = controlState(control.state).visibleEntries
  await tx.postReviewQueueEvent.upsert({
    where: { eventKey }, create: { eventKey, kind: 'ACK', state, processedAt: input.now },
    update: { state, processedAt: input.now },
  })
  return { ok: true, readAt }
}
