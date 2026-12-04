import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'

const requireLocal = createRequire(join(process.cwd(), 'package.json'))
const qa = process.env.TODAY_ARCHIVE_BROWSER_QA === '1'
const evidence = process.env.TODAY_ARCHIVE_QA_OUTPUT
const original = process.env.TODAY_ARCHIVE_ALBUM_ART
const beforeSha = process.env.TODAY_ARCHIVE_BASE_SHA
const title = '《4 A Change & Hits》发行'
const text = '纸上记录着这一天的旋律。'.repeat(50)
const album = {
  id: 'album-fixture', date: '2002-12-05', year: 2002, month: 12, day: 5, type: 'ALBUM', title,
  content: '陈奕迅专辑《4 A Change & Hits》于2002年发行。', imageUrl: '/fixture/album.png', previewImageUrl: '/fixture/album.png',
  originalImageUrl: '/fixture/original.png', source: 'AUTO', reference: 'EasMusic', status: 'APPROVED', href: '/music/album/isolated-fixture',
}
const events = [
  album,
  { ...album, id: 'concert-fixture', title: '隔离测试 · 演出海报', type: 'CONCERT', imageUrl: '/fixture/poster.svg', previewImageUrl: '/fixture/poster.svg', originalImageUrl: null, href: null },
  { ...album, id: 'essay-fixture', title: '隔离测试 · ' + '长标题'.repeat(16), date: '1995-12-05', year: 1995, content: text, imageUrl: null, href: null },
]

async function bundle(base?: string) {
  if (base) assert.match(base, /^[0-9a-f]{40}$/)
  const old = base ? execFileSync('git', ['show', base + ':app/today/TodayPageClient.tsx'], { encoding:'utf8' }) : null
  const esbuild = createRequire(requireLocal.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{outputFiles: {path:string;text:string}[]}>
  }
  const resolved = resolve('app/today/TodayPageClient.tsx')
  const r = await esbuild.build({
    stdin:{ contents: `import React from 'react'; import { createRoot } from 'react-dom/client';
      import { TodayPageClient } from './app/today/TodayPageClient';
      import LoadingToday from './app/today/loading'; import TodayError from './app/today/error';
      const params=new URLSearchParams(location.search);
      const root=createRoot(document.getElementById('root'));
      const main=()=>root.render(<TodayPageClient year={2026} month={12} day={5} initialEvents={params.has('empty') ? [] : params.has('single') ? [${JSON.stringify(album)}] : ${JSON.stringify(events)}} />);
      if(params.has('loading')) root.render(<LoadingToday />);
      else if(params.has('error')) root.render(<TodayError reset={main} />);
      else main();`, resolveDir:process.cwd(), loader:'tsx' },
    write:false, bundle:true, platform:'browser', outdir:'fixture-out', jsx:'automatic',
    loader:{ '.css':'local-css' }, define:{'process.env.NODE_ENV':'"production"'},
    alias: { '@': process.cwd(), 'next/link': './tests/fixtures/memoir-browser-link.tsx' },
    banner: { js:'var process = { env: {} };' },
    plugins:old?[{name:'baseline-client',setup(b: { onLoad(options: {filter:RegExp}, load: (args:{path:string})=>unknown):void }){b.onLoad({filter:/TodayPageClient\.tsx$/},args=>
      args.path===resolved?{contents:old,loader:'tsx',resolveDir:join(process.cwd(),'app','today')}:null)}}]:[],
  })
  return { js:r.outputFiles.find(file=>file.path.endsWith('.js'))!.text, css:r.outputFiles.find(file=>file.path.endsWith('.css'))!.text }
}

async function globalCss() {
  const postcss: typeof import('postcss').default = requireLocal('postcss')
  const tailwind = requireLocal('tailwindcss') as typeof import('tailwindcss')
  const input = await readFile('app/globals.css','utf8')
  return (await postcss([tailwind({ ...requireLocal('./tailwind.config.ts').default, content:['./app/today/TodayPageClient.tsx','./components/ImageViewer.tsx','./components/TodayImageUploader.tsx'], safelist:['text-4xl','sm:text-6xl','max-w-6xl','space-y-6','sm:py-9','px-4','sm:px-5','py-6','rounded-2xl','overflow-hidden'] })]).process(input,{from:'app/globals.css'})).css
}

test('Today archive browser: nine widths, two themes, baseline, original viewer and submission', {skip:!qa,timeout:480000}, async () => {
  if (evidence) await mkdir(evidence,{recursive:true})
  const css = await globalCss()
  const current = await bundle()
  const before = beforeSha ? await bundle(beforeSha) : null
  const art = original ? await readFile(original) : null
  const stats: Record<string,unknown>[] = []
  for (const [name,engine] of [['chromium',chromium],['webkit',webkit]] as const) {
    const browser = await engine.launch({headless:true})
    try {
      const setup = async (width:number,dark:boolean,mode=current,record=false) => {
        const context = await browser.newContext({viewport:{width,height:780},colorScheme:dark?'dark':'light', reducedMotion:name==='webkit'?'reduce':'no-preference',
          ...(record && evidence ? {recordVideo:{dir:evidence,size:{width,height:780}}} : {})})
        const page=await context.newPage()
        page.setDefaultTimeout(15_000)
        let submissions=0
        const posts: unknown[]=[]
        await page.route('http://today-archive.local/**',async route=>{
          const path=new URL(route.request().url()).pathname
          if (path==='/bundle.js') return route.fulfill({contentType:'application/javascript',body:mode.js})
          if (path==='/style.css') return route.fulfill({contentType:'text/css',body:css+'\n'+mode.css})
          if (path==='/api/today' && route.request().method()==='POST') {
            submissions++; posts.push(route.request().postDataJSON())
            return route.fulfill({status:submissions===1?400:201,json:{message:submissions===1?'隔离测试：资料需补全':'今日内容已提交，等待管理员审核'}})
          }
          if (path.startsWith('/fixture/')) {
            if(art && path!=='/fixture/poster.svg') return route.fulfill({body:art,contentType:'image/jpeg'})
            const tall=path.endsWith('poster.svg')
            return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="'+(tall?240:800)+'" height="'+(tall?420:800)+'"><rect width="100%" height="100%" fill="#705851"/><path d="M12 12H200V200H12Z" fill="#b69562"/></svg>'})
          }
          return route.fulfill({contentType:'text/html',body:'<!doctype html><html '+(dark?'data-theme="midnight"':'data-theme="light"')+'><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script defer src="/bundle.js"></script></body></html>'})
        })
        return {context,page,posts}
      }
      for (const dark of [false,true]) {
        for (const width of (name==='chromium'?[360,390,414,768,1024,1280,1366,1440,1920]:[390,1280])) {
          const {context,page}=await setup(width,dark)
          await page.goto('http://today-archive.local/?single')
          await page.getByRole('heading',{name:title}).waitFor()
          await page.locator('img').first().evaluate(img=>(img as HTMLImageElement).decode())
          const after=await page.locator('article').evaluate(el=>{
            const im=el.querySelector('img')!, h=document.querySelector('h1')!, art=el.getBoundingClientRect(), image=im.getBoundingClientRect()
            return {title:parseFloat(getComputedStyle(h).fontSize),width:image.width,height:image.height,eventBottom:art.bottom,bodyWidth:document.documentElement.scrollWidth, objectFit:getComputedStyle(im).objectFit}
          })
          assert.equal(after.bodyWidth,width)
          assert.ok(after.title<=36 && after.height<=210 && after.eventBottom<700)
          assert.equal(after.objectFit,'contain')
          if (evidence) await page.screenshot({path:join(evidence,'after-'+name+'-'+width+'-'+Number(dark)+'.png')})
          if(before && name==='chromium'){
            const baseline=await setup(width,dark,before)
            await baseline.page.goto('http://today-archive.local/?single')
            await baseline.page.getByRole('heading',{name:title}).waitFor()
            await baseline.page.locator('img').first().evaluate(img=>(img as HTMLImageElement).decode())
            const old=await baseline.page.locator('img').first().boundingBox()
            assert.ok(old && old.height>after.height*1.4)
            stats.push({width,dark,oldHeight:old.height,newHeight:after.height,after})
            if(evidence) await baseline.page.screenshot({path:join(evidence,'before-'+width+'-'+Number(dark)+'.png')})
            await baseline.context.close()
          }
          await context.close()
        }
      }
      const {context,page,posts}=await setup(name==='chromium'?1280:390,name==='webkit',current,true)
      await page.goto('http://today-archive.local/')
      await page.getByRole('heading',{name:title}).waitFor()
      assert.equal(await page.getByRole('heading',{name:'2002年',exact:true}).count(),1)
      assert.equal(await page.getByText('24 周年',{exact:true}).count(),2)
      const photo=page.getByRole('button',{name:'查看大图：'+title})
      await photo.hover()
      const fullReq=page.waitForRequest(r=>r.url().endsWith('/fixture/original.png'))
      await photo.click()
      await fullReq
      await page.keyboard.press('Escape')
      const expand=page.getByRole('button',{name:'展开全文'})
      await expand.click()
      assert.equal(await page.getByRole('button',{name:'收起正文'}).getAttribute('aria-expanded'),'true')
      await page.getByRole('button',{name:'收起正文'}).click()
      await page.getByRole('button',{name:'提交今日内容'}).click()
      await page.getByLabel('事件日期').fill('2002-12-05')
      await page.getByLabel('标题').fill('隔离环境投稿')
      await page.getByLabel('内容',{exact:true}).fill('这个投稿不会写入生产环境。')
      await page.getByRole('button',{name:'提交记录'}).click()
      await page.getByRole('alert').getByText('隔离测试：资料需补全').waitFor()
      assert.equal(await page.getByLabel('标题').inputValue(),'隔离环境投稿')
      await page.getByRole('button',{name:'提交记录'}).click()
      await page.getByRole('status').getByText('今日内容已提交，等待管理员审核').waitFor()
      assert.equal(posts.length,2)
      assert.equal(await page.getByRole('heading',{name:'隔离环境投稿'}).count(),0)
      await page.goto('http://today-archive.local/?empty')
      await page.getByText('这一天的故事，还等待被记下。').waitFor()
      await page.goto('http://today-archive.local/?loading')
      await page.getByRole('status').getByText('正在读取今日档案…').waitFor()
      await page.goto('http://today-archive.local/?error')
      await page.getByRole('button',{name:'重试'}).click()
      await page.getByRole('heading',{name:title}).waitFor()
      await context.close()
    } finally { await browser.close() }
  }
  if(evidence) await writeFile(join(evidence,'layout-metrics.json'),JSON.stringify(stats,null,2))
})
