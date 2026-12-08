import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { applyConfirmedAvatarFrame, getCachedAvatarFrame, subscribeAvatarFrameCache } from '../lib/avatar-frame-client'

const makeFrame = (frameId: string) => ({
  frameId, name: frameId, imageUrl: '/fixture.png',
  avatarScale: 1, avatarOffsetX: 0, avatarOffsetY: 0, frameScale: 1,
})

test('a delayed batch cannot replace confirmed equipment and leaves other accounts independent', async t => {
  const uid = 51287
  const another = 51288
  let resolveResponse: (response: Response) => void = () => {}
  let startRequest: () => void = () => {}
  const started = new Promise<void>(resolve => { startRequest = resolve })
  const fetchMock = t.mock.method(globalThis, 'fetch', () => new Promise<Response>(resolve => {
    resolveResponse = resolve
    startRequest()
  }))
  const first = subscribeAvatarFrameCache(uid, () => {})
  const second = subscribeAvatarFrameCache(another, () => {})
  try {
    await started
    assert.equal(fetchMock.mock.callCount(), 1)
    const latest = makeFrame('latest')
    applyConfirmedAvatarFrame(uid, latest)
    assert.equal(getCachedAvatarFrame(uid), latest)
    resolveResponse(Response.json({ frames: { [uid]: makeFrame('old'), [another]: makeFrame('other') } }))
    for (let i = 0; i < 25 && !getCachedAvatarFrame(another); i++) await delay(5)
    assert.equal(getCachedAvatarFrame(uid), latest)
    assert.equal(getCachedAvatarFrame(another)?.frameId, 'other')
    applyConfirmedAvatarFrame(uid, null)
    assert.equal(getCachedAvatarFrame(uid), null)
    assert.equal(getCachedAvatarFrame(another)?.frameId, 'other')
  } finally {
    first()
    second()
  }
})
