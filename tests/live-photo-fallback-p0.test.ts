import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { detectSelectedMedia, LIVE_PHOTO_STATIC_NOTICE, withLivePhotoDeadline } from '../lib/live-photo-browser'
import { first, jpeg, movie, second } from './fixtures/apple-live-photo-media'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

test('the live deadline aborts unresolved reads and cancellation never launches a new operation', async () => {
  let observed: AbortSignal | undefined
  await assert.rejects(withLivePhotoDeadline(signal => {
    observed = signal
    return new Promise(() => {})
  }, undefined, 15), {code:'TIMEOUT'})
  assert.equal(observed?.aborted, true)
  const stop = new AbortController()
  stop.abort()
  await assert.rejects(withLivePhotoDeadline(async () => assert.fail('work ran after abort'), stop.signal), {code:'ABORTED'})
})

test('one inaccessible picker file leaves other photos and a standalone MOV selectable', async () => {
  const unreadable = new File(['x'], 'broken.jpg', {type:'image/jpeg'})
  unreadable.slice = () => Object.assign(new Blob(), { arrayBuffer: async () => { throw new Error('Picker lost file') } })
  const normal = new File([new Uint8Array(jpeg(first))], 'photo.jpg', {type:'image/jpeg'})
  const standalone = new File([new Uint8Array(movie(second, false))], 'clip.mov', {type:'video/quicktime'})
  const result = await detectSelectedMedia([unreadable, normal, standalone])
  assert.equal(result.items[1].kind, 'image')
  assert.equal(result.items[1].notifyMissingVideo, true)
  assert.equal(result.items[2].kind, 'video')
})

const fixture = [
  "import { createRoot } from 'react-dom/client'",
  "import { PostCreateForm } from './components/PostCreateForm'",
  "createRoot(document.getElementById('root')).render(<main className='post-composer-page'><PostCreateForm mobileWorkflow userId='test-user' author={{nickname:'测试作者'}} boards={[{id:'qa-board',name:'测试板块',slug:'forum'}]} initialScheduleNow='2026-12-07T12:00:00.000Z' canScheduleNextDay={false} /></main>)",
].join('\n')

test('actual composer saves and publishes a static URL after live transcode failure and still retains full live media', {
  skip:process.env.PROFILE_QA !== '1', timeout:120_000,
}, async () => {
  const bundle = await buildFixtureBundle(fixture), css = await productionCss()
  const origin = 'http://localhost:19473'
  const failedId = '00000000-46b2-4a43-a609-cf0b347601ea'
  const liveId = 'f60d70fc-46b2-4a43-a609-cf0b347601ea'
  const original = await sharp({create:{width:64,height:48,channels:3,background:'#7e845a'}}).jpeg().toBuffer()
  const appleCover = (track: string) => Buffer.concat([original.subarray(0,2), jpeg(track).subarray(2,-2), original.subarray(2)])
  for (const [engine,width] of [[chromium,390],[webkit,375],[chromium,1280]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({viewport:{width,height:844}})
      await context.addInitScript(() => {
        const send = XMLHttpRequest.prototype.send
        XMLHttpRequest.prototype.send = function(body) {
          const file = body instanceof FormData ? body.get('file') : null
          if (file instanceof File && file.name === 'bad-live.jpg') void file.arrayBuffer().then(bytes => {
            ;(window as Window & { p0StillBytes?: number[] }).p0StillBytes = [...new Uint8Array(bytes)]
          })
          return send.call(this,body)
        }
      })
      await context.route(origin + '/posts/new', route => route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>'+css+'\n'+bundle.css+'</style><div id="root"></div>'}))
      await context.route('**/*.jpg', route => route.fulfill({contentType:'image/jpeg',body:original}))
      await context.route('**/api/media/live-photo/'+liveId+'/cover', route => route.fulfill({contentType:'image/jpeg',body:original}))
      await context.route('**/api/media/post-video/upload**', route => route.fulfill({json:{enabled:true,maxBytes:2_000_000,maxCount:3,maxDurationSeconds:15}}))
      const received: string[] = []
      let cancelled = 0
      let liveAttempts = 0
      await context.route('**/api/media/live-photo', route => {
        const upload = route.request().postDataBuffer()?.toString('latin1') || ''
        const id = upload.includes('bad-live.jpg') ? failedId : liveId
        liveAttempts++
        return route.fulfill({status:202,json:{asset:{id,status:'PROCESSING'}}})
      })
      await context.route('**/api/media/live-photo/'+failedId, route => route.fulfill({json:{asset:{id:failedId,status:'FAILED',errorCode:'LIVE_PHOTO_INVALID_MEDIA'}}}))
      await context.route('**/api/media/live-photo/'+failedId+'/cancel', route => {
        assert.equal(route.request().method(),'POST')
        cancelled++
        return route.fulfill({json:{cancelled:true}})
      })
      await context.route('**/api/media/live-photo/'+liveId, route => route.fulfill({json:{asset:{id:liveId,status:'READY'}}}))
      await context.route('**/api/uploads/content-image', route => {
        const upload = route.request().postDataBuffer() || Buffer.alloc(0)
        const isFallback = upload.toString('latin1').includes('bad-live.jpg')
        const name = isFallback ? 'fallback' : 'normal'
        received.push(name)
        return route.fulfill({json:{url:'https://ecfc.fans/qa-'+name+'.jpg'}})
      })
      let publishPayload: {imageUrls?:string[]} = {}
      let draftPayload: {imageUrls?:string[]} = {}
      await context.route('**/api/posts/draft', route => {
        if (route.request().method() === 'GET') return route.fulfill({json:{draft:null}})
        draftPayload = route.request().postDataJSON()
        return route.fulfill({json:{draft:{...draftPayload,id:'qa-draft',version:1,updatedAt:new Date().toISOString()}}})
      })
      await context.route('**/api/posts', route => {
        publishPayload = route.request().postDataJSON()
        return route.fulfill({json:{post:{id:'qa-post',moderationStatus:'PENDING'}}})
      })
      const page = await context.newPage()
      page.setDefaultTimeout(12_000)
      const pageErrors: string[] = []
      page.on('pageerror',error=>pageErrors.push(error.message))
      await page.goto(origin+'/posts/new')
      await page.addScriptTag({content:bundle.js})
      const input = page.locator('#composer-photos input[type=file]').first()
      await input.waitFor({state:'attached',timeout:4000}).catch(async () => assert.fail(JSON.stringify({pageErrors,body:(await page.locator('body').innerText()).slice(0,800)})))
      await input.setInputFiles([
        {name:'bad-live.jpg',mimeType:'image/jpeg',buffer:appleCover(first)},
        {name:'bad.mov',mimeType:'video/quicktime',buffer:movie(first,false)},
        {name:'normal.jpg',mimeType:'image/jpeg',buffer:original},
        {name:'good-live.jpg',mimeType:'image/jpeg',buffer:appleCover(second)},
        {name:'good.mov',mimeType:'video/quicktime',buffer:movie(second,false)},
      ])
      await page.getByText(LIVE_PHOTO_STATIC_NOTICE,{exact:true}).waitFor()
      if (width < 768) {
        await page.getByRole('button',{name:'下一步',exact:true}).click()
        await page.getByRole('button',{name:'下一步',exact:true}).click()
      }
      await page.getByPlaceholder(width < 768 ? '请输入标题' : '请输入帖子标题').fill('实况自动降级与发布验证')
      await page.locator('[contenteditable="true"]').first().fill('预览和草稿保留原始静态图片，其他实况仍正常。')
      const expected = ['https://ecfc.fans/qa-fallback.jpg','https://ecfc.fans/qa-normal.jpg','[[live-photo:'+liveId+']]']
      await page.waitForFunction((urls) => {
        return Object.keys(localStorage).some(key => {
          const value = localStorage.getItem(key)
          if (!value) return false
          const stored = JSON.parse(value)
          return Array.isArray(stored.imageUrls) && urls.every(url => stored.imageUrls.includes(url))
            || Array.isArray(stored.payload?.imageUrls) && urls.every(url => stored.payload.imageUrls.includes(url))
        })
      }, expected).catch(async () => assert.fail(JSON.stringify({
        expected, draftPayload, uploads:received, liveAttempts, cancelled, pageErrors,
        keys:await page.evaluate(() => Object.keys(localStorage)),
      })))
      const posted = page.waitForResponse(response => response.url().endsWith('/api/posts') && response.request().method()==='POST')
      await page.getByRole('button',{name:/^发布(?:帖子)?$/}).click()
      await page.getByRole('dialog',{name:'确认发布帖子'}).getByRole('button',{name:'确认发布',exact:true}).click()
      await posted
      assert.deepEqual([...publishPayload.imageUrls!].sort(), [...expected].sort())
      assert.equal(cancelled,1)
      assert.equal(liveAttempts,2)
      assert.deepEqual(received.sort(),['fallback','normal'])
      assert.equal(await page.evaluate((bytes) => {
        const actual = (window as Window & { p0StillBytes?: number[] }).p0StillBytes
        return actual?.length === bytes.length && actual.every((byte,index)=>byte===bytes[index])
      }, [...appleCover(first)]), true, 'multipart fallback uses the unchanged original still');
    } finally { await browser.close() }
  }
})
