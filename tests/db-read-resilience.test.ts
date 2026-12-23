import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DbTimeoutError, isRetryableDatabaseConnectionError, readAfterClosedConnection } from '../lib/db-timeout'

const read = (path: string) => readFileSync(path, 'utf8')

test('只把瞬时连接/池超时视为可降级错误', () => {
  assert.equal(isRetryableDatabaseConnectionError({ code: 'P1017' }), true)
  assert.equal(isRetryableDatabaseConnectionError({ code: 'P2024' }), true)
  assert.equal(isRetryableDatabaseConnectionError(new DbTimeoutError('site-setting')), true)
  assert.equal(isRetryableDatabaseConnectionError({ code: 'P2002' }), false)
  assert.equal(isRetryableDatabaseConnectionError(new Error('invalid registration setting')), false)
})

test('注册页只对连接异常使用无重试的安全默认值', () => {
  const registration = read('lib/registration.ts')
  const timeout = read('lib/db-timeout.ts')

  assert.match(registration, /safeRetryableDbRead\('registration\.control'/)
  assert.match(registration, /safeRetryableDbRead\('registration\.security'/)
  assert.match(registration, /safeRetryableDbRead\('registration\.ehospital'/)
  assert.match(timeout, /Unknown errors are rethrown/)
  assert.match(timeout, /no-retry/)
})


test('auth read retries explicit P1017 once, keeping all other failures fail-closed', async () => {
  const closed = Object.assign(new Error('closed'), {code:'P1017'})
  let calls=0
  const user=await readAfterClosedConnection('auth.currentUser',async()=>{if(++calls===1)throw closed;return {id:'same-owner'}},100)
  assert.deepEqual(user,{id:'same-owner'});assert.equal(calls,2)
  calls=0
  await assert.rejects(readAfterClosedConnection('auth.currentUser',async()=>{calls++;throw closed},100),error=>error===closed)
  assert.equal(calls,2)
  for(const error of [new DbTimeoutError('auth.currentUser'),{code:'P2024'},{code:'P2028'},{code:'P1001'},new Error('unknown')]){
    calls=0;await assert.rejects(readAfterClosedConnection('auth.currentUser',async()=>{calls++;throw error},100),actual=>actual===error);assert.equal(calls,1)
  }
  calls=0
  await assert.rejects(readAfterClosedConnection('auth.currentUser',async()=>{calls++;await new Promise(resolve=>setTimeout(resolve,35));throw closed},10),DbTimeoutError)
  await new Promise(resolve=>setTimeout(resolve,50));assert.equal(calls,1)
})
