import assert from 'node:assert/strict'
import test from 'node:test'
import { socialSubmissionId } from '../lib/anywhere-door/submission'

test('optional native retry key preserves legacy creation and scopes identity to user/post',()=>{
  assert.equal(socialSubmissionId(null,'u','p'),undefined)
  const id=socialSubmissionId('native-request-001','u','p')
  assert.match(id!,/^sad_[a-f0-9]{48}$/)
  assert.equal(id,socialSubmissionId('native-request-001','u','p'))
  assert.notEqual(id,socialSubmissionId('native-request-001','v','p'))
  assert.notEqual(id,socialSubmissionId('native-request-001','u','q'))
  assert.throws(()=>socialSubmissionId('short','u','p'))
  assert.throws(()=>socialSubmissionId('x'.repeat(129),'u','p'))
})
