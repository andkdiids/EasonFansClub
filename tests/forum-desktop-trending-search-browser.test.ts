import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { builtinDecorationAssets, toPublicDecorationPack } from '@/lib/site-decoration'
import { christmasDecorationDraft } from '@/lib/site-decoration-christmas'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { ForumDesktopTrendingSearch } from './components/ForumDesktopTrendingSearch'
  const events = []
  window.__desktopEvents = events
  const topics = [
    {id: 'one', name: '每日处方'}, {id: 'two', name: '明月光为何又'},
    {id: 'three', name: '今晚喝什么'}, {id: 'ignore', name: '第四条不显示'},
  ]
  const root = createRoot(document.getElementById('root'))
  window.__desktopRender = count => root.render(<ForumDesktopTrendingSearch topics={topics.slice(0,count)}
    onSearch={query => events.push(['search',query])} onTopicSearch={id => events.push(['topic',id])} />)
  window.__desktopRender(4)
`

test('desktop trending search rotates locally, pauses, and submits the seen topic or actual input', {
  skip: process.env.FORUM_DESKTOP_SEARCH_QA !== '1', timeout: 50_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await serveShell(context, bundle.css)
    const page = await context.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({content: bundle.js})
    const form = page.locator('[data-forum-desktop-search]')
    const hint = page.locator('[data-desktop-topic-current]')
    const control = form.getByRole('textbox')
    await hint.waitFor()
    assert.equal(await hint.textContent(), '每日处方')
    assert.equal(await control.inputValue(), '')
    const before = await form.boundingBox()
    assert.ok(before && before.height >= 44 && before.height <= 48)
    assert.ok(Math.abs(before.x + before.width / 2 - 640) <= 2)
    await page.waitForFunction(() => document.querySelector('[data-desktop-topic-next]')?.textContent === '明月光为何又')
    await page.waitForFunction(() => document.querySelector('[data-desktop-topic-current]')?.textContent === '明月光为何又')
    assert.deepEqual(await form.boundingBox(), before)
    await form.hover()
    await page.waitForTimeout(5_200)
    assert.equal(await hint.textContent(), '明月光为何又')
    await form.getByRole('button').click()
    await control.focus()
    await control.fill('词组#2')
    assert.equal(await hint.count(), 0)
    await control.dispatchEvent('compositionstart')
    await control.press('Enter')
    await control.dispatchEvent('compositionend')
    await control.press('Enter')
    await control.fill('')
    assert.equal(await hint.count(), 0)
    await page.mouse.click(12, 180)
    assert.equal(await hint.textContent(), '明月光为何又')
    assert.deepEqual(await page.evaluate(() => (window as unknown as { __desktopEvents: string[][] }).__desktopEvents),
      [['topic', 'two'], ['search', '词组#2']])
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForTimeout(5_200)
    assert.equal(await hint.textContent(), '明月光为何又')
    await page.evaluate(() => (window as unknown as { __desktopRender: (count: number) => void }).__desktopRender(1))
    await page.waitForFunction(() => document.querySelector('[data-desktop-topic-current]')?.textContent === '每日处方')
    await page.evaluate(() => (window as unknown as { __desktopRender: (count: number) => void }).__desktopRender(0))
    await page.getByPlaceholder('搜索帖子').waitFor()
    assert.equal(await hint.count(), 0)
  } finally {
    await browser.close()
  }
})

const holidayEntry = `
  import { createRoot } from 'react-dom/client'
  import { ForumDesktopTrendingSearch } from './components/ForumDesktopTrendingSearch'
  import { DecorationProvider } from './components/decorations/DecorationProvider'
  import { DecorationSnow } from './components/decorations/DecorationSnow'
  import { Topbar } from './components/layout/Topbar'
  const viewer = { id:'desktop-search-holiday', uid:701, nickname:'浏览测试', avatarUrl:null, equippedBadges:[] }
  createRoot(document.getElementById('root')).render(
    <DecorationProvider sitewide initial={window.__desktopHoliday} viewerId={viewer.id}>
      <DecorationSnow />
      <div className="app-shell"><div className="app-main-area">
        <Topbar user={viewer} logoUrl="/qa-holiday.svg" canAccessAdmin={false} />
        <div className="app-page-content">
          <ForumDesktopTrendingSearch topics={[{id:'topic-xmas', name:'节日话题'}]}
            onSearch={value => {window.__desktopHolidaySearch = value}}
            onTopicSearch={id => {window.__desktopHolidaySearch = id}} />
        </div>
      </div></div>
    </DecorationProvider>)
`

test('desktop search remains reachable in the real Christmas shell at narrow and wide desktop sizes', {
  skip: process.env.FORUM_DESKTOP_SEARCH_QA !== '1', timeout: 50_000,
}, async () => {
  const bundle = await buildFixtureBundle(holidayEntry)
  const css = [await productionCss(), await readFile('app/site-decoration.css','utf8'),
    await readFile('app/christmas-v4.css','utf8'), bundle.css.replace(/:global[(]([^)]*)[)]/g, '$1')].join('\n')
  const activePack = toPublicDecorationPack({...christmasDecorationDraft(),status:'PUBLISHED'})
  const snapshot = {preference:{mode:'AUTO',snow:true,nav:true,lights:true,density:'STANDARD'},activePack,
    assets:Object.entries(builtinDecorationAssets).map(([id,url])=>({id,url})),availablePacks:[],nextBoundaryAt:null}
  const browser = await chromium.launch()
  try {
    for (const width of [820,1024,1440]) {
      const context = await browser.newContext({viewport:{width,height:850},
        reducedMotion:'reduce',colorScheme:'dark'})
      await context.addInitScript(value => {Object.assign(window,{__desktopHoliday:value})},snapshot)
      await serveShell(context,css)
      await context.route('**/api/site-decoration*',route=>route.fulfill({json:snapshot}))
      await context.route('**/decorations/christmas/**',async route=>{
        const pathname=new URL(route.request().url()).pathname
        await route.fulfill({contentType:'image/svg+xml',body:await readFile('public'+pathname,'utf8')})
      })
      await context.route('**/qa-holiday.svg', route=>route.fulfill({contentType:'image/svg+xml',
        body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="#197a49"/></svg>'}))
      const page=await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.evaluate(()=>document.documentElement.setAttribute('data-theme','midnight'))
      await page.addScriptTag({content:bundle.js})
      const form=page.locator('[data-forum-desktop-search]')
      await form.locator('[data-desktop-topic-current]').waitFor()
      assert.ok(await page.locator('[data-decoration-asset*="christmas"]').count()>0,'real seasonal decoration must mount')
      const bounds=await form.boundingBox()
      assert.ok(bounds&&bounds.height>=44&&bounds.height<=48&&bounds.x>=0&&bounds.x+bounds.width<=width+1)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
      await form.getByRole('button').click()
      assert.equal(await page.evaluate(()=> (window as Window & {__desktopHolidaySearch?:string}).__desktopHolidaySearch),'topic-xmas')
      await form.getByRole('textbox').fill('节日手动搜索')
      await form.getByRole('textbox').press('Enter')
      assert.equal(await page.evaluate(()=> (window as Window & {__desktopHolidaySearch?:string}).__desktopHolidaySearch),'节日手动搜索')
      await context.close()
    }
  } finally {await browser.close()}
})
