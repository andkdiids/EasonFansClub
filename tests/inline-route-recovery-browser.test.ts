import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

test('route recovery keeps the shell and retries locally; packet 503 retains the live form', {
  skip: process.env.ROUTE_RECOVERY_BROWSER_QA !== '1', timeout: 120_000,
}, async () => {
  const bundle = await buildFixtureBundle(`
    import { Component, useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import RootError from './app/error'
    import PacketError from './app/material-redemptions/redeem/packet/error'
    import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'
    class Boundary extends Component {
      state = { error: null }
      static getDerivedStateFromError(error) { return { error } }
      render() {
        const Fallback = this.props.fallback
        return this.state.error ? <Fallback error={this.state.error} reset={() => {
          this.props.onReset(); this.setState({ error: null })
        }} /> : this.props.children
      }
    }
    function MayFail({fail, children}) {
      if(fail)throw Object.assign(new Error('simulated render failure'),{digest:'fixture'})
      return children
    }
    function Fixture() {
      const packet=location.pathname.endsWith('/packet')
      const shell=!packet
      const [fail,setFail]=useState(false)
      const [value,setValue]=useState('')
      return <>
        {shell && <nav aria-label="主导航">主站导航</nav>}
        <button onClick={()=>setFail(true)}>制造渲染异常</button>
        {shell && <input aria-label="原有内容" value={value} onChange={e=>setValue(e.target.value)}/>}
        <Boundary fallback={packet ? PacketError : RootError} onReset={()=>setFail(false)}>
          <MayFail fail={fail}>{packet ? <PacketClient/> : <p>原页面内容</p>}</MayFail>
        </Boundary>
        {shell && <nav aria-label="底部导航">底部导航</nav>}
      </>
    }
    createRoot(document.querySelector('#root')).render(<Fixture/>)
  `)
  for(const engine of [chromium, webkit]){
    const browser=await engine.launch()
    try {
      const context=await browser.newContext({viewport:{width:390,height:800}})
      await context.route('**/*', route=>route.fulfill({
        contentType:'text/html; charset=utf-8', body:'<!doctype html><div id="root"></div>',
      }))
      let requests=0
      await context.route('**/api/redemption-codes/packets',async route=>{
        requests++
        await route.fulfill({status:503,headers:{'Retry-After':'3'},json:{code:'PACKET_BUSY',message:'busy'}})
      })
      const page=await context.newPage()
      let navigations=0
      page.on('framenavigated', frame=>{if(frame===page.mainFrame())navigations++})
      for(const packet of [false,true]){
        const url='http://recovery-qa.test'+(packet?'/material-redemptions/redeem/packet':'/forum')
        await page.goto(url)
        await page.addScriptTag({content:'window.__name=fn=>fn'})
        await page.addStyleTag({content:bundle.css})
        await page.addScriptTag({content:bundle.js})
        const baseline=navigations
        if(packet){
          const password=page.getByLabel('红包口令')
          await password.fill('本机合成口令')
          await page.getByRole('button',{name:'开',exact:true}).click()
          await page.getByRole('alert').waitFor()
          assert.equal(await password.inputValue(),'本机合成口令')
          assert.equal(await page.getByRole('button',{name:'重试',exact:true}).count(),0)
          assert.equal(requests,1)
        }else{
          await page.getByLabel('原有内容').fill('保留输入')
        }
        await page.getByRole('button',{name:'制造渲染异常'}).click()
        const fallback=page.getByRole('alert').getByRole('button',{name:'重试',exact:true})
        await fallback.waitFor()
        if(!packet){
          assert.equal(await page.getByRole('navigation',{name:'主导航'}).isVisible(),true)
          assert.equal(await page.getByRole('navigation',{name:'底部导航'}).isVisible(),true)
          assert.equal(await page.getByLabel('原有内容').inputValue(),'保留输入')
        }
        await fallback.click()
        if(packet)await page.getByLabel('红包口令').waitFor()
        else await page.getByText('原页面内容').waitFor()
        assert.equal(page.url(),url)
        assert.equal(navigations,baseline)
      }
    }finally{await browser.close()}
  }
})
