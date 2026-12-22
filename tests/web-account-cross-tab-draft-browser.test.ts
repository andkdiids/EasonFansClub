import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

const require = createRequire(import.meta.url)
const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as { build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> }
const source = `
  import { webAccountDocumentDraftGuard as guard } from './lib/web-account-draft-guard';
  import { listenForOtherDocumentDrafts, prepareOtherDocumentDrafts } from './lib/web-account-cross-tab-draft';
  let status = 'clean', saves = 0;
  guard.add({ownerId:'fixture', status:()=>status, fingerprint:()=>status,
    save:async()=>{await new Promise(r=>setTimeout(r,50));saves++;status='clean';return true;},
    discard:()=>{throw Error('remote discard forbidden')}});
  listenForOtherDocumentDrafts('fixture');
  window.fixture={set:(s)=>{status=s},saves:()=>saves,prepare:()=>prepareOtherDocumentDrafts(250,3000)};
`
for (const fallback of [false, true]) {
  test('actual two-tab draft preflight ' + (fallback ? 'storage fallback' : 'BroadcastChannel'), { skip: process.env.WEB_ACCOUNT_BROWSER_QA !== '1', timeout: 30000 }, async () => {
    const result = await esbuild.build({ stdin: { contents: source, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, platform: 'browser', format: 'iife' })
    const browser = await chromium.launch()
    try {
      const context = await browser.newContext()
      if (fallback) await context.addInitScript('Object.defineProperty(window,"BroadcastChannel",{value:undefined,configurable:true})')
      await context.route('https://web-account-draft.fixture/**', route => route.fulfill({ contentType:'text/html', body:'<script>'+result.outputFiles[0].text+'</script>' }))
      const first = await context.newPage()
      const second = await context.newPage()
      await first.goto('https://web-account-draft.fixture/one')
      await second.goto('https://web-account-draft.fixture/two')
      await second.evaluate('window.fixture.set("unsaved")')
      assert.equal(await first.evaluate('window.fixture.prepare()'), true)
      assert.equal(await second.evaluate('window.fixture.saves()'), 1)
      await second.evaluate('window.fixture.set("busy")')
      assert.equal(await first.evaluate('window.fixture.prepare()'), false)
      assert.equal(await second.evaluate('window.fixture.saves()'), 1)
      assert.equal(await first.evaluate('localStorage.length'), 0)
    } finally { await browser.close() }
  })
}
