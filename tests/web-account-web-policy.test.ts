import assert from 'node:assert/strict'
import test from 'node:test'
import { webAccountCookieName, webAccountCookieOptions, sameOriginWebAccountMutation, webAccountPolicy,webAccountRenewalPolicy } from '../lib/web-account-web-policy'

const day = 86_400
const now = new Date('2026-12-21T00:00:00Z')
const req = (url: string, headers: HeadersInit, method = 'POST') => {
  const h=new Headers(headers)
  if(new URL(url).hostname==='ecfc.fans'&&!h.has('host')){h.set('host','ecfc.fans');h.set('x-forwarded-proto','https')}
  return new Request(url,{method,headers:h})
}

test('multi-account defaults off and cookie is persistent, host-only and HTTPS', () => {
  assert.deepEqual(webAccountPolicy({}), { enabled: false, maxSlots: 5, memberSeconds: 30 * day, adminSeconds: day })
  assert.deepEqual(webAccountPolicy({ WEB_MULTI_ACCOUNT_V1: '1', WEB_ACCOUNT_MAX_SLOTS: '8', WEB_ACCOUNT_MEMBER_SECONDS: '3600', WEB_ACCOUNT_ADMIN_SECONDS: '7200' }),
    { enabled: true, maxSlots: 8, memberSeconds: 3600, adminSeconds: 3600 })
  assert.equal(webAccountPolicy({ WEB_MULTI_ACCOUNT_V1: 'true', WEB_ACCOUNT_MAX_SLOTS: '99' }).enabled, false)
  assert.equal(webAccountPolicy({ WEB_ACCOUNT_MAX_SLOTS: '99' }).maxSlots, 5)
  const options = webAccountCookieOptions(new Date(now.getTime() + 30 * day * 1000), now)
  assert.match(webAccountCookieName, /^__Host-/)
  assert.equal(options.maxAge, 30 * day)
  assert.deepEqual([options.secure, options.httpOnly, options.path, options.sameSite], [true, true, '/', 'lax'])
  assert.equal('domain' in options, false)
  assert.equal(webAccountCookieOptions(new Date(now.getTime() - 1), now).maxAge, 0)
  assert.throws(() => webAccountCookieOptions(new Date(Number.NaN), now), RangeError)
})

test('mutations require exact web origin, never transit a native or sibling identity', () => {
  const url = 'https://ecfc.fans/api/auth/web-accounts'
  assert.equal(sameOriginWebAccountMutation(req(url, { origin: 'https://ecfc.fans', 'sec-fetch-site': 'same-origin' })), true)
  assert.equal(sameOriginWebAccountMutation(req(url, { origin: 'https://www.ecfc.fans', 'sec-fetch-site': 'same-site' })), false)
  assert.equal(sameOriginWebAccountMutation(req(url, { origin: 'https://media.ecfc.fans' })), false)
  assert.equal(sameOriginWebAccountMutation(req(url, {})), false)
  assert.equal(sameOriginWebAccountMutation(req(url, { origin: 'https://ecfc.fans', authorization: 'Bearer synthetic' })), false)
  assert.equal(sameOriginWebAccountMutation(req(url, { origin: 'https://ecfc.fans' }, 'GET')), false)
  assert.equal(sameOriginWebAccountMutation(req('http://localhost:3010/a', { referer: 'http://localhost:3010/settings' }), true), true)
  assert.equal(sameOriginWebAccountMutation(req('http://localhost:3010/a', { origin: 'http://localhost:3010' })), false)
  const port=process.env.PORT??'3000'
  const loopback='https://localhost:'+port+'/api'
  assert.equal(sameOriginWebAccountMutation(req(loopback, {
    origin: 'https://www.ecfc.fans', host:'www.ecfc.fans', 'x-forwarded-proto': 'https', 'sec-fetch-site':'same-origin'
  })), true,'real Next proxy need not supply forwarded-host')
  assert.equal(sameOriginWebAccountMutation(req(loopback,{origin:'https://ecfc.fans',host:'ecfc.fans','x-forwarded-host':'www.ecfc.fans','x-forwarded-proto':'https'})),false)
  assert.equal(sameOriginWebAccountMutation(req(loopback,{origin:'https://www.ecfc.fans','x-forwarded-host':'www.ecfc.fans','x-forwarded-proto':'https'})),false,'forwarded alias alone is not authority')
  assert.equal(sameOriginWebAccountMutation(req('https://localhost:1/api',{origin:'https://ecfc.fans',host:'ecfc.fans','x-forwarded-proto':'https'})),port==='1')
  assert.equal(sameOriginWebAccountMutation(req('http://localhost:3000/api', {
    origin: 'https://media.ecfc.fans', 'x-forwarded-host': 'media.ecfc.fans', 'x-forwarded-proto': 'https',
  })), false)
})

test('default member renewal remains bounded to the original 90-day proof; opaque browser pointer is not session authority',()=>{
  assert.deepEqual(webAccountRenewalPolicy({}),{memberSeconds:30*day,absoluteSeconds:90*day,renewWithinSeconds:15*day,retentionSeconds:90*day,browserSeconds:400*day})
  assert.equal(webAccountRenewalPolicy({WEB_ACCOUNT_MEMBER_ABSOLUTE_SECONDS:'999999999'}).absoluteSeconds,90*day)
  assert.equal(webAccountRenewalPolicy({WEB_ACCOUNT_MEMBER_SECONDS:'3600',WEB_ACCOUNT_MEMBER_ABSOLUTE_SECONDS:'1800'}).absoluteSeconds,3600)
  assert.equal(webAccountCookieOptions(new Date(now.getTime()+400*day*1000),now).maxAge,400*day)
  assert.throws(()=>webAccountCookieOptions(new Date(now.getTime()+401*day*1000),now),RangeError)
})

test('real Next dev canonical URL may differ from the exact forwarded local host, never another port',()=>{
  const request=req('http://localhost:3010/api/auth/web-accounts',{origin:'http://127.0.0.1:3010',host:'127.0.0.1:3010','x-forwarded-proto':'http','sec-fetch-site':'same-origin'})
  assert.equal(sameOriginWebAccountMutation(request,true),true)
  assert.equal(sameOriginWebAccountMutation(request,false),false)
  assert.equal(sameOriginWebAccountMutation(req('http://localhost:3010/api',{origin:'http://127.0.0.1:3011',host:'127.0.0.1:3010','x-forwarded-proto':'http','sec-fetch-site':'same-origin'}),true),false)
})
