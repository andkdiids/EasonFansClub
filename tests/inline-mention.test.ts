import assert from 'node:assert/strict'
import test from 'node:test'
import { findInlineMention, positionInlineMention } from '../lib/inline-mention'
import { readReplyMentionDraft, writeReplyMentionDraft } from '../lib/post-reply-drafts'

test('finds Chinese and emoji queries using native editing offsets', () => {
  assert.deepEqual(findInlineMention('你好@陳🌙继续', '你好@陳🌙'.length),
    { start: 2, end: '你好@陳🌙'.length, query: '陳🌙' })
  assert.deepEqual(findInlineMention('你好 @', 4), { start: 3, end: 4, query: '' })
  assert.equal(findInlineMention('hello', 0), null)
})

test('does not re-open on confirmed IDs, separators or email addresses', () => {
  assert.equal(findInlineMention('@小鹿 ', 3, [{ startIndex: 0, endIndex: 3 }]), null)
  assert.equal(findInlineMention('@小鹿 你好', 6), null)
  assert.equal(findInlineMention('a@example', 9), null)
})

test('chooses the visible side and constrains the list above the soft keyboard', () => {
  const viewport = { left: 0, top: 42, width: 320, height: 360 }
  const upper = positionInlineMention({ left: 4, right: 318, top: 338, bottom: 378 }, viewport)
  assert.deepEqual(upper, { side: 'above', maxHeight: 216, width: 308, left: 6, edge: 332 })
  const lower = positionInlineMention({ left: 16, right: 304, top: 70, bottom: 128 }, viewport)
  assert.equal(lower.side, 'below')
  assert.equal(lower.edge, 134)
  assert.equal(lower.maxHeight, 216)
})

test('reply draft mentions restore only the selected identity for the same account, target and exact text', () => {
  const entries = new Map<string, string>()
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value) },
    removeItem: (key: string) => { entries.delete(key) },
  } as Storage
  const text = 'Hi @同名🌙'
  const chosen = { userId: 'chosen-id', startIndex: 3, endIndex: text.length, displayText: '@同名🌙' }
  writeReplyMentionDraft('viewer', 'reply:1', text, [chosen], storage)
  assert.deepEqual(readReplyMentionDraft('viewer', 'reply:1', text, storage), [chosen])
  assert.deepEqual(readReplyMentionDraft('other', 'reply:1', text, storage), [])
  assert.deepEqual(readReplyMentionDraft('viewer', 'reply:2', text, storage), [])
  assert.deepEqual(readReplyMentionDraft('viewer', 'reply:1', text + ' edit', storage), [])
  writeReplyMentionDraft('viewer', 'reply:1', '', [], storage)
  assert.deepEqual(readReplyMentionDraft('viewer', 'reply:1', text, storage), [])
})
