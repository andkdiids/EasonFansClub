import assert from 'node:assert/strict'
import test from 'node:test'
import { webkit } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

test('old iOS missing randomUUID mounts authenticated legacy/enrolled document and still retires stale views', {
  skip: process.env.WEB_ACCOUNT_OLD_IOS_QA !== '1', timeout: 60000,
}, async () => {
  const bundle = await buildFixtureBundle(`
    import { Component } from 'react'
    import { createRoot } from 'react-dom/client'
    import { WebAccountDocumentBoundary } from './components/WebAccountDocumentBoundary'
    class Boundary extends Component {
      state={failed:false}
      static getDerivedStateFromError(){return {failed:true}}
      render(){return this.state.failed?<main>Root error fixture</main>:this.props.children}
    }
    const mode=new URLSearchParams(location.search).get('mode')
    createRoot(document.getElementById('root')).render(<Boundary><WebAccountDocumentBoundary ownerId="synthetic-owner" view={mode==='enrolled'?{containerId:'synthetic-container',generation:'1'}:null} legacyVersion={'a'.repeat(64)}><main>Authenticated fixture</main></WebAccountDocumentBoundary></Boundary>)
  `)
  const browser = await webkit.launch()
  try {
    for (const mode of ['legacy','enrolled']) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
      await context.addInitScript(() => {
        Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true })
      })
      let changed = false
      let heads = 0
      await context.route('https://old-ios.fixture/**', async route => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.pathname === '/api/auth/web-accounts') {
          if (request.method() === 'HEAD') {
            heads++
            const headers = request.headers()
            if (mode === 'legacy') {
              assert.equal(headers['x-ecfc-account-legacy-owner'], 'synthetic-owner')
              assert.equal(headers['x-ecfc-account-legacy-session'], 'a'.repeat(64))
            } else {
              assert.equal(headers['x-ecfc-account-container'], 'synthetic-container')
              assert.equal(headers['x-ecfc-account-generation'], '1')
            }
            return route.fulfill({ status: changed ? 409 : 204 })
          }
          return route.fulfill({ status: 200, json: { ok: true, code: 'UNCHANGED' } })
        }
        if (url.pathname === '/settings/accounts') return route.fulfill({ contentType: 'text/html', body: '<main>Account manager fixture</main>' })
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset=utf-8><div id=root></div>' })
      })
      const page = await context.newPage()
      await page.goto('https://old-ios.fixture/community?mode=' + mode)
      assert.equal(await page.evaluate(() => typeof crypto.randomUUID), 'undefined')
      assert.equal(await page.evaluate(() => typeof crypto.getRandomValues), 'function')
      await page.addScriptTag({ content: bundle.js })
      await page.waitForTimeout(500)
      assert.equal(await page.getByText('Root error fixture').count(), 0, mode + ' must not crash during hydration')
      await page.getByText('Authenticated fixture').waitFor()
      assert.ok(heads >= 1)
      changed = true
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.waitForURL('https://old-ios.fixture/settings/accounts')
      assert.equal(await page.getByText('Account manager fixture').count(), 1)
      assert.equal(await page.getByText('Authenticated fixture').count(), 0)
      await context.close()
    }
  } finally { await browser.close() }
})
