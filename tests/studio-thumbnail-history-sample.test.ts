import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { parseStudioThumbnailSampleDate, sampleStudioThumbnailHistory } from '../lib/studio/thumbnail-history-sample'

test('Studio history sample explicitly requires dry-run and a real past UTC cutoff', () => {
  const time = '2026-01-02T00:00:00.000Z'
  const now = Date.parse(time)
  assert.equal(parseStudioThumbnailSampleDate(['--dry-run', time], now).toISOString(), time)
  for (const args of [[], ['--apply', time], ['--dry-run', time, '--apply'],
    ['--dry-run', '2026-02-30T00:00:00.000Z'], ['--dry-run', '2026-01-03T00:00:00.000Z']]) {
    assert.throws(() => parseStudioThumbnailSampleDate(args, now))
  }
})

test('Studio history sample only selects bounded pages and prints aggregate-safe results', async () => {
  const calls: Array<{ take: number; select: Record<string, boolean> }> = []
  const db = { studioProject: { findMany: async (query: typeof calls[number]) => {
    calls.push(query)
    if (query.select.data) return []
    return Array.from({ length: query.take }, (_, index) => ({
      id: 'fixture-id-' + index, userId: 'fixture-user', thumbnailUrl: 'private-source', physicalCoverImage: null,
    }))
  } } } as unknown as Pick<PrismaClient, 'studioProject'>
  const result = await sampleStudioThumbnailHistory(db, async () => 'unverified', new Date('2026-01-02T00:00:00.000Z'))
  assert.deepEqual(calls.map(call => call.take), [20, 10])
  assert.deepEqual(calls[1].select, { id: true, userId: true, thumbnailUrl: true, physicalCoverImage: true })
  assert.equal(result.coverless.complete, true)
  assert.equal(result.legacy.complete, false)
  assert.equal(result.legacy.counts.unverified, 10)
  assert.doesNotMatch(JSON.stringify(result), /fixture-|private-source|next|cursor/)
})
