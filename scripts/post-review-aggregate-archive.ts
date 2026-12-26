import { archiveLegacyPostReviewBatch, rollbackLegacyPostReviewArchiveBatch } from '../lib/post-review-aggregate'
import { prisma } from '../lib/prisma'

async function main() {
  const mode = process.argv[2]
  const recipientId = process.env.POST_REVIEW_ARCHIVE_RECIPIENT_ID?.trim()
  const batches = Number(process.env.POST_REVIEW_ARCHIVE_BATCHES || '1')
  if ((mode !== 'archive' && mode !== 'rollback') || !recipientId || !Number.isSafeInteger(batches) || batches < 1 || batches > 10) {
    throw new Error('REVIEW_ARCHIVE_INVALID_SCOPE_OR_BATCH_LIMIT')
  }
  let changed = 0
  let scanned = 0
  let completed = false
  for (let i = 0; i < batches; i++) {
    if (mode === 'archive') {
      const result = await archiveLegacyPostReviewBatch(recipientId)
      changed += result.archived
      scanned += result.scanned
      completed = result.complete
    } else {
      const result = await rollbackLegacyPostReviewArchiveBatch(recipientId)
      changed += result.restored
      scanned += result.restored
      completed = result.complete
    }
    if (completed) break
  }
  console.info(JSON.stringify({ mode, changed, scanned, completed }))
}
main().catch((error: unknown) => {
  // No identifiers, links, contents or database URLs.
  console.error('[post-review-history.failed]', { errorName: error instanceof Error ? error.name : 'UNKNOWN' })
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
