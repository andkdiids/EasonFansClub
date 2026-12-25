import assert from 'node:assert/strict'
import test from 'node:test'
import { isIsolatedWebAccountQa } from '../lib/web-account-qa-env'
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

test('isolated full-app test gate is unavailable in production, remote databases and mismatching URLs',()=>{
  const url='mysql://fixture:fixture@127.0.0.1:33306/ecfc_web_account_qa'
  const env={NODE_ENV:'development',WEB_ACCOUNT_APP_QA:'1',HOST:'127.0.0.1',DATABASE_URL:url,WEB_ACCOUNT_TEST_DATABASE_URL:url}
  assert.equal(isIsolatedWebAccountQa(env),true)
  for(const change of [{NODE_ENV:'production'},{HOST:'0.0.0.0'},{WEB_ACCOUNT_APP_QA:'0'},{DATABASE_URL:url.replace('127.0.0.1','remote.example')},{WEB_ACCOUNT_TEST_DATABASE_URL:'different'},{DATABASE_URL:url.replace('/ecfc_web_account_qa','/production'),WEB_ACCOUNT_TEST_DATABASE_URL:url.replace('/ecfc_web_account_qa','/production')}])assert.equal(isIsolatedWebAccountQa({...env,...change}),false)
})
