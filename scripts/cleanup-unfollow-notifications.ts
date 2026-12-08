import { prisma } from '../lib/prisma'
import { isLegacyUnfollowNotificationKey } from '../lib/legacy-unfollow-notification'

const batchSize = 250
const legacy = {
  type: 'FOLLOW' as const,
  title: '好友关系已解除',
  link: '/friends#relations',
  key: { startsWith: 'friend-removed:' },
}

async function main() {
  const apply = process.argv.includes('--apply')
  let cursor: string | undefined
  let matched = 0
  let removed = 0
  let cancelled = 0
  while (true) {
    const rows = await prisma.notification.findMany({
      where: { ...legacy, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, key: true, recipientId: true },
      orderBy: { id: 'asc' },
      take: batchSize,
    })
    if (!rows.length) break
    cursor = rows[rows.length - 1].id
    const valid = rows.filter(row => isLegacyUnfollowNotificationKey(row.key, row.recipientId))
    matched += valid.length
    if (!apply || !valid.length) continue

    const result = await prisma.$transaction(async tx => {
      const pending = await tx.mobilePushDelivery.updateMany({
        where: { status: 'PENDING', OR: valid.map(row => ({ userId: row.recipientId, dedupeKey: 'notif:' + row.key })) },
        data: { status: 'SKIPPED', lastError: 'LEGACY_UNFOLLOW_NOTIFICATION_REMOVED' },
      })
      const deleted = await tx.notification.deleteMany({
        where: { ...legacy, id: { in: valid.map(row => row.id) } },
      })
      return { removed: deleted.count, cancelled: pending.count }
    })
    removed += result.removed
    cancelled += result.cancelled
  }
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', matched, removed, cancelled }))
}

main().catch(() => {
  console.error('UNFOLLOW_NOTIFICATION_CLEANUP_FAILED')
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
