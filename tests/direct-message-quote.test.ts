import assert from 'node:assert/strict'
import test from 'node:test'
import { sameDirectMessageAttempt } from '../lib/direct-message-idempotency'
import { directMessageReferenceId, directQuoteMetadata, directQuoteTarget, summarizeDirectQuote } from '../lib/direct-message-quote'

test('quote metadata is a versioned reference only and rejects malformed IDs', () => {
  const ref = directQuoteMetadata('old-message')
  assert.deepEqual(ref, { kind: 'DIRECT_REPLY', version: 1, targetMessageId: 'old-message' })
  assert.equal(directQuoteTarget(ref), 'old-message')
  assert.equal(directQuoteTarget({ ...ref, version: 3 }), null)
  for (const value of ['https://invalid.test', '', 'a/b', 'x'.repeat(192), null, 299]) assert.equal(directMessageReferenceId(value), null)
})

test('quote excerpts redact URLs, truncate without splitting emoji and never include media metadata', () => {
  const text = '这是一个 https://private.invalid/link\n新换行'
  assert.equal(summarizeDirectQuote('TEXT', text), '这是一个 [链接] 新换行')
  assert.equal(summarizeDirectQuote('TEXT', '🤝'.repeat(100)), '🤝'.repeat(88) + '…')
  assert.equal(summarizeDirectQuote('STICKER', 'must not display'), '[表情包]')
  assert.equal(summarizeDirectQuote('POST_SHARE', 'must not display'), '[帖子分享]')
  assert.equal(summarizeDirectQuote('SYSTEM', 'not quoteable'), null)
})

test('both text and sticker delivery keys reject different, absent and added quote identities', () => {
  for (const [type, stickerId] of [['TEXT', null], ['STICKER', 'fixture-sticker']] as const) {
    const content = type === 'TEXT' ? 'same content' : ''
    const row = { type, stickerId, content, conversationId: 'thread', metadata: directQuoteMetadata('original') }
    const attempt = { type, stickerId, content, conversationId: 'thread', quoteMessageId: 'original' }
    assert.equal(sameDirectMessageAttempt(row, attempt), true)
    assert.equal(sameDirectMessageAttempt(row, { ...attempt, quoteMessageId: 'another' }), false)
    assert.equal(sameDirectMessageAttempt(row, { ...attempt, quoteMessageId: null }), false)
    assert.equal(sameDirectMessageAttempt({ ...row, metadata: null }, attempt), false)
  }
})
