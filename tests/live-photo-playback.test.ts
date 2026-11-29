import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LIVE_PHOTO_MAX_SILENT_RETRIES,
  LIVE_PHOTO_REVEAL_TIMEOUT_MS,
  canAutoPlayLivePhoto,
  isLivePhotoBusy,
  isLivePhotoVideoVisible,
  livePhotoBadgeAriaLabel,
  livePhotoBadgeText,
  livePhotoCoverVisible,
  livePhotoFailureHint,
  nextLivePhotoState,
  resolveFirstFrameStrategy,
  shouldFallBackToCover,
  shouldStartLivePhoto,
  type LivePhotoState,
} from '../lib/live-photo-playback'
import {
  createLivePhotoDiagnostics,
  detectLivePhotoEnvironment,
  formatLivePhotoDiagnostics,
} from '../lib/live-photo-diagnostics'

const ALL_STATES: LivePhotoState[] = ['idle', 'starting', 'playing', 'failed']

test('a clip is only revealed after a decoded frame', () => {
  assert.equal(nextLivePhotoState('idle', 'request'), 'starting')
  assert.equal(nextLivePhotoState('starting', 'first-frame'), 'playing')
  // A frame arriving before the request is ignored, not buffered.
  assert.equal(nextLivePhotoState('idle', 'first-frame'), 'idle')
  assert.equal(nextLivePhotoState('failed', 'first-frame'), 'failed')
})

test('stop and end always return to the still cover', () => {
  for (const state of ALL_STATES) {
    assert.equal(nextLivePhotoState(state, 'stop'), 'idle')
    assert.equal(nextLivePhotoState(state, 'ended'), 'idle')
  }
})

test('a failure restores the cover but never interrupts a running frame', () => {
  assert.equal(nextLivePhotoState('starting', 'reveal-timeout'), 'failed')
  assert.equal(nextLivePhotoState('starting', 'error'), 'failed')
  // An already visible frame is never replaced by a failure state.
  assert.equal(nextLivePhotoState('playing', 'error'), 'playing')
  assert.equal(nextLivePhotoState('playing', 'reveal-timeout'), 'playing')
})

test('a manual request is the only way out of a failure', () => {
  assert.equal(nextLivePhotoState('failed', 'request'), 'starting')
  assert.equal(nextLivePhotoState('idle', 'request'), 'starting')
  // Requesting while already busy must not restart the clip.
  assert.equal(nextLivePhotoState('starting', 'request'), 'starting')
  assert.equal(nextLivePhotoState('playing', 'request'), 'playing')
})

test('the video layer is visible only while playing', () => {
  assert.deepEqual(ALL_STATES.map(isLivePhotoVideoVisible), [false, false, true, false])
  // The cover is the inverse: it is never removed.
  assert.deepEqual(ALL_STATES.map(livePhotoCoverVisible), [true, true, false, true])
  assert.deepEqual(ALL_STATES.map(isLivePhotoBusy), [false, true, false, false])
})

test('the badge always offers an explicit, labelled action', () => {
  assert.equal(livePhotoBadgeText('idle', true), '实况')
  assert.equal(livePhotoBadgeText('starting', true), '加载中')
  assert.equal(livePhotoBadgeText('playing', true), '停止')
  assert.equal(livePhotoBadgeText('failed', true), '重试')
  assert.match(livePhotoBadgeAriaLabel('failed', true), /重新播放/)
  assert.match(livePhotoBadgeAriaLabel('playing', true), /停止播放/)
})

test('a failed clip explains itself without becoming a dialog', () => {
  assert.equal(livePhotoFailureHint('failed'), '实况播放失败，已显示封面')
  assert.equal(livePhotoFailureHint('idle'), null)
  assert.equal(livePhotoFailureHint('playing'), null)
})

test('auto-play needs an enabled visit, an unseen clip and an idle player', () => {
  const base = {
    autoPlayEnabled: true,
    alreadyPlayed: false,
    visible: true,
    pageVisible: true,
    anotherClipActive: false,
    state: 'idle' as LivePhotoState,
  }
  assert.equal(canAutoPlayLivePhoto(base), true)
  assert.equal(canAutoPlayLivePhoto({ ...base, autoPlayEnabled: false }), false)
  assert.equal(canAutoPlayLivePhoto({ ...base, alreadyPlayed: true }), false)
  assert.equal(canAutoPlayLivePhoto({ ...base, visible: false }), false)
  assert.equal(canAutoPlayLivePhoto({ ...base, pageVisible: false }), false)
  assert.equal(canAutoPlayLivePhoto({ ...base, anotherClipActive: true }), false)
  assert.equal(canAutoPlayLivePhoto({ ...base, state: 'playing' }), false)
})

test('first-frame detection prefers the frame callback', () => {
  assert.equal(resolveFirstFrameStrategy({ hasFrameCallback: true }), 'frame-callback')
  assert.equal(resolveFirstFrameStrategy({ hasFrameCallback: false }), 'ready-state')
})

test('a clip that never decodes falls back to the cover on a timer', () => {
  assert.equal(shouldFallBackToCover({ state: 'starting', readyState: 1, elapsedMs: LIVE_PHOTO_REVEAL_TIMEOUT_MS }), true)
  assert.equal(shouldFallBackToCover({ state: 'starting', readyState: 2, elapsedMs: LIVE_PHOTO_REVEAL_TIMEOUT_MS }), false)
  assert.equal(shouldFallBackToCover({ state: 'playing', readyState: 1, elapsedMs: LIVE_PHOTO_REVEAL_TIMEOUT_MS }), false)
  assert.equal(shouldFallBackToCover({ state: 'starting', readyState: 0, elapsedMs: 10 }), false)
})

test('the silent retry budget stays bounded', () => {
  assert.equal(LIVE_PHOTO_MAX_SILENT_RETRIES, 1)
  assert.equal(shouldStartLivePhoto('failed'), true)
  assert.equal(shouldStartLivePhoto('starting'), false)
})

test('WeChat on Android is recognised as an XWeb engine', () => {
  const environment = detectLivePhotoEnvironment({
    userAgent: 'Mozilla/5.0 (Linux; Android 13; V2219A) AppleWebKit/537.36 Chrome/107 Mobile Safari/537.36 MicroMessenger/8.0.44 XWEB/1041',
    devicePixelRatio: 3,
    viewportWidth: 390,
    viewportHeight: 844,
    supportsFrameCallback: false,
  })
  assert.equal(environment.isWeChat, true)
  assert.equal(environment.isAndroid, true)
  assert.equal(environment.isIOS, false)
  assert.equal(environment.usesXWeb, true)
  assert.equal(environment.supportsFrameCallback, false)
})

test('iOS WeChat is not mistaken for XWeb', () => {
  const environment = detectLivePhotoEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.44',
    supportsFrameCallback: true,
  })
  assert.equal(environment.isWeChat, true)
  assert.equal(environment.isIOS, true)
  assert.equal(environment.usesXWeb, false)
})

test('a copied report carries the engine and the timeline', () => {
  const diagnostics = createLivePhotoDiagnostics('media-1')
  diagnostics.record('tap-request', { muted: true })
  diagnostics.record('first-frame', { source: 'requestVideoFrameCallback', readyState: 3 })
  const report = formatLivePhotoDiagnostics({
    mediaId: 'media-1',
    environment: detectLivePhotoEnvironment({
      userAgent: 'Mozilla/5.0 (Linux; Android 14) MicroMessenger/8.0.44 XWEB/1234',
      devicePixelRatio: 2,
      viewportWidth: 400,
      viewportHeight: 800,
    }),
    entries: diagnostics.entries(),
  })
  assert.match(report, /^实况播放诊断 · media-1/m)
  assert.match(report, /wechat=true ios=false android=true xweb=true/)
  assert.match(report, /tap-request muted=true/)
  assert.match(report, /first-frame source=requestVideoFrameCallback readyState=3/)
})

test('the diagnostic timeline is bounded so a report stays readable', () => {
  const diagnostics = createLivePhotoDiagnostics('media-2')
  for (let index = 0; index < 80; index += 1) diagnostics.record('tick', { index })
  const entries = diagnostics.entries()
  assert.equal(entries.length, 60)
  assert.equal(entries[entries.length - 1].detail?.index, 79)
})
