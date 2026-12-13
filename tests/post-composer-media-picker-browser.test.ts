import assert from 'node:assert/strict'
import { execFile as rawExec } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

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
      clips.push(await readFile(target))
    }
    const bundle = await buildFixtureBundle(fixture)
    for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
      const browser = await engine.launch()
      try {
        const context = await browser.newContext({viewport: {width, height:740}})
        let reserves = 0
        let publishes = 0
        let releaseReservation: (() => void) | undefined
        await context.route('http://localhost:19473/posts/new', route => route.fulfill({contentType:'text/html',
          body: '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' + bundle.css + '</style><div id="root"></div>'}))
        await context.route('**/api/posts/draft', route => route.fulfill({json:{draft:null}}))
        await context.route('**/api/posts', route => { publishes++; return route.fulfill({status:500}) })
        await context.route('**/api/media/post-video/upload**', async route => {
          if (route.request().method() === 'GET') return route.fulfill({json:{enabled:true,maxBytes:2_000_000,maxCount:3,maxDurationSeconds:15}})
          const body = route.request().postDataJSON()
          if (body.action !== 'reserve') return route.fulfill({status:422})
          reserves++
          await new Promise<void>(resolve => {releaseReservation = resolve})
          await route.fulfill({json:{id:assetId,state:'READY'}}).catch(() => {})
        })
        const page = await context.newPage()
        await page.goto('http://localhost:19473/posts/new')
        await page.addScriptTag({content: bundle.js})
        const button = page.getByRole('button', {name:'图片/视频',exact:true})
        const choose = async (index: number) => {
          const pending = page.waitForEvent('filechooser')
          await button.click()
          const chooser = await pending
          assert.ok(chooser.isMultiple())
          const accept = await chooser.element().getAttribute('accept')
          assert.match(accept ?? '', /image/)
          assert.match(accept ?? '', /video\/mp4/)
          await chooser.setFiles({name:'fixture.mp4',mimeType:'video/mp4',buffer:clips[index]})
        }
        const title = page.getByPlaceholder('请输入帖子标题')
        await title.fill('测试需保留标题')
        await choose(0)
        await page.getByText('正在上传 · 0%', {exact:true}).waitFor()
        assert.equal(await page.getByRole('dialog',{name:'裁剪视频'}).count(),0)
        await page.waitForFunction(() => document.querySelector('progress')?.getAttribute('aria-label') === '视频上传进度')
        await page.getByRole('button',{name:'移除视频',exact:true}).click()
        releaseReservation?.()
        await page.getByRole('button',{name:'移除视频',exact:true}).waitFor({state:'detached'})
        assert.equal(await title.inputValue(),'测试需保留标题')
        assert.equal(await page.locator('video[src*="/api/media"]').count(),0)
        await choose(1)
        const dialog = page.getByRole('dialog',{name:'裁剪视频'})
        await dialog.waitFor()
        assert.match(await dialog.innerText(),/最长15秒/)
        await dialog.getByRole('button',{name:'取消',exact:true}).click()
        await dialog.waitFor({state:'detached'})
        await choose(1)
        await dialog.waitFor()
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
        releaseReservation?.()
        await context.close()
      } finally { await browser.close() }
    }
  } finally { await rm(temp,{recursive:true,force:true}) }
})
