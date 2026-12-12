import type { PrismaClient } from '@prisma/client'
import type { createLegacyStudioCoverInspector } from './thumbnail-history-legacy-cover'
import { inspectLegacyStudioThumbnailPage, inspectMissingStudioThumbnailBatch } from './thumbnail-history-reader'

export async function sampleStudioCoverlessHistory(db: Pick<PrismaClient, 'studioProject'>, cutoff: Date) {
  const blank = await inspectMissingStudioThumbnailBatch(db, { cutoff, pageSize: 20, maxPages: 2 })
  return { counts: blank.counts, complete: blank.complete }
}

/** One bounded census sample. Return aggregate metadata only; no repair or
 * resume cursor is exposed by the command or CI logs. */
export async function sampleStudioThumbnailHistory(
  db: Pick<PrismaClient, 'studioProject'>,
  inspect: ReturnType<typeof createLegacyStudioCoverInspector>,
  cutoff: Date,
) {
  const coverless = await sampleStudioCoverlessHistory(db, cutoff)
  const legacy = await inspectLegacyStudioThumbnailPage(db, inspect, { cutoff, limit: 10 })
  return {
    cutoff: cutoff.toISOString(),
    coverless,
    legacy: { counts: legacy.counts, complete: legacy.next === null },
  }
}

export function parseStudioThumbnailSampleDate(args: string[], now = Date.now()) {
  if (args.length !== 2 || args[0] !== '--dry-run' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(args[1])) {
    throw new Error('Expected --dry-run <UTC cutoff>')
  }
  const cutoff = new Date(args[1])
  if (!Number.isFinite(cutoff.getTime()) || cutoff.toISOString() !== args[1] || cutoff.getTime() > now) {
    throw new Error('Invalid cutoff')
  }
  return cutoff
}
