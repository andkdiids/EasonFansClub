import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { chromium, webkit, type BrowserContext } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'
import { colorContrast, ENTERTAINMENT_PRESETS, hexFromRgb, type EntertainmentTheme, type RGB } from '../lib/entertainment-theme'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { GameCenter } from './components/games/GameCenter'
  import { EntertainmentThemeFrame } from './components/games/EntertainmentThemeFrame'
  import { ForgetLyricsPage } from './components/games/ForgetLyrics'
  import { GuessSongDetail } from './components/games/GuessSongDetail'
  import { GuessSongDuel } from './components/games/GuessSongDuel'
  import { GuessSongGame } from './app/entertainment/guess-song/GuessSongGame'
  import { WantListenHome } from './app/games/want-listen/WantListenHome'
  import { WantListenGame } from './app/games/want-listen/WantListenGame'
  import { WantListenLeaderboard } from './app/games/want-listen/WantListenLeaderboard'
  import { GuessSongLeaderboard } from './app/entertainment/guess-song/leaderboard/GuessSongLeaderboard'
  import { UndercoverStarClient } from './app/games/undercover-star/UndercoverStarClient'
  import { findGame } from './lib/game-catalog'
  const path = location.pathname
  const meta = document.querySelector('meta[name=fixture-theme]')
  const initialTheme = JSON.parse(meta.content)
  const viewerId = document.querySelector('meta[name=fixture-viewer]').content
  const todayDate = '2026-12-09'
  const shellless = path.endsWith('/play') || path.endsWith('/duel')
  const leaderboardProps = {initialRange:'this-week',initialStartDate:null,initialEndDate:null,todayDate}
  const content = path === '/games' ? <GameCenter todayDate={todayDate} />
    : path === '/games/want-listen' ? <WantListenHome />
    : path === '/games/want-listen/play' ? <WantListenGame initialSessionId={new URLSearchParams(location.search).get('mode') || 'WANT_LISTEN'} />
    : path === '/games/want-listen/leaderboard' ? <WantListenLeaderboard {...leaderboardProps} />
    : path === '/games/forget-lyrics' ? <ForgetLyricsPage />
    : path === '/games/guess-song' ? <GuessSongDetail game={findGame('guess-song')} />
    : path === '/games/guess-song/play' ? <GuessSongGame initialSessionId="guess-fixture" />
    : path === '/games/guess-song/duel' ? <GuessSongDuel userId={viewerId} initialInviteToken={null} />
    : path === '/games/undercover-star' ? <UndercoverStarClient />
    : path === '/entertainment/guess-song/leaderboard' ? <main className="guess-song-page"><GuessSongLeaderboard {...leaderboardProps} initialMode="EASY" initialData={null} /></main>
    : <main data-test-excluded>其他模块</main>
  createRoot(document.getElementById('root')).render(<>{!shellless && <aside className="app-topbar" data-test-site-nav>网站导航</aside>}{path.startsWith('/games') || path.startsWith('/entertainment') ? <EntertainmentThemeFrame initialTheme={initialTheme} viewerId={viewerId} route={path.startsWith('/games')?'games':'legacy'}>{content}</EntertainmentThemeFrame> : content}</>)
`

const modes = ['WANT_LISTEN', 'CANTONESE_FRAGMENT', 'FALSE_TITLE'] as const
const cssGuard = (text: string) => text.replaceAll('<', '&lt;')
const delay = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
const sourceCss = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ecfc-entertainment-css-'))
  try {
    const out = join(directory, 'main.css')
    await promisify(execFile)(process.execPath, [join(process.cwd(), 'node_modules/tailwindcss/lib/cli.js'),
      '-i', 'app/globals.css', '-o', out, '--content', 'app/games/**/*.{ts,tsx},app/entertainment/**/*.{ts,tsx},components/games/**/*.tsx'], { cwd: process.cwd() })
    return await readFile(out, 'utf8') + '\n' + await readFile('app/entertainment-theme.css', 'utf8')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function session(mode: string, finished: boolean) {
  const date = new Date()
  return {
    id: mode, mode, modeLabel: mode, status: finished ? 'COMPLETED' : 'IN_PROGRESS',
    currentQuestion: 7, totalQuestions: null, totalAnswered: 6, currentStreak: 4, maxStreak: 4, wrongCount: 1,
    livesRemaining: 2, maxWrongCount: 3, score: 537, correctCount: 5, startedAt: date.toISOString(), completedAt: null,
    completionTimeMs: 17_000, expiresAt: new Date(date.getTime() + 3600_000).toISOString(),
    question: {id:'fixture-question', position:7, hintLevel:1, options:[{key:'A',label:'样例歌曲A'},{key:'B',label:'样例歌曲B'}],
      hints:[{text:'合成测试线索'}], context:'合成测试歌词', result: finished ? {selectedOptionKey:'A',correctOptionKey:'B',correct:false,awardedScore:0,correctAnswer:'样例歌曲B'} : null},
  }
}

test('entertainment settings in Chromium and mobile-size WebKit: all presets, real screens and cross-device account fixture', {
  skip: process.env.ENTERTAINMENT_THEME_QA !== '1', timeout: 180_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await sourceCss()
  const evidence = process.env.ECFC_QA_EVIDENCE
  const database = new Map<string, EntertainmentTheme>()
  let themeWrites = 0
  let sessionCalls = 0
  const setup = async (context: BrowserContext, viewer: string) => {
    await context.route('http://entertainment-qa.test/**', async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/profile/entertainment-theme') {
        if (route.request().method() === 'PATCH') {
          themeWrites++
          const theme = route.request().postDataJSON().theme as EntertainmentTheme
          await delay(90)
          database.set(viewer, theme)
        }
        return route.fulfill({ json: { viewerId: viewer, theme: database.get(viewer) ?? null } })
      }
      if (url.pathname.startsWith('/api/entertainment/want-listen/sessions/')) {
        sessionCalls++
        const mode = url.pathname.split('/')[5]
        return route.fulfill({ json: { ok:true, data: session(mode, url.pathname.endsWith('/finish')) } })
      }
      if (url.pathname === '/api/entertainment/guess-song/sessions/guess-fixture') {
        return route.fulfill({ json:{ok:true,data:{
          id:'guess-fixture',mode:'EASY',modeLabel:'简单',status:'IN_PROGRESS',riskScore:0,isValid:true,clientSessionToken:'fixture',
          score:120,correctCount:1,wrongCount:0,currentStreak:1,maxStreak:1,livesRemaining:3,maxWrongCount:3,
          totalPlayCount:1,currentPosition:2,totalQuestions:null,expiresAt:new Date(Date.now()+3600000).toISOString(),
          pausedAt:null,completedAt:null,question:{answerMode:'CHOICE',publicId:'fixture-guess',questionAttemptToken:null,position:2,
            playbackDurationSeconds:5,maxPlayCount:5,playCount:1,remainingPlayCount:4,
            options:[{key:'A',label:'样例歌曲A'},{key:'B',label:'样例歌曲B'}],answerDeadlineAt:null,answerAvailableAt:null},
        }} })
      }
      if (url.pathname === '/api/entertainment/undercover-star/rooms') return route.fulfill({json:{ok:true,data:{rooms:[],activeRoom:null,activeMatch:null}}})
      if (url.pathname === '/api/entertainment/undercover-star/stats') return route.fulfill({json:{ok:true,data:{stats:null}}})
      if (url.pathname === '/api/entertainment/guess-song/sessions') return route.fulfill({ json: { ok:true,data:{weeklyBest:711,monthlyBest:900,expertEnabled:true,activeSessions:[],pausedSessions:[],recentSession:null} } })
      if (url.pathname.startsWith('/api/')) return route.fulfill({json:{ok:false,message:'可控测试请求：未配置数据。'}, status:404})
      if (route.request().isNavigationRequest()) {
        const pref = JSON.stringify(database.get(viewer) ?? null).replaceAll('"', '&quot;')
        return route.fulfill({contentType:'text/html',body: '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="fixture-theme" content="'+pref+'"><meta name="fixture-viewer" content="'+viewer+'"><style>'+cssGuard(css)+'</style></head><body><div id="root"></div><script>'+bundle.js.replaceAll('</script','<\\/script')+'</script></body></html>'})
      }
      return route.fulfill({status:404,body:''})
    })
  }
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const viewer = engine.name() + '-one'
      const context = await browser.newContext({viewport:{width,height:810}, ...(evidence && width === 390 ? {recordVideo:{dir:evidence}} : {})})
      await setup(context, viewer)
      const page = await context.newPage()
      page.setDefaultTimeout(10_000)
      const errors: string[] = []
      page.on('pageerror', (reason) => errors.push(reason.message))
      const goto = (path: string) => page.goto('http://entertainment-qa.test' + path)
      const root = page.locator('[data-entertainment-theme]')
      const navigation = page.locator('[data-test-site-nav]')
      const dialog = page.getByRole('dialog',{name:'主题配色'})
      const entrance = page.getByRole('button',{name:'主题配色',exact:true})
      await goto('/games')
      await page.getByRole('heading',{name:'娱乐天空',exact:true}).waitFor()
      const siteColor = await navigation.evaluate((el) => getComputedStyle(el).color)
      assert.equal(await root.count(),0)
      await entrance.click()
      await dialog.waitFor()
      assert.equal(await dialog.evaluate((el) => el.matches(':modal')), width === 390)
      for (const preset of ENTERTAINMENT_PRESETS) {
        const before = themeWrites
        const choice = dialog.getByRole('button',{name:preset.label,exact:true})
        await choice.click()
        assert.equal(await choice.getAttribute('aria-pressed'),'true')
        if (preset.id !== 'classic') {
          await page.waitForFunction((value) => document.querySelector('[data-entertainment-theme]')?.getAttribute('data-entertainment-theme') === value, preset.id)
          await page.waitForFunction(() => !document.querySelector('.ent-theme-panel-footer')?.textContent?.includes('正在同步'))
          assert.equal(themeWrites,before+1)
          assert.equal(database.get(viewer),preset.id)
        }
        assert.equal(await navigation.evaluate((el) => getComputedStyle(el).color),siteColor)
        if (evidence) await page.screenshot({path:join(evidence,engine.name()+'-'+preset.id+'.png')})
      }
      await dialog.getByRole('button',{name:'自定义颜色'}).click()
      const hex = dialog.getByRole('textbox',{name:'HEX'})
      await hex.fill('#000000')
      await page.waitForFunction(() => document.querySelector('[data-entertainment-theme]')?.getAttribute('data-entertainment-theme') === '#000000')
      const examples = ['#ffffff','#ff00ee','#090507','#c9e5aa']
      for (const value of examples) {
        await hex.fill(value)
        await page.waitForFunction((theme) => document.querySelector('[data-entertainment-theme]')?.getAttribute('data-entertainment-theme') === theme, value)
      }
      await page.waitForFunction(() => !document.querySelector('.ent-theme-panel-footer')?.textContent?.includes('正在同步'))
      const fastWrites = themeWrites
      const hue = dialog.getByRole('slider',{name:'色相'})
      await hue.focus()
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowLeft')
      await page.waitForFunction(() => !document.querySelector('.ent-theme-panel-footer')?.textContent?.includes('正在同步'))
      assert.equal(themeWrites, fastWrites + 1)
      const lastHue = await hue.inputValue()
      await dialog.getByRole('textbox',{name:'R',exact:true}).fill('255')
      await dialog.getByRole('textbox',{name:'G',exact:true}).fill('255')
      await dialog.getByRole('textbox',{name:'B',exact:true}).fill('255')
      await hex.press('Tab')
      await page.waitForFunction(() => document.querySelector('[data-entertainment-theme="#ffffff"]') && !document.querySelector('.ent-theme-panel-footer')?.textContent?.includes('正在同步'))
      assert.notEqual(lastHue, '')
      if (evidence) await page.screenshot({path:join(evidence,engine.name()+'-custom.png')})
      assert.equal(database.get(viewer),'#ffffff')
      await dialog.getByRole('button',{name:'关闭主题配色'}).click()
      assert.equal(await dialog.count(),0)
      await page.reload()
      await root.waitFor()
      assert.equal(await root.getAttribute('data-entertainment-theme'),'#ffffff')
      for (const [path, selector, screenshot] of [
        ['/games/want-listen','.want-listen-page','want-listen-home'],
        ['/games/forget-lyrics','.forget-lyrics-page','forget-lyrics'],
        ['/games/guess-song','.game-detail-page','guess-detail'],
        ['/games/guess-song/play','.guess-play-shell,.guess-song-game,.guess-play-error','guess-play'],
        ['/games/guess-song/duel','.duel-page','duel'],
        ['/games/undercover-star','.undercover-star-page','undercover'],
        ['/games/want-listen/leaderboard','.want-listen-page','want-board'],
        ['/entertainment/guess-song/leaderboard','.guess-song-page','guess-board'],
      ]) {
        await goto(path)
        const surface = page.locator(selector).first()
        await surface.waitFor().catch((error) => { throw new Error(path + ': ' + errors.join('; ') + ' / ' + error.message) })
        assert.equal(await root.getAttribute('data-entertainment-theme'),'#ffffff',path)
        const colors = await surface.evaluate((element) => {
          const styles = getComputedStyle(element)
          return [styles.getPropertyValue('--es-page').trim(),styles.getPropertyValue('--es-dialog').trim(),styles.color]
        })
        assert.equal(colors[0],'#ffffff',path)
        assert.match(colors[2],/^rgb\((?:0|[1-5]\d?), (?:0|[1-5]\d?), (?:0|[1-5]\d?)\)$/,path)
        if (evidence) await page.screenshot({path:join(evidence,engine.name()+'-'+screenshot+'.png')})
      }
      await goto('/games/guess-song')
      await page.getByRole('button',{name:/^(游戏规则|规则)$/}).filter({visible:true}).click()
      const rules = page.getByRole('dialog',{name:'游戏规则'})
      await rules.waitFor()
      assert.ok(await rules.evaluate((el) => getComputedStyle(el).getPropertyValue('--es-dialog').trim().startsWith('#')))
      if (evidence) await page.screenshot({path:join(evidence,engine.name()+'-rules.png')})
      const secondDevice = await browser.newContext({viewport:{width,height:810}})
      await setup(secondDevice, viewer)
      const secondPage = await secondDevice.newPage()
      await secondPage.goto('http://entertainment-qa.test/games')
      await secondPage.locator('[data-entertainment-theme="#ffffff"]').waitFor()
      const themeChangedInLobby = async (preset: '极简白' | '复古酒红') => {
        await secondPage.getByRole('button',{name:'主题配色',exact:true}).click()
        await secondPage.getByRole('button',{name:'预设主题',exact:true}).click()
        await secondPage.getByRole('button',{name:preset,exact:true}).click()
        await secondPage.waitForFunction(() => !document.querySelector('.ent-theme-panel-footer')?.textContent?.includes('正在同步'))
        await secondPage.getByRole('button',{name:'关闭主题配色'}).click()
      }
      const lobbyTab = await context.newPage()
      await lobbyTab.goto('http://entertainment-qa.test/games')
      for (const [index, mode] of modes.entries()) {
        await goto('/games/want-listen/play?mode='+mode)
        const question = page.locator('.want-listen-question-panel')
        await question.waitFor()
        assert.equal(await page.getByRole('button',{name:'样例歌曲A'}).count(),1)
        const calls = sessionCalls
        const saveInSameContext = async (label: string) => {
          await lobbyTab.getByRole('button',{name:'主题配色',exact:true}).click()
          await lobbyTab.getByRole('button',{name:'预设主题',exact:true}).click()
          await lobbyTab.getByRole('button',{name:label,exact:true}).click()
          await lobbyTab.waitForFunction(() => !document.querySelector('.ent-theme-panel-footer')?.textContent?.includes('正在同步'))
          await lobbyTab.getByRole('button',{name:'关闭主题配色'}).click()
        }
        const target = index % 2 ? 'minimal-white' : 'wine'
        await saveInSameContext(index % 2 ? '极简白' : '复古酒红')
        await page.locator('[data-entertainment-theme="'+target+'"]').waitFor()
        assert.equal(sessionCalls,calls)
        assert.match(await page.locator('.want-listen-game-header').innerText(),/537/)
        const button = page.getByRole('button',{name:'样例歌曲A'})
        const resolved = await button.evaluate((el) => [getComputedStyle(el).color,getComputedStyle(el).backgroundColor])
        const rgb = (value: string) => hexFromRgb(value.match(/\d+/g)?.slice(0,3).map(Number) as RGB)
        assert.ok(colorContrast(rgb(resolved[0]),rgb(resolved[1])) >= 4.5,mode)
        if (evidence) await page.screenshot({path:join(evidence,engine.name()+'-mode-'+mode+'.png')})
        await page.getByRole('button',{name:'暂停游戏'}).click()
        await page.getByRole('dialog',{name:'游戏已暂停'}).waitFor()
        if (index === 2) {
          page.once('dialog',(confirmation) => confirmation.accept())
          await page.getByRole('button',{name:'结束挑战'}).click()
          await page.locator('.want-listen-settlement').waitFor()
          if (evidence) await page.screenshot({path:join(evidence,engine.name()+'-settlement.png')})
        }
      }
      await themeChangedInLobby('极简白')
      await goto('/games/daily-prescription')
      await page.locator('.daily-prescription-route-root').waitFor()
      assert.equal(await root.count(),0)
      for (const path of ['/forum','/shun-master','/profile','/clinic']) {
        await goto(path)
        await page.locator('[data-test-excluded]').waitFor()
        assert.equal(await root.count(),0)
        assert.equal(await navigation.evaluate((el) => getComputedStyle(el).color),siteColor)
      }
      const other = await browser.newContext({viewport:{width,height:810}})
      await setup(other,engine.name()+'-other')
      const otherPage = await other.newPage()
      await otherPage.goto('http://entertainment-qa.test/games')
      await otherPage.getByRole('heading',{name:'娱乐天空',exact:true}).waitFor()
      assert.equal(await otherPage.locator('[data-entertainment-theme]').count(),0)
      await goto('/games')
      await entrance.click()
      await dialog.getByRole('button',{name:'恢复默认主题'}).click()
      await page.waitForFunction(() => !document.querySelector('.ent-theme-panel-footer')?.textContent?.includes('正在同步'))
      assert.equal(database.get(viewer),null)
      await page.reload()
      await entrance.waitFor()
      assert.equal(await root.count(),0)
      assert.deepEqual(errors,[])
      await other.close()
      await secondDevice.close()
      await context.close()
    } finally {
      await browser.close()
    }
  }
})

test('stale SPA route seed, delayed saves and native color input keep the latest theme and only the scoped footer', {
  skip: process.env.ENTERTAINMENT_THEME_QA !== '1', timeout: 120_000,
}, async () => {
  const bundle = await buildFixtureBundle(`
    import { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { EntertainmentThemeFrame } from './components/games/EntertainmentThemeFrame'
    import { EntertainmentThemeSettings } from './components/games/EntertainmentThemeSettings'
    function App() {
      const [surface, setSurface] = useState('games')
      const [viewer, setViewer] = useState('a')
      function navigate(path) {
        history.pushState({}, '', path === 'games' ? '/games' : path === 'legacy' ? '/entertainment/guess-song/leaderboard' : path === 'paper' ? '/games/daily-prescription' : '/forum')
        setSurface(path)
      }
      return <div className="app-shell"><div className="app-main-area">
        <aside data-test-site-nav>global</aside>
        <nav>{['games','legacy','paper','forum'].map(x => <button key={x} onClick={() => navigate(x)}>{x}</button>)}<button onClick={() => setViewer('b')}>account B</button></nav>
        <div className="app-page-content">{surface !== 'forum' ? <EntertainmentThemeFrame key={surface} route={surface === 'legacy' ? 'legacy' : 'games'} viewerId={viewer} initialTheme={null}><main className="games-page"><EntertainmentThemeSettings /></main></EntertainmentThemeFrame> : <p>outside</p>}</div>
        <footer className="site-footer-info">ICP</footer>
      </div></div>
    }
    createRoot(document.getElementById('root')).render(<App />)
  `)
  const css = await sourceCss()
  const evidence = process.env.ECFC_QA_EVIDENCE
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 810 }, ...(evidence && width === 390 ? { recordVideo: { dir: evidence } } : {}) })
      const database = new Map<string, EntertainmentTheme>()
      const saves: EntertainmentTheme[] = []
      let releaseFirst = () => {}
      const delayedFirst = new Promise<void>(resolve => { releaseFirst = resolve })
      let viewer = 'a'
      await context.route('http://entertainment-spa.test/**', async route => {
        if (new URL(route.request().url()).pathname === '/api/profile/entertainment-theme') {
          if (route.request().method() === 'PATCH') {
            const payload = route.request().postDataJSON() as { viewerId: string; theme: EntertainmentTheme }
            assert.equal(payload.viewerId, viewer)
            saves.push(payload.theme)
            if (saves.length === 1) await delayedFirst
            database.set(payload.viewerId, payload.theme)
          }
          return route.fulfill({ json: { viewerId: viewer, theme: database.get(viewer) ?? null } })
        }
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+cssGuard(css)+'</style><div id="root"></div><script>'+bundle.js.replaceAll('</script','<\\/script')+'</script>' })
      })
      const page = await context.newPage()
      page.setDefaultTimeout(8000)
      await page.goto('http://entertainment-spa.test/games')
      const root = page.locator('[data-entertainment-theme]')
      const footer = page.locator('.site-footer-info')
      const go = (name: string) => page.getByRole('button', { name, exact: true }).click()
      const active = async (value: string) => {
        await page.waitForFunction((theme) => document.querySelector('[data-entertainment-theme]')?.getAttribute('data-entertainment-theme') === theme, value)
        assert.equal(await footer.getAttribute('data-entertainment-footer'), value)
        assert.equal(await root.evaluate(el => getComputedStyle(el).backgroundColor), await footer.evaluate(el => getComputedStyle(el).backgroundColor))
      }
      async function open() { await page.locator('.ent-theme-trigger').click() }
      await open()
      await page.locator('.ent-theme-presets button').nth(2).click()
      await active('minimal-white')
      await page.locator('.ent-theme-modes button').nth(1).click()
      const measure = await page.locator('input[type=color]').evaluate(async (input: HTMLInputElement) => {
        let paints = 0
        const node = document.querySelector('[data-entertainment-theme]')!
        const observer = new MutationObserver(records => { paints += records.length })
        observer.observe(node, { attributes: true, attributeFilter: ['data-entertainment-theme'] })
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        for (let i = 0; i < 60; ++i) {
          set.call(input, '#' + (0xb81251 + i).toString(16))
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
        await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))
        observer.disconnect()
        return { paints, final: input.value }
      })
      assert.equal(measure.final, '#b8128c')
      assert.ok(measure.paints > 0 && measure.paints <= 2, JSON.stringify(measure))
      await active('#b8128c')
      if (evidence) await page.screenshot({path: join(evidence, `entertainment-${width}-live-picker.png`)})
      await page.locator('.ent-theme-panel-header button').click()
      await go('forum')
      assert.equal(await footer.getAttribute('data-entertainment-footer'), null)
      await go('games')
      await active('#b8128c')
      assert.deepEqual(saves, ['minimal-white'], 'the second write must wait for the slow first write')
      const lastResponse = page.waitForResponse(r => r.url().endsWith('/api/profile/entertainment-theme') && r.request().method() === 'PATCH' && r.request().postDataJSON().theme === '#b8128c')
      releaseFirst()
      await lastResponse
      assert.deepEqual(saves, ['minimal-white', '#b8128c'])
      await go('legacy')
      await active('#b8128c')
      if (evidence) {
        await footer.scrollIntoViewIfNeeded()
        await page.screenshot({path: join(evidence, `entertainment-${width}-reentered-footer.png`)})
      }
      await go('paper')
      assert.equal(await footer.getAttribute('data-entertainment-footer'), null)
      assert.equal(await root.count(), 0)
      viewer = 'b'
      await go('account B')
      await go('games')
      assert.equal(await root.count(), 0)
      assert.equal(await footer.getAttribute('data-entertainment-footer'), null)
      assert.equal(database.get('a'), '#b8128c')
      assert.equal(database.get('b'), undefined)
      await context.close()
    } finally { await browser.close() }
  }
})
