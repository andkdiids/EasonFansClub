import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { readStudioAuditCommand } from '../lib/studio/thumbnail-history-maintenance-config'
import { parseStudioThumbnailSampleDate, sampleStudioCoverlessHistory, sampleStudioThumbnailHistory } from '../lib/studio/thumbnail-history-sample'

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

test('Studio maintenance command is read-only and pins the approved DB target', () => {
  const cutoff = '2026-01-02T00:00:00.000Z'
  const env = {
    DATABASE_URL: 'mysql://app:fixture@db.invalid/studio',
    STUDIO_AUDIT_READ_ONLY_DATABASE_URL: 'mysql://reader:fixture@db.invalid/studio?sslaccept=strict&connection_limit=32',
    STUDIO_AUDIT_EXPECTED_MYSQL_TARGET: 'db.invalid:3306/studio',
  }
  const blank = readStudioAuditCommand(['--dry-run', '--coverless-only', cutoff], env)
  assert.equal(blank.includeLegacy, false)
  assert.equal(blank.cutoff.toISOString(), cutoff)
  assert.equal(new URL(blank.connection).searchParams.get('connection_limit'), '1')
  assert.equal(new URL(blank.connection).searchParams.get('sslaccept'), 'strict')
  assert.equal(readStudioAuditCommand(['--dry-run', '--include-legacy', cutoff], env).includeLegacy, true)
  for (const args of [['--dry-run', cutoff], ['--apply', '--coverless-only', cutoff],
    ['--dry-run', '--coverless-only', cutoff, '--include-legacy']]) assert.throws(() => readStudioAuditCommand(args, env))
  for (const patch of [
    { STUDIO_AUDIT_EXPECTED_MYSQL_TARGET: 'other.invalid:3306/studio' },
    { STUDIO_AUDIT_READ_ONLY_DATABASE_URL: env.STUDIO_AUDIT_READ_ONLY_DATABASE_URL + '&socket=%2Fwrong.sock' },
    { STUDIO_AUDIT_READ_ONLY_DATABASE_URL: 'mysql://%61pp:fixture@db.invalid/studio' },
  ]) assert.throws(() => readStudioAuditCommand(['--dry-run', '--coverless-only', cutoff], { ...env, ...patch }))
})

test('Coverless-only sample needs no storage inspector and exposes only aggregate counts', async () => {
  const calls: Array<{ take: number; select: Record<string, boolean> }> = []
  const db = { studioProject: { findMany: async (query: typeof calls[number]) => {
    calls.push(query)
    if (calls.length > 1) return []
    return Array.from({ length: query.take }, (_, index) => ({
      id: 'fixture-id-' + index, data: null, thumbnailUrl: null, physicalCoverImage: null,
    }))
  } } } as unknown as Pick<PrismaClient, 'studioProject'>
  const result = await sampleStudioCoverlessHistory(db, new Date('2026-01-02T00:00:00.000Z'))
  assert.deepEqual(calls.map(call => call.take), [20, 20])
  assert.ok(calls.every(call => call.select.data))
  assert.deepEqual(Object.keys(result), ['counts', 'complete'])
  assert.equal(result.complete, true)
  assert.equal(Object.values(result.counts).reduce((sum, value) => sum + value, 0), 20)
  assert.doesNotMatch(JSON.stringify(result), /fixture-id|legacy|cursor/)
})
