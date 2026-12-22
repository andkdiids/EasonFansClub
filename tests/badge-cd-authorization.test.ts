import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCdRightsApproval } from '../lib/badge-cd-authorization'
const range={startMs:45000,durationMs:60000}
const now=123456789
const grant={approved:true,evidenceRef:'license-reference',startMs:45000,endMs:105000,expiresAtMs:now+1000}
test('valid explicit approval is scoped to exact approved interval',()=>{
 assert.deepEqual(parseCdRightsApproval(grant,range,now),grant)
 for(const bad of [{approved:false},{evidenceRef:''},{startMs:45001},{endMs:104999},{expiresAtMs:now},{expiresAtMs:'later'}])
  assert.equal(parseCdRightsApproval({...grant,...bad},range,now),null)
})
