import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server'
import { GET, HEAD, POST } from '../app/api/auth/web-accounts/route'
import { isWebAccountRuntimeEnabled,isWebAccountSessionSupported } from '../lib/web-account-runtime'

test('multi-account route without session support does not expose a session or return set-cookie even if flag is set', async () => {
  const before = process.env.WEB_MULTI_ACCOUNT_V1
  process.env.WEB_MULTI_ACCOUNT_V1 = '1'
  try {
    const url = 'https://ecfc.fans/api/auth/web-accounts'
    const request = new NextRequest(url, { method: 'POST', body: JSON.stringify({ action: 'establish' }),
      headers: { origin: 'https://ecfc.fans', 'content-type': 'application/json' } })
    const probe = await HEAD(new NextRequest(url, { method: 'HEAD' }))
    assert.equal(probe.status, 404)
    assert.equal(probe.headers.get('set-cookie'), null)
    assert.match(probe.headers.get('cache-control') ?? '', /no-store/)
    for (const response of [await GET(new NextRequest(url)), await POST(request)]) {
      assert.equal(response.status, 404)
      assert.deepEqual(await response.json(), { ok: false, code: 'DISABLED' })
      assert.equal(response.headers.get('set-cookie'), null)
      assert.match(response.headers.get('cache-control') ?? '', /no-store/)
    }
  } finally {
    if (before === undefined) delete process.env.WEB_MULTI_ACCOUNT_V1
    else process.env.WEB_MULTI_ACCOUNT_V1 = before
  }
})

test('account settings page is unavailable when enrollment is set but session support has not been enabled', async () => {
  const before = process.env.WEB_MULTI_ACCOUNT_V1
  process.env.WEB_MULTI_ACCOUNT_V1 = '1'
  try {
    const { default: AccountSettingsPage } = await import('../app/settings/accounts/page')
    await assert.rejects(AccountSettingsPage(), (err: unknown) => Boolean(
      err && typeof err === 'object' && 'digest' in err && err.digest === 'NEXT_HTTP_ERROR_FALLBACK;404'
    ))
  } finally {
    if (before === undefined) delete process.env.WEB_MULTI_ACCOUNT_V1
    else process.env.WEB_MULTI_ACCOUNT_V1 = before
  }
})

test('existing session transport remains enabled during an enrollment pause',()=>{
  const support=process.env.WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1,enrollment=process.env.WEB_MULTI_ACCOUNT_V1
  try{
    process.env.WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1='0'
    process.env.WEB_MULTI_ACCOUNT_V1='1'
    assert.equal(isWebAccountSessionSupported(),false)
    assert.equal(isWebAccountRuntimeEnabled(),false)
    process.env.WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1='1'
    process.env.WEB_MULTI_ACCOUNT_V1='0'
    assert.equal(isWebAccountSessionSupported(),true)
    assert.equal(isWebAccountRuntimeEnabled(),false)
    process.env.WEB_MULTI_ACCOUNT_V1='1'
    assert.equal(isWebAccountRuntimeEnabled(),true)
  }finally{
    if(support===undefined)delete process.env.WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1;else process.env.WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1=support
    if(enrollment===undefined)delete process.env.WEB_MULTI_ACCOUNT_V1;else process.env.WEB_MULTI_ACCOUNT_V1=enrollment
  }
})
