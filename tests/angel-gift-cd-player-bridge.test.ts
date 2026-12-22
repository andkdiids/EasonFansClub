import assert from 'node:assert/strict'
import test from 'node:test'
import { createCdPlayerBridge } from '../lib/angel-gift-cd-player-bridge'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const origin = 'https://synthetic.example'
const candidate = (serial: number) => ({ serial, campaignId: 'round', prizeId: 'synthetic-prize' })
const identity = { viewerId: 'synthetic-viewer', containerId: 'group-a', generation: '1' }
function clip(revision = 'r1') {
  return { clipId: 'synthetic', revision, streamPath: '/api/angel-gift/cd-preview/synthetic/audio?revision=' + revision,
    durationMs: 60_000, expiresAtMs: 10_000, songId: 'synthetic-track', title: 'Synthetic', artist: 'Test' }
}

function fixture() {
  let pendingPlay: (() => Promise<void>) | null = null
  const pending = new Map<number, { request: ReturnType<typeof deferred<unknown>>; signal: AbortSignal }>()
  const changes: string[] = []
  const audio = {
    src: '/existing-easmusic-preview', currentSrc: '', currentTime: 0, paused: false, ended: false,
    pauses: 0, plays: 0,
    pause() { this.pauses += 1; this.paused = true },
    play() {
      this.plays += 1
      if (pendingPlay) return pendingPlay()
      this.paused = false
      return Promise.resolve()
    },
    load() { this.currentSrc = this.src ? new URL(this.src, origin).href : ''; this.ended = false; this.currentTime = 0 },
    removeAttribute() { this.src = '' },
  }
  const bridge = createCdPlayerBridge({
    audio: () => audio, origin: () => origin, now: () => 1,
    resolve(c, signal) {
      const request = deferred<unknown>()
      pending.set(c.serial, { request, signal })
      return request.promise
    },
    beforeMediaChange(lease) { changes.push('owner:' + lease.kind) },
    change(s) { changes.push(s.state) },
  })
  bridge.syncIdentity(identity)
  async function prepare(serial: number, contract = clip()) {
    const start = bridge.preflight(candidate(serial))
    pending.get(serial)?.request.resolve(contract)
    return start
  }
  return { bridge, audio, pending, changes, prepare, setPlay(fn: typeof pendingPlay) { pendingPlay = fn } }
}

test('preflight and failure never interrupt the original source; only the seated rotation cue claims it', async () => {
  const { bridge, audio, prepare } = fixture()
  assert.equal(await prepare(1, { ...clip(), streamPath: 'https://example.test/full' }), false)
  assert.equal(await prepare(2), true)
  assert.equal(audio.pauses, 0)
  assert.equal(audio.plays, 0)
  assert.equal(bridge.activeSnapshot().state, 'ready')
  assert.equal(await bridge.commitCdAfterSeatedAndSpinning(1), false)
  assert.equal(await bridge.commitCdAfterSeatedAndSpinning(2), true)
  assert.equal(audio.pauses, 1)
  assert.equal(audio.plays, 1)
  assert.equal(bridge.activeSnapshot().state, 'starting')
  assert.equal(bridge.canSampleLevels(true), false)
  assert.equal(bridge.onMediaEvent(audio, 'playing'), true)
  assert.equal(bridge.activeSnapshot().state, 'playing')
  assert.equal(bridge.canSampleLevels(true), true)
  assert.equal(bridge.canSampleLevels(false), false)
  assert.equal(bridge.pause(2), true)
  assert.equal(bridge.canSampleLevels(true), false)
})

test('blocked autoplay waits for manual resume and pause/resume preserves actual media time', async () => {
  const { bridge, audio, prepare, setPlay } = fixture()
  await prepare(3)
  setPlay(async () => { throw new DOMException('needs user activation', 'NotAllowedError') })
  assert.equal(await bridge.commitCdAfterSeatedAndSpinning(3), false)
  assert.equal(bridge.activeSnapshot().state, 'blocked')
  assert.equal(bridge.canSampleLevels(true), false)
  setPlay(null)
  assert.equal(await bridge.resume(3), true)
  bridge.onMediaEvent(audio, 'playing')
  audio.currentTime = 17
  assert.equal(bridge.pause(3), true)
  assert.equal(await bridge.resume(3), true)
  assert.equal(audio.currentTime, 17)
  audio.ended = true
  assert.equal(bridge.onMediaEvent(audio, 'ended'), true)
  assert.equal(bridge.activeSnapshot().state, 'ended')
  assert.equal(await bridge.resume(3), false)
})

test('last authorized selection wins, stale play completion cannot pause newly reused audio', async () => {
  const { bridge, audio, pending, prepare, setPlay } = fixture()
  const firstPending = bridge.preflight(candidate(1))
  assert.equal(await prepare(2), true)
  assert.ok(pending.get(1)?.signal.aborted)
  pending.get(1)?.request.resolve(clip('old'))
  assert.equal(await firstPending, false)
  const cancelledPlay = deferred<void>()
  setPlay(() => cancelledPlay.promise)
  const firstPlay = bridge.commitCdAfterSeatedAndSpinning(2)
  await prepare(3, clip('r3'))
  setPlay(null)
  assert.equal(await bridge.commitCdAfterSeatedAndSpinning(3), true)
  const pauses = audio.pauses
  cancelledPlay.reject(new DOMException('aborted', 'AbortError'))
  assert.equal(await firstPlay, false)
  assert.equal(audio.pauses, pauses)
  assert.equal(bridge.pause(2), false)
  assert.equal(bridge.activeSnapshot().serial, 3)
  const eas = bridge.beginEasMusic()
  assert.ok(eas)
  assert.equal(bridge.commitEasMusic(eas), true)
  assert.equal(audio.paused, true)
  assert.equal(audio.src, '')
  assert.equal(bridge.eject(3), false)
})

test('account generation, logout and late media callbacks cannot transfer playback', async () => {
  const { bridge, audio, prepare, pending } = fixture()
  await prepare(4)
  await bridge.commitCdAfterSeatedAndSpinning(4)
  const outstanding = bridge.preflight(candidate(5))
  bridge.syncIdentity({ ...identity, generation: '2' })
  assert.ok(pending.get(5)?.signal.aborted)
  assert.equal(audio.src, '')
  assert.equal(bridge.activeSnapshot().state, 'empty')
  pending.get(5)?.request.resolve(clip())
  assert.equal(await outstanding, false)
  assert.equal(await bridge.commitCdAfterSeatedAndSpinning(5), false)
  assert.equal(bridge.onMediaEvent(audio, 'playing'), false)
  bridge.invalidateIdentity()
  assert.equal(await bridge.preflight(candidate(6)), false)
})