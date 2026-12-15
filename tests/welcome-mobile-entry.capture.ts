import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

async function run() {
  const stubs = new Map(Object.entries({
    'lib/auth.ts': 'export async function getCurrentUser(){ return {id:"fixture"} }',
    'lib/images.ts': 'export const publicImageUrl = () => ""',
    'lib/site-config.ts': 'export async function getSiteAppearance(){ return {heroVisuals:{welcome:{enabled:false}},images:{}} }',
    'lib/prisma.ts': 'export const prisma={concertEvent:{findFirst:async()=>({slug:"fixture"})}}',
    'lib/concert-events.ts': 'export const getPublicConcertEvent=async()=>({})',
    'lib/annual-memoir-entry.ts': 'export const readMemoirEntry=async()=>({config:{activityId:"grapes fixture",year:2026,activity:{isFeatured:true,title:"葡萄成熟时"}},state:{visible:true},hasSnapshot:true})',
    'components/BrandMark.tsx': 'export const BrandMark=()=>null',
    'components/HeroBackground.tsx': 'export const HeroBackground=()=>null',
    'components/ThemeToggle.tsx': 'export const ThemeToggle=()=>null',
    'components/concerts/RecordingSessionsSpotlight.tsx': 'export const RecordingSessionsSpotlight=()=> <div style={{height:600}}>Recording Sessions</div>',
    'components/activities/AnnualMemoirEntry.tsx': 'export const AnnualMemoirEntry=()=> <article style={{height:1050}}>Tall annual report</article>',
  }).map(([p, v]) => [resolve(p), v]))
  stubs.set(resolve('app/welcome/page.tsx'), (await readFile('app/welcome/page.tsx','utf8'))
    .replace("import { redirect } from 'next/navigation'", 'const redirect = (url: string): never => { throw new Error(url) }')
    .replace("import { headers } from 'next/headers'", 'const headers = async () => new Headers()'))
  const bundle = await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import WelcomePage from './app/welcome/page'
    void WelcomePage().then(page => createRoot(document.querySelector('#root')).render(page))
  `, stubs)
  const css = await productionCss()
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      for (const width of [320, 360, 390, 430, 1280]) {
        const viewport = {width, height: width > 768 ? 600 : 480}
        const context = await browser.newContext({viewport})
        try {
          await serveShell(context, css + bundle.css)
          await context.route('http://post-qa.test/community', route => route.fulfill({body:'community'}))
          const page = await context.newPage()
          await page.goto('http://post-qa.test/')
          await page.addScriptTag({content:'window.__name = fn => fn;'})
          await page.addScriptTag({content:bundle.js})
          const enter = page.getByRole('link',{name:'进入社区首页'})
          await enter.waitFor()
          const box = await enter.boundingBox()
          assert.ok(box && box.y >= 0 && box.y + box.height <= viewport.height, 'community entry must be in the initial viewport')
          assert.equal(await page.getByText('Tall annual report').count(), 0)
          const report = page.getByRole('link',{ name:/年度报告.*葡萄成熟时/ })
          assert.equal(await report.getAttribute('href'), '/activities/grapes%20fixture')
          const reportBox = await report.boundingBox()
          assert.ok(reportBox && reportBox.height >= 44 && reportBox.height <= 52, 'annual report entry should remain one compact row')
          await Promise.all([page.waitForURL('**/community'), enter.click()])
          console.log(engine.name(), viewport, 'community link worked')
        } finally { await context.close() }
      }
    } finally { await browser.close() }
  }
}
void run().catch(error => { console.error(error); process.exitCode = 1 })
