import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { chromium, webkit } from 'playwright'

const req = createRequire(process.cwd() + '/package.json')
const run = process.env.SHUN_PACK_BROWSER_QA === '1' ? test : test.skip

run('pack confirmation/cancel/retry/result in Chromium and WebKit with mocked settlement', async () => {
  const esbuild = createRequire(req.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ outputFiles: { path: string; text: string }[] }>
  }
  const { outputFiles } = await esbuild.build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { ShunPackCard } from './app/shun-master/ShunPackCard';
        function App() {
          const [balance,setBalance] = React.useState(148);
          const [quota,setQuota] = React.useState({weekKey:'2026-12-07',weeklyLimit:3,purchased:0,remaining:3});
          return <><div id="shell" style={{height:270,overflow:'auto'}}>
            <div style={{height:220}} />
            <ShunPackCard iconPaths={{FRIEND_GIFT:'M2 2h20v20H2z'}} offer={{name:'顺手随机道具包',price:74,total:11,revision:'a'.repeat(64),quota}}
              onReceipt={(result)=>{setBalance(result.balance);setQuota(result.quota)}} />
            <div style={{height:600}} />
          </div><span>余额：{balance}</span></>;
        }
        createRoot(document.getElementById('root')).render(<App />);
      `,
      resolveDir: process.cwd(), loader: 'tsx',
    },
    write: false, bundle: true, outdir: 'capture', jsx: 'automatic', format: 'iife',
    external: ['/decorations/*'], loader: { '.css': 'local-css' }, define: { 'process.env.NODE_ENV': '"production"' },
  })
  const js = outputFiles.find((file) => file.path.endsWith('.js'))!.text
  const css = outputFiles.find((file) => file.path.endsWith('.css'))!.text
  for (const [type, width] of [[chromium, 1280], [chromium, 360], [webkit, 375]] as const) {
    const browser = await type.launch({ headless: true })
    try {
      const page = await browser.newPage({ viewport: { width, height: 720 }, hasTouch: width < 600 })
      const writes: string[] = []
      await page.route('http://127.0.0.1:18442/**', async (route) => {
        if (route.request().method() === 'GET') {
          return route.fulfill({ contentType: 'text/html;charset=UTF-8',
            body: '<div id="root"></div><style>' + css + '</style>' })
        }
        const payload = route.request().postDataJSON() as { requestKey: string }
        writes.push(payload.requestKey)
        if (writes.length === 1) return route.fulfill({ status: 503, json: { message: '暂时无法确认购买结果，请重试。' } })
        if (writes.length === 3) return route.fulfill({ status: 409, json: { code: 'WEEKLY_LIMIT', message: '本周购买次数已用完。', quota: { weekKey: '2026-12-07', weeklyLimit: 3, purchased: 3, remaining: 0 } } })
        return route.fulfill({ json: { purchase: { id: 'fixture', balance: 74, total: 11, quota: { weekKey: '2026-12-07', weeklyLimit: 3, purchased: 1, remaining: 2 }, inventory: [],
          awards: [{ code: 'TRUST', name: '信任', rarity: '专属', quantity: 11 }] } } })
      })
      await page.goto('http://127.0.0.1:18442/')
      await page.addScriptTag({ content: js })
      await page.getByRole('button', { name: '74挂号费' }).waitFor()
      await page.getByText('本周剩余 3/3 次').waitFor()
      await page.locator('#shell').evaluate((element) => { element.scrollTop = 180 })
      await page.getByRole('button', { name: '74挂号费' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText('共11个随机道具，是否确定购买？').waitFor()
      const box = await dialog.boundingBox()
      assert.ok(box && Math.abs(box.x + box.width / 2 - width / 2) < 3)
      await dialog.getByRole('button', { name: '再想想' }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(writes.length, 0)
      await page.getByRole('button', { name: '74挂号费' }).click()
      await dialog.getByRole('button', { name: '关闭', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(writes.length, 0)
      await page.getByRole('button', { name: '74挂号费' }).click()
      await dialog.getByRole('button', { name: '确定', exact: true }).click()
      await dialog.getByRole('alert').waitFor()
      await page.getByText('余额：148').waitFor()
      await dialog.getByRole('button', { name: '确定', exact: true }).click()
      await dialog.getByRole('heading', { name: '本次获得' }).waitFor()
      await dialog.getByText('×11').waitFor()
      await page.getByText('余额：74').waitFor()
      await page.getByText('本周剩余 2/3 次').waitFor()
      assert.equal(writes.length, 2)
      assert.equal(writes[0], writes[1])
      await dialog.getByRole('button', { name: '返回百宝箱' }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await page.locator('#shell').evaluate((element) => element.scrollTop), 180)
      await page.getByRole('button', { name: '74挂号费' }).click()
      await dialog.getByRole('button', { name: '确定', exact: true }).click()
      await dialog.getByText('本周购买次数已用完。').waitFor()
      assert.equal(await dialog.getByRole('button', { name: '确定', exact: true }).isDisabled(), true)
      await dialog.getByRole('button', { name: '关闭', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      const soldOut = page.getByRole('button', { name: '本周已售罄' })
      assert.equal(await soldOut.isDisabled(), true)
      await page.getByText('本周剩余 0/3 次').waitFor()
      await page.getByText('余额：74').waitFor()
      assert.equal(writes.length, 3)
    } finally {
      await browser.close()
    }
  }
})

run('exclusive challenge confirmation, retries and private result in Chromium and WebKit', async () => {
  const esbuild = createRequire(req.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ outputFiles: { path: string; text: string }[] }>
  }
  const { outputFiles } = await esbuild.build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { ShunChallengeLetter, ShunChallengeStart } from './app/shun-master/ShunChallengeLetter';
        function App() {
          const [id, setId] = React.useState('');
          const [ready, setReady] = React.useState(false);
          return id ? <ShunChallengeLetter id={id} onClose={()=>setId('')} onResult={()=>setReady(true)} />
            : ready ? <p>结果已同步</p> : <ShunChallengeStart kind={location.search.includes('hands') ? 'GUESS_AFFECTION' : 'TRUST'}
                onBack={()=>setReady(true)} onStarted={setId} />;
        }
        createRoot(document.getElementById('root')).render(<App />);
      `,
      resolveDir: process.cwd(), loader: 'tsx',
    },
    write: false, bundle: true, outdir: 'capture', jsx: 'automatic', format: 'iife',
    external: ['/decorations/*'], loader: { '.css': 'local-css' }, define: { 'process.env.NODE_ENV': '"production"' },
  })
  const js = outputFiles.find(file => file.path.endsWith('.js'))!.text
  const css = outputFiles.find(file => file.path.endsWith('.css'))!.text
  for (const [type, width] of [[chromium, 1280], [chromium, 360], [webkit, 375]] as const) {
    const browser = await type.launch()
    try {
      const page = await browser.newPage({ viewport: { width, height: 720 }, hasTouch: width < 600 })
      const writes: Array<{ op: string; choice: string; requestKey?: string; targetId?: string }> = []
      const challenge = { id: 'fixture-challenge', kind: 'TRUST', round: 1, expiresAt: '2026-12-12T03:59:00Z' }
      const serverNow = Date.parse('2026-12-11T16:00:00Z')
      await page.route('http://127.0.0.1:18442/**', async route => {
        const request = route.request()
        if (new URL(request.url()).pathname === '/') return route.fulfill({
          contentType: 'text/html;charset=UTF-8', body: '<div id="root"></div><style>' + css + '</style>',
        })
        if (request.method() === 'GET') return route.fulfill({ json: { serverNow, challenge: { ...challenge,
          status: 'WAITING', viewerChoice: null, ownDelta: null } } })
        const data = request.postDataJSON() as typeof writes[number]
        writes.push(data)
        if (writes.length === 1) return route.fulfill({ status: 503, json: { code: 'UNAVAILABLE' } })
        return route.fulfill({ json: { serverNow, challenge: { ...challenge,
          ...(data.op === 'start' ? { status: 'WAITING', viewerChoice: 'KEEP', ownDelta: null } :
            { status: 'SETTLED', viewerChoice: 'SPLIT', peerChoice: 'KEEP', ownDelta: -7 }),
        } } })
      })
      await page.goto('http://127.0.0.1:18442/')
      await page.addScriptTag({ content: js })
      assert.equal(await page.getByRole('button', { name: '确认发起' }).isDisabled(), true)
      await page.getByRole('button', { name: '独吞', exact: true }).click()
      assert.equal(writes.length, 0)
      await page.getByRole('button', { name: '确认发起' }).click()
      await page.getByRole('alert').waitFor()
      assert.equal(await page.getByRole('button', { name: '平分', exact: true }).isDisabled(), true)
      await page.getByRole('button', { name: '重试确认' }).click()
      assert.deepEqual(writes.slice(0, 2), [writes[0], writes[0]])
      assert.equal(Object.hasOwn(writes[1], 'targetId'), false)
      const dialog = page.getByRole('dialog')
      await dialog.getByText('双方完成前', { exact: false }).waitFor()
      assert.equal(await dialog.getByText('对方：独吞', { exact: false }).count(), 0)
      await dialog.getByText(/剩余时间：11:5[89]:\d\d/).waitFor()
      const bounds = await dialog.boundingBox()
      assert.ok(bounds && Math.abs(bounds.x + bounds.width / 2 - width / 2) < 3)
      await dialog.getByRole('button', { name: '平分', exact: true }).click()
      await dialog.getByText('你的选择：平分 · 对方：独吞').waitFor()
      await dialog.getByText('挂号费变化：-7').waitFor()
      assert.equal(await dialog.getByText(/剩余时间：/).count(), 0)
      await dialog.getByRole('button', { name: '关闭', exact: true }).click()
      await page.getByText('结果已同步').waitFor()
      await page.goto('http://127.0.0.1:18442/?hands=1')
      await page.addScriptTag({content: js})
      const handButtons = page.locator('[data-hand-choices] button')
      assert.equal(await handButtons.count(), 3)
      const positions = await Promise.all([0,1,2].map(index=>handButtons.nth(index).boundingBox()))
      assert.ok(positions.every(box=>box && Math.abs(box.y - positions[0]!.y) < 1))
      assert.equal(await page.getByRole('button',{name:'剪刀',exact:true}).locator('svg').count(),1)
      assert.equal(await page.getByRole('button',{name:'石头',exact:true}).locator('svg').count(),1)
      assert.equal(await page.getByRole('button',{name:'布',exact:true}).locator('svg').count(),1)
      await page.locator('[data-hand-choices]').evaluate(el => {
        const box = el as HTMLElement
        box.style.setProperty('--primary', '#1369d4')
        box.style.setProperty('--surface-subtle', '#282828')
        box.style.setProperty('--foreground', '#eeeeee')
        box.style.setProperty('--border', '#8f8f8f')
      })
      const getStates = () => handButtons.evaluateAll(buttons => buttons.map(button => ({
        selected: button.getAttribute('aria-pressed'),
        color: getComputedStyle(button).color,
        background: getComputedStyle(button).backgroundColor,
        border: getComputedStyle(button).borderTopColor,
      })))
      const initial = await getStates()
      assert.deepEqual(initial.map(state => state.selected), ['false','false','false'])
      assert.ok(initial.every(state => state.color === initial[0].color && state.background === initial[0].background && state.border === initial[0].border))
      for (const name of ['剪刀','石头','布','石头']) {
        const control = page.getByRole('button', {name, exact:true})
        if (width < 600) await control.tap()
        else await control.click()
        const states = await getStates()
        const selectedIndex = ['剪刀','石头','布'].indexOf(name)
        assert.deepEqual(states.map(state=>state.selected), [0,1,2].map(i=>String(i===selectedIndex)))
        assert.notEqual(states[selectedIndex].border, initial[selectedIndex].border, 'selection emphasis must follow the clicked hand')
        assert.ok(states.every((state,i)=> i===selectedIndex || state.border===initial[i].border))
        assert.equal(writes.length, 3, 'changing hands must not start a real challenge')
      }
    } finally { await browser.close() }
  }
})
