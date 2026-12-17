import assert from 'node:assert/strict'
import {existsSync, readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import test from 'node:test'
import {chromium} from 'playwright'
import {buildFixtureBundle, serveShell} from './fixtures/post-detail-harness'

test('mobile reorders a mixed cloud draft and desktop publishes without regrouping', {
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

    const desktop = await browser.newContext({viewport: { width: 1280, height: 900 }})
    await serveShell(desktop, bundle.css)
    await desktop.route('**/api/posts/draft', route => route.fulfill({json:{draft:{...draft,content:'Desktop continuation test'}}}))
    await desktop.route('**/api/media/post-video/upload?asset=*', route => route.fulfill({json:{state:'READY',durationMs:4000}}))
    await desktop.route('**/api/posts?submission=1', route => route.fulfill({status:404,json:{}}))
    await desktop.route('**/api/posts', route => route.fulfill({status:201,json:{post:{id:'post-fixture'},videoProcessingStatus:'PROCESSING'}}))
    const desktopPage = await desktop.newPage()
    await desktopPage.goto('http://post-qa.test/')
    await desktopPage.addScriptTag({content:bundle.js})
    const form = desktopPage.locator('form[data-composer-ready=true]')
    await form.waitFor()
    assert.equal(await desktopPage.locator('.workflow-media-strip').count(),0)
    const submitted = desktopPage.waitForResponse(res => res.url().endsWith('/api/posts') && res.request().method() === 'POST')
    await form.locator('button[type=submit]').first().click()
    await desktopPage.getByRole('button',{name:'确认发布',exact:true}).click()
    const response = await submitted
    assert.equal(response.status(),201)
    const request = response.request()
    const body = request.postDataJSON()
    assert.equal(request.headers()['x-post-draft-id'],'draft-1')
    assert.equal(request.headers()['x-post-draft-version'],'1')
    assert.deepEqual(body.mediaOrder,{version:1,kinds:'VIV'})
    assert.deepEqual(body.videoAssetIds,[videoA,videoB])
    assert.deepEqual(body.imageUrls,[image])
    await desktop.close()
  } finally { await browser.close() }
})

test('existing post editor preserves retained IDs and retries a stale save without discarding local edits', {
  skip: process.env.COMPOSER_MEDIA_ORDER_BROWSER_QA !== '1', timeout: 60000,
}, async () => {
  const videoA = '11111111-1111-4111-8111-111111111111'
  const videoB = '22222222-2222-4222-8222-222222222222'
  const media = [
    {id:'existing-video-a',url:'/api/media/post-video/'+videoA+'/cover',broken:false},
    {id:'existing-image',url:'/accepted-photo.png',broken:false},
    {id:'existing-video-b',url:'/api/media/post-video/'+videoB+'/cover',broken:false},
  ]
  const attachmentRevision = 'a'.repeat(64)
  const entry = `
    import {createRoot} from 'react-dom/client'
    import {PostEditForm} from './components/PostEditForm'
    createRoot(document.getElementById('root')).render(<PostEditForm postId="existing-post" viewerId="order-test" canEditVideoAttachments
    revision="2026-12-17T12:00:00.000Z" attachmentRevision=${JSON.stringify(attachmentRevision)} detailHref="/posts/existing-post"
    initialTitle="Mixed media edit fixture" initialContent="Initial valid content" initialBoardId="board-1"
    initialMedia={${JSON.stringify(media)}} initialTopics={[]} boards={[{id:'board-1',name:'Portal',slug:'forum'}]} mobileWorkflow />)
  `
  const path=resolve('components/PostEditForm.tsx')
  const source=readFileSync(path,'utf8').replace("process.env.NEXT_PUBLIC_POST_COMPOSER_MEDIA_ORDER === '1'",'true')
  const bundle=await buildFixtureBundle(entry,new Map([[path,source]]))
  const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  const browser=await chromium.launch({...existsSync(edge) ? {executablePath:edge} : {}})
  try {
    const context=await browser.newContext({viewport:{width:390,height:850},hasTouch:true})
    await serveShell(context,bundle.css)
    await context.route('**/api/posts/existing-post',route=>route.fulfill({status:409,json:{code:'POST_ATTACHMENT_CONFLICT',message:'Fixture attachment conflict'}}))
    const page=await context.newPage()
    const open = async()=>{await page.goto('http://post-qa.test/');await page.addScriptTag({content:bundle.js})}
    await open()
    await page.getByRole('button',{name:'前移第 3 项媒体',exact:true}).click()
    const write=page.waitForResponse(res=>res.url().endsWith('/api/posts/existing-post')&&res.request().method()==='PATCH')
    await page.locator('form button[type=submit]').first().click()
    const result=await write
    assert.equal(result.status(),409)
    const body=result.request().postDataJSON()
    assert.deepEqual(body.attachmentOrder,{version:1,revision:attachmentRevision,kinds:'EEE',existingIds:['existing-video-a','existing-video-b','existing-image']})
    assert.deepEqual(body.keepMediaIds,['existing-image'])
    await page.getByText('Fixture attachment conflict').waitFor()
    await page.waitForFunction(()=>Object.keys(localStorage).some(key=>key.includes('existing-post')))
    await open()
    const thumbs=page.locator('.workflow-media-strip .workflow-media-thumb img')
    await thumbs.nth(2).waitFor({state:'attached'})
    assert.deepEqual((await thumbs.evaluateAll(imgs=>imgs.map(img=>img.getAttribute('src')))).map(url=>url?.includes(videoA)?'A':url?.includes(videoB)?'B':'I'),['A','B','I'])
    await context.close()
  } finally {await browser.close()}
})
