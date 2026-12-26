import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { chromium } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

test('mobile video stage has one preview and retries the real selected file in place', {
  skip: process.env.COMPOSER_MEDIA_V3_QA !== '1', timeout: 110_000,
}, async () => {
  const clip = execFileSync(ffmpeg.path, ['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=12','-t','4',
    '-c:v','libx264','-pix_fmt','yuv420p','-movflags','+frag_keyframe+empty_moov','-f','mp4','pipe:1'], {timeout:10_000})
  const bundle = await buildFixtureBundle([
    "import {createRoot} from 'react-dom/client'",
    "import {PostCreateForm} from './components/PostCreateForm'",
    "createRoot(document.getElementById('root')).render(<PostCreateForm mobileWorkflow userId='qa-video' boards={[{id:'board',name:'论坛',slug:'forum'}]} initialScheduleNow='2026-12-17T08:00:00.000Z' canScheduleNextDay={false}/>)",
  ].join('\n'))
  const css = await productionCss() + '\n' + bundle.css.replace(/:global\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, '$1')
  const origin = 'http://localhost:19473'
  const asset = 'f60d70fc-46b2-4a43-a609-cf0b347601ea'
  const failedAsset = 'd5a5c89b-0069-4d91-a259-a52344d3778d'
  const replacement = 'd5a5c89b-0069-4d91-a259-a52344d3778e'
  const cos = 'https://fixture-1234567890.cos.ap-test.myqcloud.com/clip'
  const browser = await chromium.launch()
  try {
    for (const [width, dark] of [[320,false],[390,true],[1280,false]] as const) {
      const context = await browser.newContext({viewport:{width,height:780}, colorScheme: dark ? 'dark' : 'light'})
      try {
        let reserves = 0, sent = 0
        let release = () => {}
        const gate = new Promise<void>(resolve => { release = resolve })
        await context.route(origin + '/posts/new', route => route.fulfill({contentType:'text/html',
          body:'<!doctype html><html' + (dark ? ' class="dark" data-theme="dark"' : '') + '><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' + css + '</style><div id="root"></div></html>'}))
        await context.route('**/api/posts/draft', route=>route.fulfill({json:{draft:null}}))
        await context.route('**/api/media/post-video/' + asset + '/video', route=>route.fulfill({contentType:'video/mp4',body:clip}))
        await context.route(cos, route => {
          const headers = {'access-control-allow-origin':origin,'access-control-allow-methods':'OPTIONS, PUT',
            'access-control-allow-headers':route.request().headers()['access-control-request-headers'] || '*'}
          if (route.request().method() === 'OPTIONS') return route.fulfill({status:204,headers})
          sent++
          assert.deepEqual(route.request().postDataBuffer(), clip)
          return route.fulfill({status:200,headers})
        })
        await context.route('**/api/media/post-video/upload**', async route => {
          if (route.request().method() === 'GET') {
            const requested = new URL(route.request().url()).searchParams.get('asset')
            return route.fulfill({json:requested
              ? requested === failedAsset ? {id:requested,state:'CLEANUP',failureCode:'PROCESSING_FAILED'} : {id:requested,state:'READY',durationMs:4000}
              : {enabled:true,maxBytes:2_000_000,maxCount:3,maxDurationSeconds:15}})
          }
          switch (route.request().postDataJSON().action) {
            case 'reserve':
              if (++reserves === 1) { await gate; return route.fulfill({status:503,json:{message:'隔离上传故障'}}) }
              return route.fulfill({json:{id:reserves === 3 ? failedAsset : reserves === 4 ? replacement : asset,
                state:'UPLOADING',partBytes:clip.length,partCount:1}})
            case 'parts': return route.fulfill({json:{parts:[{number:1,method:'PUT',url:cos,bytes:clip.length}]}})
            case 'complete': {
              const request = route.request().postDataJSON()
              assert.equal(request.coverTimeMs, dark ? 1200 : null)
              return route.fulfill({json:{state:request.asset === failedAsset ? 'QUEUED' : 'READY'}})
            }
            default: throw Error('Unexpected request')
          }
        })
        const page = await context.newPage()
        await page.goto(origin + '/posts/new')
        await page.addScriptTag({content:bundle.js})
        const desktop = width >= 768
        const next = () => page.getByRole('button', {name:'下一步',exact:true}).click()
        if (!desktop) await page.getByRole('button',{name:'下一步 · 写正文',exact:true}).click()
        const title = page.getByPlaceholder(desktop ? '请输入帖子标题' : '请输入标题')
        await title.fill('等待上传不应丢失标题')
        await page.getByRole('textbox',{name:'帖子正文'}).or(page.locator('[contenteditable="true"]')).first().fill('真实视频失败和重试时，保留正文。')
        const chooser = page.waitForEvent('filechooser')
        await page.getByRole('button',{name:'图片/视频',exact:true}).click()
        await (await chooser).setFiles({name:'real-four-second-video.mp4',mimeType:'video/mp4',buffer:clip})
        const coverDialog = page.getByRole('dialog',{name:'\u88c1\u526a\u89c6\u9891'})
        await coverDialog.waitFor()
        if (dark) {
          await coverDialog.getByRole('checkbox',{name:'\u81ea\u9009\u89c6\u9891\u5c01\u9762'}).check()
          await coverDialog.getByRole('slider',{name:'\u5c01\u9762\u65f6\u95f4'}).fill('1200')
        }
        await coverDialog.getByRole('button',{name:'\u786e\u5b9a',exact:true}).click()
        await coverDialog.waitFor({state:'detached'})
        await page.getByText('上传中 0%',{exact:true}).or(page.getByText('正在上传 · 0%',{exact:true})).first().waitFor()
        if (!desktop) {
          await next()
          const stage = page.getByRole('region',{name:'所选媒体预览'})
          await stage.waitFor()
          assert.equal(await page.locator('figure[aria-label="real-four-second-video.mp4"]').count(),0)
          assert.equal(await page.getByRole('button',{name:'移除第 1 项媒体',exact:true}).count(),1)
          await stage.getByRole('button',{name:'播放视频',exact:true}).click()
          await stage.locator('video').waitFor()
          await next()
          assert.equal(await page.locator('video').count(),0)
        }
        release()
        const retry = desktop ? page.getByRole('button',{name:'重试上传',exact:true})
          : page.getByRole('button',{name:'重试第 1 项媒体',exact:true})
        await retry.click()
        if (!desktop) {
          const thumb = page.getByRole('button',{name:'编辑第 1 项媒体',exact:true})
          await thumb.getByText('00:04',{exact:true}).waitFor()
          const size = await thumb.boundingBox()
          assert.equal(size?.width,64)
          assert.equal(size?.height,64)
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
          await thumb.click()
          await page.getByRole('button',{name:'裁剪视频',exact:false}).click()
          const trim = page.getByRole('dialog',{name:'裁剪视频'})
          await trim.waitFor()
          await trim.getByRole('button',{name:'取消',exact:true}).click()
          await trim.waitFor({state:'detached'})
          await next()
        } else await page.locator('figure[aria-label="待发布视频"]').waitFor()
        assert.equal(await title.inputValue(),'等待上传不应丢失标题')
        assert.equal(await page.locator('[contenteditable="true"]').first().innerText(),'真实视频失败和重试时，保留正文。')
        assert.equal(reserves,2)
        assert.equal(sent,1)
        if (desktop) {
          // Actual editor interaction: worker gives up processing, user drops the
          // failed card, then chooses a new video without losing their existing work.
          const selectClip = async (name: string) => {
            const choosing = page.waitForEvent('filechooser')
            await page.getByRole('button',{name:'图片/视频',exact:true}).click()
            await (await choosing).setFiles({name,mimeType:'video/mp4',buffer:clip})
            await coverDialog.waitFor()
            await coverDialog.getByRole('button',{name:'确定',exact:true}).click()
            await coverDialog.waitFor({state:'detached'})
          }
          await selectClip('processing-fails.mp4')
          const failed = page.locator('figure[aria-label="草稿视频"]').filter({hasText:'视频未处理完成，请移除后重新选择'})
          await failed.waitFor()
          await failed.getByRole('button',{name:'移除视频'}).click()
          await failed.waitFor({state:'detached'})
          await selectClip('replacement-video.mp4')
          await page.waitForFunction(() => document.querySelectorAll('figure[aria-label="待发布视频"]').length === 2)
          assert.equal(reserves,4)
          assert.equal(sent,3)
          assert.equal(await title.inputValue(),'等待上传不应丢失标题')
          assert.equal(await page.locator('[contenteditable="true"]').first().innerText(),'真实视频失败和重试时，保留正文。')
        }
      } finally { await context.close() }
    }
  } finally { await browser.close() }
})
