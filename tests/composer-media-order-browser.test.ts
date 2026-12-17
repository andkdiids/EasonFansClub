import assert from 'node:assert/strict'
import {existsSync, readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import test from 'node:test'
import {chromium} from 'playwright'
import {buildFixtureBundle, serveShell} from './fixtures/post-detail-harness'

test('mobile composer restores and persists mixed draft ordering after reordering', {
  skip: process.env.COMPOSER_MEDIA_ORDER_BROWSER_QA !== '1', timeout: 60000,
}, async () => {
  const entry = `
    import {createRoot} from 'react-dom/client'
    import {PostCreateForm} from './components/PostCreateForm'
    createRoot(document.getElementById('root')).render(<PostCreateForm userId="order-test" cloudDraftId="draft-1"
    boards={[{id:'board-1', name:'Portal',slug:'forum'}]} initialScheduleNow="2026-12-17T12:00:00.000Z"
    canScheduleNextDay={false} mobileWorkflow />)
  `
  const path = resolve('components/PostCreateForm.tsx')
  const override = readFileSync(path, 'utf8').replace("process.env.NEXT_PUBLIC_POST_COMPOSER_MEDIA_ORDER === '1'", 'true')
  const bundle = await buildFixtureBundle(entry, new Map([[path, override]]))
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  const browser = await chromium.launch({...existsSync(edge) ? {executablePath: edge} : {}})
  try {
    const ctx = await browser.newContext({viewport: {width: 390, height: 850}, hasTouch: true})
    await serveShell(ctx, bundle.css)
    const videoA = '11111111-1111-4111-8111-111111111111'
    const videoB = '22222222-2222-4222-8222-222222222222'
    const image = '/accepted-photo.png'
    const draft = {id:'draft-1',version:1,updatedAt:'2026-12-17T12:00:00.000Z',title:'Mixed media fixture',
      content:'',richContent:null,boardId:'board-1',imageUrls:[image],videoAssetIds:[videoA,videoB],mediaOrder:{version:1,kinds:'VIV'}}
    await ctx.route('**/api/posts/draft', async route => {
      if (route.request().method() === 'GET') return route.fulfill({json:{draft}})
      const result = route.request().postDataJSON()
      await route.fulfill({json:{draft:{...draft,...result,id:draft.id,version:2}}})
    })
    const page = await ctx.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({content:bundle.js})
    const thumbnails = page.locator('.workflow-media-strip .workflow-media-thumb img')
    await thumbnails.nth(2).waitFor({state:'attached'})
    const sources = () => thumbnails.evaluateAll(images => images.map(image => image.getAttribute('src')))
    assert.deepEqual((await sources()).map(url => url?.includes(videoA) ? 'A' : url?.includes(videoB) ? 'B' : 'I'), ['A','I','B'])
    const write = page.waitForResponse(res => res.url().endsWith('/api/posts/draft') && res.request().method()==='PUT')
    await page.getByRole('button',{name:'前移第 3 项媒体',exact:true}).click()
    assert.deepEqual((await sources()).map(url => url?.includes(videoA) ? 'A' : url?.includes(videoB) ? 'B' : 'I'), ['A','B','I'])
    const payload = (await write).request().postDataJSON()
    assert.deepEqual(payload.mediaOrder,{version:1,kinds:'VVI'})
    assert.deepEqual(payload.videoAssetIds,[videoA,videoB])
    assert.deepEqual(payload.imageUrls,[image])
    assert.equal(payload.expectedVersion,1)
    await ctx.close()
  } finally { await browser.close() }
})
