import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultWebAccountAdminConfig,parseWebAccountAdminConfig,renewalFromAdminConfig } from '../lib/web-account-admin-config'

test('admin configuration bounds enrollment, slot count, approved lifetime and renewal per account',()=>{
  const defaults=defaultWebAccountAdminConfig()
  assert.deepEqual(parseWebAccountAdminConfig(defaults),defaults)
  const config={...defaults,enabled:false,maxSlots:3,memberSeconds:86400,adminSeconds:3600,absoluteSeconds:2*86400,renewEnabled:false,switchesPerMinute:5}
  assert.deepEqual(parseWebAccountAdminConfig(config),config)
  const renewal=renewalFromAdminConfig(config)
  assert.equal(renewal.memberSeconds,86400);assert.equal(renewal.absoluteSeconds,2*86400);assert.equal(renewal.renewWithinSeconds,43200)
  for(const invalid of [{maxSlots:0},{maxSlots:21},{memberSeconds:86400000},{adminSeconds:defaults.memberSeconds+1},{absoluteSeconds:1},{switchesPerMinute:31},{revocation:'all-accounts'},{renewEnabled:'true'}]){
    assert.equal(parseWebAccountAdminConfig({...defaults,...invalid}),null)
  }
})
