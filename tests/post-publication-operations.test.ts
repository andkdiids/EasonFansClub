import assert from 'node:assert/strict'
import test from 'node:test'
import { isPublicationIsolated, publicationFailureAvailableAt, readPublicationFailure } from '../lib/post-publication-operations'

test('exact legacy transaction admission diagnostic stays identifiable without guessing its stage', () => {
  const error = 'PrismaClientKnownRequestError: Transaction API error: Unable to start a transaction in the given time.'
  const failure = readPublicationFailure(error)
  assert.equal(failure.stage, 'UNKNOWN')
  assert.equal(failure.friendly, '数据库繁忙，未能及时开启事务。')
  assert.equal(readPublicationFailure('[ACHIEVEMENTS] P2028 ' + error).stage, 'ACHIEVEMENTS')
})
test('busy jobs back off, and exhausted or permanently invalid jobs are removed from the due queue', () => {
  const now = new Date('2026-12-12T17:40:29.705Z')
  const busy = 'Unable to start a transaction in the given time.'
  assert.equal(publicationFailureAvailableAt(now, 4, busy).getTime() - now.getTime(), 16 * 60_000)
  assert.equal(publicationFailureAvailableAt(now, 4, 'application error').getTime() - now.getTime(), 8 * 60_000)
  assert.equal(isPublicationIsolated(publicationFailureAvailableAt(now, 7, busy)), false)
  assert.equal(isPublicationIsolated(publicationFailureAvailableAt(now, 8, busy)), true)
  assert.equal(isPublicationIsolated(publicationFailureAvailableAt(now, 1, 'P2022 field missing')), true)
})
