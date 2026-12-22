import assert from 'node:assert/strict'
import { getGuessSongBufferedDeadline } from '../lib/guess-song-playback-clock'
import test from 'node:test'
import {
  getGuessSongAnswerDeadline,
  getGuessSongConfirmationStart,
  getGuessSongPreparationExpiry,
} from '../lib/guess-song-playback-clock'

const date = (seconds: number) => new Date(seconds * 1000)
const binding = { requestKey: 'play-key', audioVariantId: 'current-clip', playCount: 0, now: date(40) }
const preparation = {
  requestKey: 'play-key',
  audioVariantId: 'current-clip',
  expectedPlayCount: 0,
  expiresAt: date(100),
  mediaFirstByteAt: date(39),
}

test('a preparation does not outlast session or existing answer deadline', () => {
  assert.equal(+getGuessSongPreparationExpiry(date(20), date(300), null), +date(110))
  assert.equal(+getGuessSongPreparationExpiry(date(20), date(40), null), +date(40))
  assert.equal(+getGuessSongPreparationExpiry(date(20), date(40), date(30)), +date(30))
})

test('initial transfer may be slow without taking away answer time before the first byte', () => {
  const start = getGuessSongConfirmationStart(preparation, binding)
  assert.equal(start?.getTime(), +date(40))
  assert.equal(+getGuessSongAnswerDeadline(null, start!, 5, 'CHOICE'), +date(70))
  assert.equal(+getGuessSongAnswerDeadline(null, start!, 5, 'INPUT'), +date(75))
})

test('confirmation is bound to a live preparation, its media, and current play ordinal', () => {
  assert.equal(getGuessSongConfirmationStart({ ...preparation, mediaFirstByteAt: null }, binding), null)
  assert.equal(getGuessSongConfirmationStart({ ...preparation, mediaFirstByteAt: date(41) }, binding), null)
  assert.equal(getGuessSongConfirmationStart(preparation, { ...binding, now: date(100) }), null)
  assert.equal(getGuessSongConfirmationStart(preparation, { ...binding, requestKey: 'other-key' }), null)
  assert.equal(getGuessSongConfirmationStart(preparation, { ...binding, audioVariantId: 'other-clip' }), null)
  assert.equal(getGuessSongConfirmationStart(preparation, { ...binding, playCount: 1 }), null)
})

test('late confirmation has bounded grace, and replay cannot reset a set deadline', () => {
  assert.equal(getGuessSongConfirmationStart(preparation, { ...binding, now: date(80) })?.getTime(), +date(43))
  const deadline = date(55)
  assert.equal(getGuessSongAnswerDeadline(deadline, date(50), 5, 'INPUT'), deadline)
})

test('only server-overlapping media recovery can provide bounded answer time', () => {
  const at = (ms: number) => new Date(1700000000000 + ms)
  const input = {
    firstPlayableAt: at(2_000), initialDeadline: at(32_000), currentDeadline: at(32_000),
    sessionExpiresAt: at(60_000), pendingReadStartedAt: at(4_000), stallObservedAt: at(7_000),
    payloadResumedAt: at(9_000), now: at(9_100),
  }
  assert.equal(getGuessSongBufferedDeadline(input)?.getTime(), at(34_000).getTime())
  assert.equal(getGuessSongBufferedDeadline({ ...input, currentDeadline: at(34_700) })?.getTime(), at(35_000).getTime())
  assert.equal(getGuessSongBufferedDeadline({ ...input, currentDeadline: at(35_000) }), null)
  assert.equal(getGuessSongBufferedDeadline({ ...input, sessionExpiresAt: at(33_200) })?.getTime(), at(33_200).getTime())
  assert.equal(getGuessSongBufferedDeadline({ ...input, stallObservedAt: at(3_500) }), null)
  assert.equal(getGuessSongBufferedDeadline({ ...input, stallObservedAt: at(8_900) }), null)
  assert.equal(getGuessSongBufferedDeadline({ ...input, pendingReadStartedAt: at(1_000) })?.getTime(), at(34_000).getTime())
  assert.equal(getGuessSongBufferedDeadline({ ...input, pendingReadStartedAt: at(1_000), stallObservedAt: at(1_500) }), null)
  assert.equal(getGuessSongBufferedDeadline({ ...input, now: at(32_000) }), null)
  assert.equal(getGuessSongBufferedDeadline({ ...input, payloadResumedAt: at(9_500) }), null)
})
