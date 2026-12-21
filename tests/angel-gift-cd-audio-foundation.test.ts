import assert from 'node:assert/strict'
import test from 'node:test'
import { createMusicSourceOwnership } from '../lib/angel-gift-audio-ownership'
import { parseCdPreview, resolveAuthorizedCdPreview, type CdPreviewPolicy } from '../lib/angel-gift-cd-preview'

const now = 100_000
const id = { clipId: 'synthetic-clip', revision: 'revision-1', songId: 'synthetic-song' }
const binding = { ...id, enabled: true, startMs: 5_000, requestedMs: 60_000 }
const song = { id: id.songId, published: true, title: 'Synthetic track', artist: 'Synthetic source' }
const rights = { ...id, evidenceRef: 'synthetic-evidence', approved: true, revoked: false, viewerInScope: true,
  scope: 'ANGEL_GIFT_CD_PREVIEW' as const, startsAtMs: 1, expiresAtMs: now + 1000,
  excerptStartMs: 5_000, excerptEndMs: 65_000 }
const clip = { ...id, storage: 'PRIVATE_PRECLIPPED' as const, verified: true, sourceStartMs: 5_000,
  playableDurationMs: 59_999 }
const policy: CdPreviewPolicy = { nowMs: now, featureEnabled: true, viewerAllowed: true, visibility: 'BROWSABLE',
  binding, song, rights, clip }
const identity = { viewerId: 'synthetic-viewer', containerId: 'browser-group-1', generation: '1' }

function contract() {
  const result = resolveAuthorizedCdPreview(policy)
  assert.ok(result)
  return result
}
function loadAndSpin(owner: ReturnType<typeof createMusicSourceOwnership>,
  stage: NonNullable<ReturnType<typeof owner.begin>>, payload: unknown, nowMs: number) {
  const ready = owner.stageCd(stage, payload, nowMs)
  return ready ? owner.commitCdAfterSeatedAndSpinning(ready, nowMs) : null
}

function setup() {
  const owner = createMusicSourceOwnership()
  assert.equal(owner.begin('cd'), null)
  owner.syncIdentity(identity)
  const stage = owner.begin('easmusic')
  assert.ok(stage)
  const result = owner.commitEasMusic(stage)
  assert.ok(result)
  return { owner, eas: result.current }
}

test('returns only bounded private clip metadata and a canonical same-origin path', () => {
  const result = contract()
  assert.deepEqual(result, { ...id, streamPath: '/api/angel-gift/cd-preview/synthetic-clip/audio?revision=revision-1',
    durationMs: 59_999, expiresAtMs: now + 1000, title: song.title, artist: song.artist })
  assert.deepEqual(parseCdPreview({ ...result, sourceAudioPath: 'must-not-propagate' }, now), result)
  assert.ok(Object.isFrozen(result))
  for (const streamPath of [result.streamPath + '&full=1', 'https://example.test' + result.streamPath,
    '/api/music/songs/synthetic-song/playback', '//example.test/test']) {
    assert.equal(parseCdPreview({ ...result, streamPath }, now), null)
  }
  assert.equal(parseCdPreview(result, rights.expiresAtMs), null)
  assert.equal(parseCdPreview({ ...result, durationMs: 60_001 }, now), null)
})

test('uniform denial for hidden, unauthorized, stale revision, missing rights or unsafe physical clip', () => {
  const changes: Partial<CdPreviewPolicy>[] = [
    { featureEnabled: false }, { viewerAllowed: false }, { visibility: 'HIDDEN' }, { visibility: 'UNAVAILABLE' },
    { binding: null }, { binding: { ...binding, enabled: false } }, { song: { ...song, published: false } },
    { rights: null }, { rights: { ...rights, evidenceRef: '' } }, { rights: { ...rights, revoked: true } },
    { rights: { ...rights, approved: false } }, { rights: { ...rights, viewerInScope: false } },
    { rights: { ...rights, startsAtMs: now + 1 } }, { nowMs: rights.expiresAtMs },
    { rights: { ...rights, excerptEndMs: 64_998 } }, { rights: { ...rights, excerptStartMs: 5_001 } },
    { clip: null }, { clip: { ...clip, verified: false } }, { clip: { ...clip, revision: 'old-revision' } },
    { clip: { ...clip, sourceStartMs: 1 } }, { clip: { ...clip, playableDurationMs: 60_001 } },
    { clip: { ...clip, playableDurationMs: 0 } }, { binding: { ...binding, requestedMs: 59_998 } },
    { binding: { ...binding, requestedMs: 60_001 } },
  ]
  for (const change of changes) assert.equal(resolveAuthorizedCdPreview({ ...policy, ...change }), null)
  assert.equal(resolveAuthorizedCdPreview({ ...policy, clip: { ...clip, playableDurationMs: 60_000 } })?.durationMs, 60_000)
  assert.equal(resolveAuthorizedCdPreview({ ...policy, clip: { ...clip, playableDurationMs: 1000 } })?.durationMs, 1000)
})

test('failed or superseded preflight never steals a live source; only latest successful operation transfers', () => {
  const { owner, eas } = setup()
  const a = owner.begin('cd')
  const b = owner.begin('cd')
  assert.ok(a && b)
  assert.ok(a.signal.aborted)
  assert.equal(loadAndSpin(owner, a, contract(), now), null)
  assert.equal(loadAndSpin(owner, b, { ...contract(), streamPath: 'https://example.test/full' }, now), null)
  assert.equal(owner.active(), eas)
  const c = owner.begin('cd')
  assert.ok(c)
  const cd = loadAndSpin(owner, c, contract(), now)
  assert.ok(cd)
  assert.equal(cd.previous, eas)
  assert.equal(loadAndSpin(owner, c, contract(), now), null)
  assert.equal(owner.release(eas), false)
  assert.ok(owner.isCurrent(cd.current))
  assert.equal(owner.canResumeCd(cd.current, now), true)
  assert.equal(owner.canResumeCd(cd.current, rights.expiresAtMs), false)
  const next = owner.begin('easmusic')
  assert.ok(next)
  const switched = owner.commitEasMusic(next)
  assert.ok(switched)
  assert.equal(switched.previous, cd.current)
  assert.equal(owner.release(cd.current), false)
  assert.equal(owner.active(), switched.current)
  assert.equal(owner.canResumeCd(cd.current, now), false)
})

test('account and account-group changes invalidate owners and in-flight operations', () => {
  const { owner, eas } = setup()
  const pending = owner.begin('cd')
  assert.ok(pending)
  assert.equal(owner.syncIdentity({ ...identity }), null)
  assert.equal(pending.signal.aborted, false)
  assert.equal(owner.syncIdentity({ ...identity, containerId: 'browser-group-2' }), eas)
  assert.ok(pending.signal.aborted)
  assert.equal(loadAndSpin(owner, pending, contract(), now), null)
  const second = owner.begin('cd')
  assert.ok(second)
  const cd = loadAndSpin(owner, second, contract(), now)
  assert.ok(cd)
  assert.equal(owner.syncIdentity({ ...identity, containerId: 'browser-group-2', generation: '2' }), cd.current)
  assert.equal(owner.release(cd.current), false)
  const third = owner.begin('cd')
  assert.ok(third)
  owner.invalidateIdentity()
  assert.ok(third.signal.aborted)
  assert.equal(owner.begin('cd'), null)
  assert.equal(loadAndSpin(owner, third, contract(), now), null)
})

test('replay requires a fresh successful preview for the same current clip revision', () => {
  const { owner } = setup()
  const initial = owner.begin('cd')
  assert.ok(initial)
  const first = loadAndSpin(owner, initial, contract(), now)
  assert.ok(first)
  const attempt = owner.beginReplay(first.current)
  assert.ok(attempt)
  assert.equal(loadAndSpin(owner, attempt, contract(), rights.expiresAtMs), null)
  assert.ok(owner.isCurrent(first.current))
  const changed = owner.beginReplay(first.current)
  assert.ok(changed)
  assert.equal(loadAndSpin(owner, changed, { ...contract(), revision: 'revision-2',
    streamPath: '/api/angel-gift/cd-preview/synthetic-clip/audio?revision=revision-2' }, now), null)
  const replay = owner.beginReplay(first.current)
  assert.ok(replay)
  const again = loadAndSpin(owner, replay, contract(), now)
  assert.ok(again)
  assert.equal(again.previous, first.current)
  assert.notEqual(again.current, first.current)
  assert.equal(owner.beginReplay(first.current), null)
  const afterRelease = owner.beginReplay(again.current)
  assert.ok(afterRelease)
  assert.equal(owner.release(again.current), true)
  assert.equal(loadAndSpin(owner, afterRelease, contract(), now), null)
})

test('preflight never emits or replaces playback before the mechanical cue; expired and obsolete cues are inert', () => {
  const { owner, eas } = setup()
  const a = owner.begin('cd')
  assert.ok(a)
  const ready = owner.stageCd(a, contract(), now)
  assert.ok(ready)
  assert.ok(owner.isCurrent(eas))
  assert.equal(owner.commitCdAfterSeatedAndSpinning(ready, rights.expiresAtMs), null)
  assert.ok(owner.isCurrent(eas))
  const b = owner.begin('cd')
  assert.ok(b)
  const readyB = owner.stageCd(b, contract(), now)
  assert.ok(readyB)
  const last = owner.begin('cd')
  assert.ok(last)
  const readyLast = owner.stageCd(last, contract(), now)
  assert.ok(readyLast)
  assert.equal(owner.commitCdAfterSeatedAndSpinning(readyB, now), null)
  assert.ok(owner.isCurrent(eas))
  const cd = owner.commitCdAfterSeatedAndSpinning(readyLast, now)
  assert.ok(cd)
  assert.equal(cd.previous, eas)
  assert.equal(owner.commitCdAfterSeatedAndSpinning(readyLast, now), null)
})
