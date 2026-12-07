import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import React, { useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import { BadgeCenterTabs } from './components/BadgeCenterTabs'
  function Shell() {
    const [tab,setTab]=useState('all')
    const [scope,setScope]=useState('test:one')
    window.switchBadgeAccount=()=>setScope('test:two')
    window.fixtureNavigate=(href)=>{
      history.pushState({}, '', href)
      setTab(location.pathname === '/badges/tasks' ? 'tasks' : location.pathname === '/badges/year-in-review' ? 'review' : 'all')
    }
    return <><div className="site-header-frame" style={{position:'sticky',top:0,height:66,zIndex:15}}>网站导航</div>
      <main className="badge-center-page"><h1 style={{height:128}}>展览馆</h1>
        <BadgeCenterTabs active={tab} scope={scope}/><div id="long-content" style={{height:2200}}>{tab}</div>
      </main></>
  }
  history.replaceState({}, '', '/badges?series=concert')
  createRoot(document.getElementById('root')).render(<Shell />)
`

const fixtureLink = `
  export default function Link({ href, onClick, scroll, ...props }) {
    return <a {...props} href={href} onClick={(event) => {
      onClick?.(event)
      if (event.defaultPrevented || event.metaKey || event.ctrlKey) return
      event.preventDefault()
      window.fixtureNavigate(href)
      if (scroll !== false) window.scrollTo(0, 0)
    }} />
  }
`

test('badge center restores independent positions and filters below the actual header', { skip: process.env.BADGE_CENTER_QA !== '1', timeout: 60_000 }, async () => {
  const bundle = await buildFixtureBundle(entry, new Map([[resolve('tests/fixtures/memoir-browser-link.tsx'), fixtureLink]]))
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 775 }, reducedMotion: 'reduce' })
    await serveShell(context, (await productionCss()) + bundle.css)
    const page = await context.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({ content: bundle.js })
    const nav = page.getByRole('navigation', { name: '勋章中心导航' })
    await nav.waitFor()
    await nav.evaluate((node) => { Object.defineProperty(node, 'testPersistentNode', { value: true }) })
    await page.evaluate(() => window.scrollTo(0, 515))
    assert.ok(Math.abs((await nav.boundingBox())!.y - 66) <= 1)
    await nav.getByRole('link', { name: '任务' }).click()
    await page.waitForFunction(() => location.pathname.endsWith('/tasks') && window.scrollY === 0)
    await page.evaluate(() => window.scrollTo(0, 760))
    await nav.getByRole('link', { name: '全部' }).click()
    await page.waitForFunction(() => location.search === '?series=concert' && window.scrollY === 515)
    await nav.getByRole('link', { name: '任务' }).click()
    await page.waitForFunction(() => window.scrollY === 760)
    await page.waitForFunction(() => document.querySelector('[data-badge-tab-index="1"]') !== null)
    assert.equal(await nav.evaluate((node) => Reflect.get(node, 'testPersistentNode')), true)
    await page.evaluate(() => Reflect.get(window, 'switchBadgeAccount')())
    await page.waitForFunction(() => document.querySelector('.badge-center-tab')?.getAttribute('href') === '/badges')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    await context.close()
  } finally { await browser.close() }
})