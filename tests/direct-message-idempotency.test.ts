import assert from 'node:assert/strict'
import test from 'node:test'
import { sameDirectMessageAttempt } from '../lib/direct-message-idempotency'
const original = { conversationId: 'a', type: 'TEXT', content: 'same', stickerId: null }
test('message replay requires matching conversation, type and normalized payload', () => {
 assert.equal(sameDirectMessageAttempt(original, {...original}),true)
 assert.equal(sameDirectMessageAttempt(original, {...original,conversationId:'b'}),false)
 assert.equal(sameDirectMessageAttempt(original, {...original,content:'changed'}),false)
 assert.equal(sameDirectMessageAttempt(original, {...original,type:'STICKER',stickerId:'x'}),false)
})
test('sticker replay cannot change sticker or cross a conversation', () => {
 const original={conversationId:'a',type:'STICKER',content:'',stickerId:'x'}
 assert.equal(sameDirectMessageAttempt(original,{...original}),true)
 assert.equal(sameDirectMessageAttempt(original,{...original,stickerId:'y'}),false)
 assert.equal(sameDirectMessageAttempt(original,{...original,conversationId:'b'}),false)
})
