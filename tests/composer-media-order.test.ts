import assert from 'node:assert/strict'
import test from 'node:test'
import {composerMediaPositions, parseComposerMediaOrder, reconcileComposerMediaPositions} from '../lib/composer-media-order'

test('media order keeps exact absolute positions including repeated image occurrences', () => {
  const order = parseComposerMediaOrder({version: 1, kinds: 'VIVII'}, 3, 2)!
  assert.deepEqual(composerMediaPositions(order), {images: [1, 3, 4], videos: [0, 2]})
  assert.deepEqual(reconcileComposerMediaPositions(order, [4, 1, 3], 2), [0, 2])
})
test('legacy fallback is absent only; malformed persisted order and changed positions fail closed', () => {
  assert.equal(reconcileComposerMediaPositions(undefined, [8], 2), undefined)
  const order = {version: 1, kinds: 'VIV'}
  for (const occupied of [[0], [1, 1], []]) assert.throws(() => reconcileComposerMediaPositions(order, occupied, 2))
  for (const raw of [null, {version: 2, kinds: 'VIV'}, {version: 1, kinds: 'VVV'}, {version: 1, kinds: 'VIX'}]) {
    assert.throws(() => parseComposerMediaOrder(raw, 1, 2))
  }
})
