import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type BrowserType } from 'playwright'

const root = process.cwd()
const requireLocal = createRequire(join(root, 'package.json'))
const enabled = process.env.HOME_ANYWHERE_DOOR_BROWSER_QA === '1'
const evidence = process.env.HOME_ANYWHERE_DOOR_QA_OUTPUT
const pixel = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160"><rect width="320" height="160" fill="#245d65"/></svg>'

test('home media browser: photo zoom, deferred video, one active player, navigation and load errors', { skip: !enabled, timeout: 100000 }, async () => {
  const esbuild = createRequire(requireLocal.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ outputFiles: Array<{ text: string }> }>
  }
  const postcss = requireLocal('postcss')
  const tailwind = requireLocal('tailwindcss')
  const ffmpeg = requireLocal('@ffmpeg-installer/ffmpeg') as { path: string }
  const scratch = await mkdtemp(join(tmpdir(), 'ecfc-home-media-fixture-'))
  let mediaServer: Server | undefined
  try {
    const clip = join(scratch, 'fixture.mp4')
    execFileSync(ffmpeg.path, ['-f','lavfi','-i','color=c=blue:s=160x90:r=12','-t','4','-pix_fmt','yuv420p','-c:v','libx264','-movflags','+faststart','-y',clip], { stdio:'ignore' })
    const mp4 = await readFile(clip)
    const css = (await postcss([tailwind({ content: ['./components/HomeAnywhereDoorMediaPreview.tsx'] })])
      .process(await readFile(join(root,'app/globals.css'),'utf8'), { from: join(root,'app/globals.css') })).css
    const app = `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {HomeAnywhereDoorMediaPreview as Preview} from './components/HomeAnywhereDoorMediaPreview';
      const media=(id,type,thumbnailUrl,width=320,height=160)=>({id,type,url:'/'+id,thumbnailUrl,width,height,durationMs:null,sortOrder:0});
      const p1=media('full.svg','IMAGE','/thumb.svg'), p2=media('second.svg','IMAGE',null);
      const v1=media('one.mp4','VIDEO','/poster.svg'), v2=media('two.mp4','VIDEO',null);
      const src={text:[],single:[p1],photos:[p1,p2],video:[v1],mixed:[p1,v1,v2],broken:[media('broken.mp4','VIDEO','/poster.svg')]};
      const root=createRoot(document.getElementById('root'));
      const mode=location.search.slice(1);
      root.render(React.createElement('div',{className:'home-first-row',style:{width:'min(100%, 270px)',display:'block'}}, React.createElement('article',{className:'home-anywhere-door-item'},
        React.createElement(Preview,{media:src[mode],mediaCount:src[mode].length,title:'测试动态',href:'/anywhere-door/post'}),
        React.createElement('button',{onClick:()=>root.unmount()},'离开首页'))));
    `
    const js = (await esbuild.build({
      stdin: { contents: app, resolveDir: root, loader: 'tsx' },
      bundle: true, write: false, platform: 'browser', jsx: 'automatic',
      alias: { '@': root, 'next/link': './tests/fixtures/memoir-browser-link.tsx' },
      define: { 'process.env.NODE_ENV': '"production"' },
    })).outputFiles[0].text
    // Real HTTP lets WebKit's native media loader make and seek range requests.
    // Keep the fixture bound to loopback; no production APIs or storage are used.
    const requests: string[] = []
    mediaServer = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      requests.push(path)
      function send(status: number, contentType: string, body: string | Buffer, headers: Record<string, string> = {}) {
        res.writeHead(status, { 'content-type':contentType, 'content-length': String(Buffer.byteLength(body)), ...headers })
        res.end(req.method === 'HEAD' ? undefined : body)
      }
      if (path === '/') return send(200, 'text/html', `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style><div id="root"></div><script src="/fixture.js"></script>`)
      if (path === '/fixture.js') return send(200, 'application/javascript', js)
      if (path.endsWith('.svg')) return send(200, 'image/svg+xml', pixel)
      if (path === '/broken.mp4') return send(404, 'text/plain', '')
      if (path.endsWith('.mp4')) {
        const bytes = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
        const headers = { 'accept-ranges':'bytes' }
        if (!bytes) return send(200, 'video/mp4', mp4, headers)
        const start = bytes[1] ? Number(bytes[1]) : Math.max(0, mp4.length - Number(bytes[2]))
        const end = bytes[1] && bytes[2] ? Math.min(Number(bytes[2]), mp4.length - 1) : mp4.length - 1
        if (start > end || start >= mp4.length) return send(416, 'text/plain', '', { ...headers, 'content-range':`bytes */${mp4.length}` })
        return send(206, 'video/mp4', mp4.subarray(start, end + 1), { ...headers, 'content-range':`bytes ${start}-${end}/${mp4.length}` })
      }
      return send(404, 'text/plain', '')
    })
    mediaServer.listen(0, '127.0.0.1')
    await once(mediaServer, 'listening')
    const address = mediaServer.address()
    assert.ok(address && typeof address !== 'string')
    const example = `http://127.0.0.1:${address.port}`
    if (evidence) await mkdir(evidence,{recursive:true})
    for (const engine of [chromium, webkit] as BrowserType[]) {
      const desktop = engine.name() === 'chromium'
      const browser = await engine.launch()
      try {
        const context = await browser.newContext({
          viewport: { width: desktop ? 1280 : 390, height: 820 },
          isMobile: !desktop, hasTouch: !desktop, colorScheme: desktop ? 'light' : 'dark',
          ...(evidence && !desktop ? {recordVideo:{dir:evidence,size:{width:390,height:820}}} : {}),
        })
        const page = await context.newPage()
        requests.length = 0
        await page.goto(example+'/?text')
        await page.getByRole('button',{name:'离开首页'}).waitFor()
        assert.equal(await page.locator('img,video').count(),0)
        await page.goto(example+'/?single')
        assert.equal(await page.evaluate(()=>innerWidth), desktop?1280:390)
        const photo=page.getByRole('button',{name:'放大 图片 1'})
        const box=await photo.boundingBox()
        assert.ok(box && Math.abs(box.width/box.height-2)<0.03)
        assert.equal(requests.includes('/full.svg'),false)
        await photo.click()
        await page.getByRole('dialog').waitFor()
        await page.getByRole('dialog').locator('img').evaluate(async el=>{ if (!(el instanceof HTMLImageElement)) throw new Error("Expected image"); await el.decode() })
        assert.equal(new URL(page.url()).pathname,'/')
        await page.getByRole('button',{name:'关闭大图'}).click()
        await page.getByRole('dialog').waitFor({state:'hidden'})
        assert.equal(await photo.evaluate(el=>el===document.activeElement),true)
        await page.goto(example+'/?photos')
        await page.getByRole('button',{name:'放大 图片 2'}).waitFor()
        assert.equal(await page.getByRole('button',{name:/放大 图片/}).count(),2)
        await page.goto(example+'/?video')
        const loneVideo = page.getByRole('button',{name:'播放 视频 1'})
        await loneVideo.waitFor()
        const coverBox = await loneVideo.boundingBox()
        assert.ok(coverBox && coverBox.width > 200 && coverBox.height > 100, 'single video keeps a usable preview in the actual flex-start home card: ' + JSON.stringify(coverBox))
        assert.deepEqual(requests.filter(s=>s.endsWith('.mp4')),[])
        await page.goto(example+'/?mixed')
        await page.getByRole('button',{name:'播放 视频 3'}).waitFor()
        assert.deepEqual(requests.filter(s=>s.endsWith('.mp4')),[])
        if(evidence) await page.screenshot({path:join(evidence,`${engine.name()}-before-play.png`)})
        const first=page.locator('video').nth(0)
        await page.getByRole('button',{name:'播放 视频 2'}).click()
        await first.waitFor({state:'visible'})
        try {
          await page.waitForFunction(()=>{ const v=document.querySelector('video');return v && v.currentTime>0 && !v.paused }, undefined, { timeout:10000 })
        } catch (cause) {
          const videoState = await first.evaluate(node => { if (!(node instanceof HTMLVideoElement)) throw new Error("Expected video"); const v = node; return {readyState:v.readyState, networkState:v.networkState, paused:v.paused, time:v.currentTime, error:v.error?.message, source:v.currentSrc} })
          throw new Error(`${engine.name()} playback did not start: ${JSON.stringify({videoState,requests})}`, {cause})
        }
        assert.equal(await first.evaluate(v=>v instanceof HTMLVideoElement && v.controls && v.muted && v.playsInline),true)
        assert.ok(requests.includes('/one.mp4'))
        assert.equal(requests.includes('/two.mp4'),false)
        await page.getByRole('button',{name:'播放 视频 3'}).click()
        const second=page.locator('video').nth(1)
        await second.waitFor({state:'visible'})
        assert.equal(await first.evaluate(v=>v instanceof HTMLVideoElement && v.paused && !v.hasAttribute('src')),true)
        await second.evaluate(v=>{ if (!(v instanceof HTMLVideoElement)) throw new Error("Expected video"); v.pause();v.currentTime=2 })
        if(evidence) await page.screenshot({path:join(evidence,`${engine.name()}-inline-player.png`)})
        await page.getByRole('button',{name:'离开首页'}).click()
        assert.equal(await page.locator('video').count(),0)
        await page.goto(example+'/?broken')
        await page.getByRole('button',{name:'播放 视频 1'}).click()
        await page.getByText('视频暂时无法播放，点击重试').waitFor()
        assert.equal(await page.getByRole('button',{name:'离开首页'}).isVisible(),true)
        await context.close()
      } finally { await browser.close() }
    }
  } finally {
    if (mediaServer?.listening) { mediaServer.close(); await once(mediaServer, 'close') }
    await rm(scratch,{recursive:true,force:true})
  }
})
