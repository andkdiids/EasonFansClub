import assert from 'node:assert/strict'
import { execFile as rawExec } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'
import { first, jpeg, movie } from './fixtures/apple-live-photo-media'
import sharp from 'sharp'
import { detectVideoContainer, parseMp4DurationMs } from '../lib/live-photo-probe'

const execFile = promisify(rawExec)
const fixture = [
  "import { createRoot } from 'react-dom/client'",
  "import { PostCreateForm } from './components/PostCreateForm'",
  "createRoot(document.getElementById('root')).render(<PostCreateForm userId='test-user' author={{nickname:'Media test'}} boards={[{id:'qa-board',name:'Qa Board',slug:'forum'}]} initialScheduleNow='2026-12-07T12:00:00.000Z' canScheduleNextDay={false} />)",
].join('\n')
const assetId = 'f60d70fc-46b2-4a43-a609-cf0b347601ea'

test('the real composer opens one chooser, respects limits, and ignores a removed late upload', {
  skip: process.env.PROFILE_QA !== '1', timeout: 100_000,
}, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'ecfc-composer-picker-'))
  try {
    const clips: Buffer[] = []
    for (const seconds of [4, 16]) {
      const target = join(temp, 'clip-' + seconds + '.mp4')
      await execFile(ffmpeg.path, ['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=12','-t',String(seconds),'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',target], {timeout:10_000})
      const clip = await readFile(target)
      assert.equal(detectVideoContainer(clip.subarray(0,64)),'mp4')
      assert.equal(parseMp4DurationMs(clip),seconds*1000,'fixture must be the real MP4 duration')
      clips.push(clip)
    }
    const bundle = await buildFixtureBundle(fixture)
    for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
      const browser = await engine.launch()
      try {
        const context = await browser.newContext({viewport: {width, height:740}})
        let reserves = 0
        let policyReads = 0
        let publishes = 0
        let releaseReservation: (() => void) | undefined
        const releaseEnteredReservation = () => { const release=releaseReservation; releaseReservation=undefined; release?.() }
        await context.route('http://localhost:19473/posts/new', route => route.fulfill({contentType:'text/html',
          body: '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' + bundle.css + '</style><div id="root"></div>'}))
        await context.route('**/api/posts/draft', route => route.fulfill({json:{draft:null}}))
        await context.route('**/api/posts', route => { publishes++; return route.fulfill({status:500}) })
        await context.route('**/api/media/post-video/upload**', async route => {
          if (route.request().method() === 'GET') {
            policyReads++
            return route.fulfill({json:{enabled:true,maxBytes:2_000_000,maxCount:3,maxDurationSeconds:15}})
          }
          const body = route.request().postDataJSON()
          if (body.action !== 'reserve') return route.fulfill({status:422})
          reserves++
          await new Promise<void>(resolve => {releaseReservation = resolve})
          await route.fulfill({json:{id:assetId,state:'READY'}}).catch(() => {})
        })
        const page = await context.newPage()
        // Observe the genuine chooser change before React resets the file input.
        await page.addInitScript(() => {
          const scope = window as Window & {__composerPickerChanges?: {size:number;mime:string}[]}
          scope.__composerPickerChanges = []
          document.addEventListener('change', event => {
            const input = event.target
            if (!(input instanceof HTMLInputElement) || input.type !== 'file' || input.accept !== 'image/*,video/*') return
            const file = input.files?.[0]
            if (file) scope.__composerPickerChanges!.push({size:file.size,mime:file.type})
          }, true)
        })
        const pageErrors:string[] = []
        page.on('pageerror',error => { if (pageErrors.length < 8) pageErrors.push(error.name) })
        await page.goto('http://localhost:19473/posts/new')
        await page.addScriptTag({content:bundle.js})
        const button = page.getByRole('button',{name:'图片/视频',exact:true})
        const readChanges = () => page.evaluate(() => (window as Window & {__composerPickerChanges?: {size:number;mime:string}[]}).__composerPickerChanges ?? [])
        const diagnostic = async (phase:string) => {
          const dom = await page.evaluate(() => {
            const states = Array.from(document.querySelectorAll('[role="status"],[role="alert"]'), node => node.textContent ?? '')
            const known = {reading:'正在读取视频',trim:'请选择裁剪片段',unreadable:'浏览器无法读取这个视频',unreadableSelection:'无法读取所选文件的媒体信息',unsupported:'所选文件不是可用的图片',videoUnavailable:'暂不支持直接上传视频',size:'视频大小超过上传限制',limit:'已达视频数量上限',dropped:'正在读取拖入的图片'}
            return {ready:document.querySelector('form[data-composer-ready]')?.getAttribute('data-composer-ready'),pickerDisabled:document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*,video/*"]')?.disabled,states:Object.entries(known).filter(([,label])=>states.some(value=>value.includes(label))).map(([code])=>code),statusNodes:states.length,videos:Array.from(document.querySelectorAll('video')).slice(0,4).map(node=>({ready:node.readyState,network:node.networkState,error:node.error?.code??null}))}
          }).catch(()=>null)
          console.log('COMPOSER_PICKER_DIAGNOSTIC',JSON.stringify({engine:engine.name(),width,phase,policyReads,reserves,publishes,changes:await readChanges().catch(()=>[]),pageErrors,dom}))
        }
        const choose = async (index:number) => {
          try {
            await page.locator('form[data-composer-ready="true"]').waitFor()
            const before = (await readChanges()).length
            const pending = page.waitForEvent('filechooser')
            await button.click()
            const chooser = await pending
            assert.ok(chooser.isMultiple())
            const accept = await chooser.element().getAttribute('accept')
            assert.match(accept??'',/image/)
            assert.equal(accept,'image/*,video/*')
            assert.equal(await chooser.element().isDisabled(),false)
            await chooser.setFiles({name:'fixture.mp4',mimeType:'video/mp4',buffer:clips[index]})
            await page.waitForFunction(count => ((window as Window & {__composerPickerChanges?:unknown[]}).__composerPickerChanges?.length??0)>count,before)
            const changes = await readChanges()
            assert.equal(changes.length,before+1,'each choice, including the same MP4 again, emits one actual change')
            assert.deepEqual(changes.at(-1),{size:clips[index].length,mime:'video/mp4'})
          } catch(error) { await diagnostic('choose-'+index); throw error }
        }
        const waitForCrop = async (phase:string,dialog=page.getByRole('dialog',{name:'裁剪视频'})) => {
          try { await dialog.waitFor() } catch(error) { await diagnostic(phase); throw error }
        }
        await page.locator('form[data-composer-ready="true"]').waitFor()
        const title = page.getByPlaceholder('请输入帖子标题')
        await title.fill('测试需保留标题')
        await choose(0)
        // #595 requires a cover/trim confirmation even for an in-limit source.
        // Confirm the default server-generated cover without altering its trim.
        const shortDialog=page.getByRole('dialog',{name:'\u88c1\u526a\u89c6\u9891'})
        await waitForCrop('short-crop',shortDialog)
        assert.equal(reserves,0)
        assert.equal(await shortDialog.getByRole('checkbox',{name:'\u81ea\u9009\u89c6\u9891\u5c01\u9762'}).isChecked(),false)
        await shortDialog.getByRole('button',{name:'\u786e\u5b9a',exact:true}).click()
        await shortDialog.waitFor({state:'detached'})
        await page.getByText('正在上传 · 0%', {exact:true}).waitFor()
        assert.equal(await page.getByRole('dialog',{name:'裁剪视频'}).count(),0)
        await page.waitForFunction(() => document.querySelector('progress')?.getAttribute('aria-label') === '视频上传进度')
        const reserveDeadline = Date.now()+5000
        while ((Number(reserves)!==1||!releaseReservation)&&Date.now()<reserveDeadline) await new Promise(resolve=>setTimeout(resolve,25))
        if (Number(reserves)!==1||!releaseReservation) await diagnostic('first-reserve-not-entered')
        assert.equal(Number(reserves),1)
        assert.ok(Boolean(releaseReservation))
        await page.getByRole('button',{name:'移除视频',exact:true}).click()
        releaseEnteredReservation()
        await page.getByRole('button',{name:'移除视频',exact:true}).waitFor({state:'detached'})
        assert.equal(await title.inputValue(),'测试需保留标题')
        assert.equal(await page.locator('video[src*="/api/media"]').count(),0)
        await choose(1)
        const dialog = page.getByRole('dialog',{name:'裁剪视频'})
        await waitForCrop('long-first-crop',dialog)
        assert.match(await dialog.innerText(),/最长15秒/)
        await dialog.getByRole('button',{name:'取消',exact:true}).click()
        await dialog.waitFor({state:'detached'})
        await page.getByRole('button',{name:'移除视频',exact:true}).waitFor({state:'detached'})
        await choose(1)
        await waitForCrop('long-same-file-after-cancel',dialog)
        const before = reserves
        await dialog.getByRole('button',{name:'确定',exact:true}).click()
        await dialog.waitFor({state:'detached'})
        await page.getByText('正在上传 · 0%', {exact:true}).waitFor()
        // The old inline flow emitted no reserve until a second “上传片段” click.
        const expiry = Date.now() + 5000
        while (Date.now() < expiry && reserves === before) await new Promise(resolve => setTimeout(resolve, 25))
        assert.equal(reserves,before + 1)
        assert.equal(publishes,0)
        await page.getByRole('button',{name:'移除视频',exact:true}).click()
        releaseEnteredReservation()
        await context.close()
      } finally { await browser.close() }
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('durable upload returns to forum before video processing completes', {
  skip: process.env.PROFILE_QA !== '1', timeout: 80_000,
}, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'ecfc-v3-publish-'))
  try {
    const file = join(temp, 'clip.mp4')
    await execFile(ffmpeg.path, ['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=12','-t','4',
      '-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',file], {timeout:10_000})
    const coverFile = join(temp, 'cover.mp4')
    await execFile(ffmpeg.path, ['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=12','-t','4',
      '-c:v','libvpx-vp9','-pix_fmt','yuv420p','-movflags','+faststart',coverFile], {timeout:10_000})
    const mp4 = await readFile(file)
    const coverMp4 = await readFile(coverFile)
    const webmFile=join(temp,'cover.webm')
    await execFile(ffmpeg.path,['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=12','-t','4',
      '-c:v','libvpx','-pix_fmt','yuv420p',webmFile],{timeout:10_000})
    const coverWebm=await readFile(webmFile)
    const bundle = await buildFixtureBundle(fixture)
    // Preserve both original MP4 cases; use a decodable VP9 MP4 fixture for the
    // explicit cover selection, independently of proprietary H264 codecs.
    for (const [engine, width, clip, mimeType, filename, coverTime] of [
      [chromium,1280,mp4,'video/mp4','sample.mp4',null],
      [webkit,390,mp4,'video/mp4','sample.mp4',null],
      [chromium,1280,coverMp4,'video/mp4','cover.mp4',1200],
      [chromium,1280,coverWebm,'video/webm','cover.webm',1200],
    ] as const) {
      const browser = await engine.launch()
      try {
        const origin = 'http://localhost:19473'
        const cos = 'https://fixture-1234567890.cos.ap-test.myqcloud.com/clip'
        const context = await browser.newContext({viewport:{width, height:740}})
        await context.addInitScript(() => {
          const nativeSend = XMLHttpRequest.prototype.send
          XMLHttpRequest.prototype.send = function(body) {
            if (body instanceof Blob) {
              ;(window as Window & {videoUploadHash?: Promise<string>}).videoUploadHash = body.arrayBuffer()
                .then(bytes => crypto.subtle.digest('SHA-256', bytes))
                .then(digest => Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(''))
            }
            return nativeSend.call(this, body)
          }
        })
        await context.route(origin + '/posts/new', route => route.fulfill({contentType:'text/html',
          body:'<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' + bundle.css + '</style><div id="root"></div>'}))
        await context.route('**/api/posts/draft', route => route.fulfill({json:{draft:null}}))
        let uploaded = false
        let posts = 0
        let receiptReleased = false
        let finishUpload!: () => void
        let finishPost!: () => void
        const durable = new Promise<void>(resolve => { finishUpload = resolve })
        const receipt = new Promise<void>(resolve => { finishPost = resolve })
        await context.route(cos, route => {
          const headers = {'access-control-allow-origin':origin, 'access-control-allow-methods':'OPTIONS, PUT',
            'access-control-allow-headers':route.request().headers()['access-control-request-headers'] || '*'}
          if (route.request().method() === 'OPTIONS') return route.fulfill({status:204, headers})
          assert.equal(route.request().method(), 'PUT')
          // WebKit's intercepted channel may omit the Blob body even though the browser sent it.
          const intercepted = route.request().postDataBuffer()
          if (intercepted) assert.equal(createHash('sha256').update(intercepted).digest('hex'), createHash('sha256').update(clip).digest('hex'))
          uploaded = true
          return route.fulfill({status:200, headers})
        })
        await context.route('**/api/media/post-video/upload**', async route => {
          if (route.request().method() === 'GET') return route.fulfill({json:route.request().url().includes('?asset=')
            ? {id:assetId,state:'QUEUED'} : {enabled:true,maxBytes:2_000_000,maxCount:3,maxDurationSeconds:15}})
          const body = route.request().postDataJSON()
          if (body.action === 'reserve') return route.fulfill({json:{id:assetId,state:'UPLOADING',partBytes:clip.length,partCount:1}})
          if (body.action === 'parts') return route.fulfill({json:{parts:[{number:1,method:'PUT',url:cos,bytes:clip.length}]}})
          assert.equal(body.action, 'complete')
          assert.equal(body.startMs,null)
          assert.equal(body.endMs,null)
          assert.equal(body.coverTimeMs,coverTime)
          assert.equal(uploaded, true)
          await durable
          return route.fulfill({json:{state:'QUEUED'}})
        })
        await context.route('**/api/posts', async route => {
          assert.equal(route.request().method(), 'POST')
          assert.equal(uploaded, true)
          assert.deepEqual(route.request().postDataJSON().videoAssetIds,[assetId])
          assert.ok(route.request().headers()['x-post-create-key'])
          posts++
          await receipt
          receiptReleased = true
          return route.fulfill({status:202,json:{post:{id:'qa-video-post'},videoProcessingStatus:'PROCESSING'}})
        })
        const page = await context.newPage()
        await page.goto(origin + '/posts/new')
        await page.addScriptTag({content:bundle.js})
        await page.getByPlaceholder('请输入帖子标题').fill('异步发布真实视频')
        await page.locator('[contenteditable="true"]').first().fill('视频提交后无需等待转码。')
        const chosen = page.waitForEvent('filechooser')
        await page.getByRole('button',{name:'图片/视频',exact:true}).click()
        await (await chosen).setFiles({name:filename,mimeType,buffer:clip})
        const coverDialog=page.getByRole('dialog',{name:'\u88c1\u526a\u89c6\u9891'})
        await coverDialog.waitFor()
        const chooseCover=coverDialog.getByRole('checkbox',{name:'\u81ea\u9009\u89c6\u9891\u5c01\u9762'})
        assert.equal(await chooseCover.isChecked(),false)
        if(coverTime!==null){
          await chooseCover.check()
          await coverDialog.getByRole('slider',{name:'\u5c01\u9762\u65f6\u95f4'}).fill(String(coverTime))
        }
        const completing = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/media/post-video/upload')
          && req.postDataJSON().action === 'complete')
        await coverDialog.getByRole('button',{name:'\u786e\u5b9a',exact:true}).click()
        await coverDialog.waitFor({state:'detached'})
        await completing
        const digest = await page.evaluate(() => (window as Window & {videoUploadHash?:Promise<string>}).videoUploadHash)
        assert.equal(digest, createHash('sha256').update(clip).digest('hex'))
        await page.getByRole('button',{name:'发布',exact:true}).click()
        await page.getByRole('button',{name:'确认发布',exact:true}).click()
        assert.equal(posts, 0)
        assert.equal(new URL(page.url()).pathname,'/posts/new')
        const initialSubmit = page.waitForRequest(req => req.method() === 'POST' && req.url() === origin + '/api/posts')
        finishUpload()
        await initialSubmit
        assert.equal(new URL(page.url()).pathname,'/posts/new')
        assert.equal(receiptReleased,false)
        finishPost()
        await page.waitForURL(origin + '/forum')
        assert.equal(await page.evaluate(() => sessionStorage.getItem('forum-video-submission:test-user')),'PROCESSING')
        assert.equal(posts,1)
        await context.close()
      } finally { await browser.close() }
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})

test('review center keeps the MP4 unloaded until requested and plays the real protected-preview fixture', {
  skip: process.env.PROFILE_QA !== '1', timeout: 90_000,
}, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'ecfc-review-video-'))
  const file = join(temp, 'review.mp4')
  try {
    await execFile(ffmpeg.path, ['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=12','-t','4',
      '-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',file], {timeout:10_000})
    const clip = await readFile(file)
    const bundle = await buildFixtureBundle([
      "import { createRoot } from 'react-dom/client'",
      "import { ReviewCenter } from './app/admin/review/ReviewCenter'",
      "createRoot(document.getElementById('root')).render(<ReviewCenter initialType='post' />)",
    ].join('\n'))
    const mediaPath = '/api/media/post-video/' + assetId
    const cover = mediaPath + '/cover'
    const video = mediaPath + '/video'
    let requests = 0
    const server = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname
      if (path === '/admin/review') {
        res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'})
        return res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root"></div>')
      }
      if (path === '/api/admin/review') {
        res.writeHead(200, {'Content-Type':'application/json','Cache-Control':'no-store'})
        return res.end(JSON.stringify({items:[{
          id:'r1',sourceType:'POST',sourceId:'p1',title:'待审视频夹具',status:'PENDING',publicationStatus:'WAITING_REVIEW',
          author:{name:'测试作者',uid:123},actions:{approve:true,reject:true}, summary:'内容摘要',body:'完整正文示例',
          media:[{id:'m1',src:cover,alt:'视频封面',video:{videoUrl:video,durationMs:4000}}],
        }],page:1,hasMore:false,total:1}))
      }
      if (path === cover) {
        res.writeHead(200, {'Content-Type':'image/svg+xml'})
        return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#1267a9"/></svg>')
      }
      if (path === video) {
        requests++
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
        const start = range ? Number(range[1]) : 0
        const end = range?.[2] ? Math.min(Number(range[2]),clip.length-1) : clip.length-1
        if (start > end) {res.writeHead(416,{'Content-Range':'bytes */'+clip.length});return res.end()}
        const body = clip.subarray(start,end+1)
        const headers: Record<string,string|number> = {'Content-Type':'video/mp4','Accept-Ranges':'bytes',
          'Content-Length':body.length,'Cache-Control':'no-store'}
        if (range) headers['Content-Range'] = 'bytes '+start+'-'+end+'/'+clip.length
        res.writeHead(range ? 206 : 200, headers)
        return res.end(req.method==='HEAD' ? undefined : body)
      }
      res.writeHead(404)
      return res.end()
    })
    await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
    try {
      const address = server.address()
      assert.ok(address && typeof address!=='string')
      const root = 'http://127.0.0.1:'+address.port
      for (const [engine, width] of [[chromium,1280],[webkit,390]] as const) {
        const browser = await engine.launch()
        try {
          const page = await browser.newPage({viewport:{width,height:740}})
          page.setDefaultTimeout(12_000)
          const before = requests
          await page.goto(root+'/admin/review')
          await page.addScriptTag({content:bundle.js})
          const open = page.getByRole('button',{name:/预览视频 1 · 4\.0 秒/})
          await open.waitFor()
          assert.equal(await page.locator('video').count(),0)
          assert.equal(requests,before)
          await open.click()
          const player = page.locator('video[aria-label="审核视频"]')
          await player.waitFor()
          assert.equal(await player.getAttribute('poster'),cover)
          assert.equal(await player.getAttribute('preload'),'none')
          await player.evaluate(async element => {
            if (!(element instanceof HTMLVideoElement)) throw new Error("Expected the native video player")
            element.muted = true
            await element.play()
          })
          await page.waitForFunction(() => {
            const node = document.querySelector<HTMLVideoElement>('video[aria-label="审核视频"]')
            return Boolean(node && node.videoWidth===160 && node.currentTime>0.1 && Math.abs(node.duration-4)<0.15)
          })
          assert.ok(requests>before)
          await player.evaluate(element=>{if (!(element instanceof HTMLVideoElement)) throw new Error("Expected the native video player");element.pause();element.currentTime=2})
          await page.waitForFunction(() => {
            const node = document.querySelector<HTMLVideoElement>('video[aria-label="审核视频"]')
            return Boolean(node && !node.seeking && Math.abs(node.currentTime-2)<0.15)
          })
          await page.getByRole('button',{name:/关闭视频/}).click()
          await player.waitFor({state:'detached'})
        } finally { await browser.close() }
      }
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()))
    }
  } finally { await unlink(file).catch(()=>{}); await rmdir(temp) }
})

test('held video editor preserves text on stale save and sends only allowed fields', {
  skip: process.env.PROFILE_QA !== '1', timeout: 80_000,
}, async () => {
  const revision = '2026-12-14T04:00:00.000Z'
  const bundle = await buildFixtureBundle([
    "import { createRoot } from 'react-dom/client'",
    "import { PostVideoSubmissionPanel } from './components/posts/PostVideoSubmissionPanel'",
    "const owner = !location.search.includes('reader')",
    "createRoot(document.getElementById('root')).render(<PostVideoSubmissionPanel postId='qa-held' title='测试标题' initialState='PROCESSING' canManage={owner} editInitial={owner ? {revision:'2026-12-14T04:00:00.000Z', content:'原来的测试正文', richContent:null} : null} />)",
  ].join('\n'))
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({viewport: {width, height: 844}})
      const writes: Record<string, unknown>[] = []
      await context.route('http://localhost:19473/posts/qa-held*', route => route.fulfill({contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><div id="root"></div>'}))
      await context.route('**/api/posts/qa-held/video-submission', route =>
        route.fulfill({json: {state: 'PROCESSING', assets: []}}))
      await context.route('**/api/posts/qa-held', route => {
        assert.equal(route.request().method(), 'PATCH')
        writes.push(route.request().postDataJSON())
        return writes.length === 1 ? route.fulfill({status: 409, json: {message: '帖子已变化，请先复制未保存的内容，再刷新重试。'}})
          : route.fulfill({json: {message: '已保存帖子内容。'}})
      })
      const page = await context.newPage()
      await page.goto('http://localhost:19473/posts/qa-held?reader')
      await page.addScriptTag({content: bundle.js})
      await page.getByRole('heading', {name: '测试标题'}).waitFor()
      assert.equal(await page.getByRole('button', {name: '编辑帖子内容'}).count(), 0)
      await page.goto('http://localhost:19473/posts/qa-held')
      await page.addScriptTag({content: bundle.js})
      await page.getByRole('button', {name: '编辑帖子内容'}).click()
      const input = page.getByRole('textbox', {name: '标题'})
      await input.fill('刚修改的标题')
      const rich = page.locator('[contenteditable="true"]')
      await rich.fill('刚修改的测试正文')
      await page.getByRole('button', {name: '保存', exact: true}).click()
      await page.getByRole('alert').getByText('帖子已变化，请先复制未保存的内容，再刷新重试。').waitFor()
      assert.equal(await input.inputValue(), '刚修改的标题')
      assert.equal(await rich.innerText(), '刚修改的测试正文')
      assert.deepEqual(Object.keys(writes[0]).sort(), ['content', 'revision', 'richContent', 'title', 'videoHeldEdit'])
      assert.equal(writes[0].videoHeldEdit, true)
      assert.equal(writes[0].revision, revision)
      assert.equal(writes[0].title, '刚修改的标题')
      assert.equal(writes[0].content, '刚修改的测试正文')
      assert.ok(writes[0].richContent)
      await page.getByRole('button', {name: '保存', exact: true}).click()
      await page.getByRole('button', {name: '编辑帖子内容'}).waitFor()
      assert.equal(writes.length, 2)
      assert.deepEqual(writes[0], writes[1])
    } finally { await browser.close() }
  }
})

test('create and edit directly choose media; confirmed static-only Live falls back without a source chooser', {
  skip: process.env.PROFILE_QA !== '1', timeout: 120_000,
}, async () => {
  const image = await sharp({create:{width:64,height:48,channels:3,background:'#6a9485'}}).jpeg().toBuffer()
  const knownStill = Buffer.concat([image.subarray(0,2), jpeg(first).subarray(2,-2), image.subarray(2)])
  const bundle = await buildFixtureBundle([
    "import { createRoot } from 'react-dom/client'",
    "import { PostCreateForm } from './components/PostCreateForm'",
    "import { PostEditForm } from './components/PostEditForm'",
    "const boards=[{id:'qa-board',name:'测试板块',slug:'forum'}]",
    "const owner=location.search!=='?restricted'",
    "createRoot(document.getElementById('root')).render(location.pathname.endsWith('/edit') ? <PostEditForm postId='qa-edit' viewerId='test-user' canEditVideoAttachments={owner} revision='2026-12-14T04:00:00.000Z' detailHref='/posts/qa-edit' initialTitle='原来的帖子' initialContent='正文' initialBoardId='qa-board' boards={boards} initialMedia={owner ? [] : [{id:'retained',url:'/api/media/post-video/f60d70fc-46b2-4a43-a609-cf0b347601ea/cover',broken:false}]} initialTopics={[]} /> : <PostCreateForm userId='test-user' author={{nickname:'Media test'}} boards={boards} initialScheduleNow='2026-12-07T12:00:00.000Z' canScheduleNextDay={false} />)",
  ].join('\n'))
  for (const [engine, width] of [[chromium,1280],[webkit,390]] as const) {
    const browser = await engine.launch()
    try {
      for (const routePath of ['/posts/new','/posts/qa-edit/edit','/posts/qa-edit/edit?restricted']) {
        const page = await browser.newPage({viewport:{width,height:844}})
        page.setDefaultTimeout(12_000)
        try {
          const origin = 'http://localhost:19473'
          const restricted = routePath.includes('restricted')
          let images = 0, live = 0, diagnosticRequests = 0, reserves = 0
          await page.route(origin + routePath, route => route.fulfill({contentType:'text/html',
            body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' + bundle.css + '</style><div id="root"></div>'}))
          await page.route('**/api/posts/draft', route => route.fulfill({json:{draft:null}}))
          await page.route('**/api/uploads/content-image', route =>
            route.fulfill({json:{url:origin+'/upload-'+(++images)+'.jpg'}}))
          await page.route('**/upload-*.jpg', route => route.fulfill({contentType:'image/jpeg',body:image}))
          await page.route('**/api/media/live-photo', route => {
            if (route.request().method() === 'GET') {
              diagnosticRequests++
              return route.fulfill({json:{canManage:true}})
            }
            const data = route.request().postDataBuffer()?.toString('latin1')
            if (data) {
              assert.match(data,/filename="original\.jpg"/)
              assert.match(data,/filename="paired\.mov"/)
              assert.match(data,/name="manual"\r\n\r\n0\r\n/)
            }
            live++
            return route.fulfill({status:202,json:{asset:{id:assetId,status:'PROCESSING'}}})
          })
          await page.route('**/api/media/live-photo/'+assetId, route => route.fulfill({json:{asset:{id:assetId,status:'READY'}}}))
          await page.route('**/api/media/live-photo/'+assetId+'/cover', route => route.fulfill({contentType:'image/jpeg',body:image}))
          await page.route('**/api/media/post-video/upload**', route => {
            if (route.request().method() !== 'GET') reserves++
            return route.fulfill({json:{enabled:true,maxCount:3,maxDurationSeconds:15,maxBytes:2_000_000}})
          })
          await page.goto(origin+routePath)
          await page.addScriptTag({content:bundle.js})
          const choose = async (files: {name:string;mimeType:string;buffer:Buffer}[]) => {
            const pending = page.waitForEvent('filechooser')
            await page.getByRole('button',{name:restricted ? /^图片(?: [0-9]+)?$/ : /^图片\/视频(?: [0-9]+)?$/}).click()
            const chooser = await pending
            assert.equal(chooser.isMultiple(),true)
            assert.equal(await chooser.element().getAttribute('capture'),null)
            assert.equal(await chooser.element().getAttribute('accept'),restricted ? 'image/*' : 'image/*,video/*')
            await chooser.setFiles(files)
          }
          await choose([{name:'Screenshot.jpg',mimeType:'image/jpeg',buffer:image}])
          await page.getByAltText('已上传内容，拖拽可调整顺序').first().waitFor()
          assert.equal(await page.getByText('未能讀取實況效果，已自動轉為普通圖片。',{exact:true}).count(),0)
          await choose([
            {name:'stripped.jpg',mimeType:'image/jpeg',buffer:knownStill},
            {name:'original.jpg',mimeType:'image/jpeg',buffer:knownStill},
          ])
          await page.getByAltText('已上传内容，拖拽可调整顺序').nth(2).waitFor()
          await page.getByText('未能讀取實況效果，已自動轉為普通圖片。',{exact:true}).waitFor()
          assert.equal(await page.getByText('未能讀取實況效果，已自動轉為普通圖片。',{exact:true}).count(),1)
          assert.equal(live,0)
          await choose([
            {name:'original.jpg',mimeType:'image/jpeg',buffer:knownStill},
            {name:'paired.mov',mimeType:'video/quicktime',buffer:movie(first,false)},
          ])
          const liveCover = page.getByAltText('已上传实况照片，点击 LIVE 可预览')
          await liveCover.waitFor()
          await liveCover.evaluate(async (element) => { await (element as HTMLImageElement).decode() })
          assert.equal(await liveCover.evaluate(element => (element as HTMLImageElement).naturalWidth),64)
          assert.equal(live,1)
          assert.equal(reserves,0,'the paired clip is not a second standalone video')
          assert.equal(diagnosticRequests,0)
          assert.equal(await page.getByText(/添加实况照片|等待选择实况来源|补选动态视频|作为普通图片上传|复制诊断信息|复制全部诊断信息/).count(),0)
          if (restricted) {
            assert.equal(await page.getByLabel('帖子原视频').count(),1)
            assert.equal(await page.getByRole('button',{name:'移除原视频'}).count(),0)
          }
        } finally {await page.close()}
      }
    } finally {await browser.close()}
  }
})
