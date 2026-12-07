import assert from 'node:assert/strict'
import { test } from 'node:test'
import { packForumCards } from '../lib/forum-masonry'

test('mixed heights pack independently in chronological visual and keyboard order', () => {
  const layout = packForumCards([300, 160, 230, 200, 190, 120, 300], 4, 12)
  assert.deepEqual(layout.positions, [
    { column: 0, top: 0 }, { column: 1, top: 0 }, { column: 2, top: 0 }, { column: 3, top: 0 },
    { column: 1, top: 172 }, { column: 3, top: 212 }, { column: 2, top: 242 },
  ])
  assert.equal(layout.height, 542)
})

test('pagination only appends, ties stay left-to-right and the tail gap is not included', () => {
  const base = [220, 220, 81.5, 125]
  const first = packForumCards(base, 2, 8)
  const more = packForumCards([...base, 110, 88], 2, 8)
  assert.deepEqual(more.positions.slice(0, base.length), first.positions)
  assert.equal(first.height, 353)
  assert.equal(packForumCards([], 4, 16).height, 0)
})
