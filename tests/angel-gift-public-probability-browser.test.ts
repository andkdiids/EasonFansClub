import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell, productionCss } from './fixtures/post-detail-harness'

test('Angel Gift public probability panel is mounted only on the published campaign view', async () => {
  const src=await readFile(join(process.cwd(),'components/AngelGiftClient.tsx'),'utf8')
  assert.match(src, /campaign\.status !== 'ACTIVE' \|\| campaign\.probabilityPublic !== true/)
  assert.match(src, /campaign\.prizes\.filter/)
  assert.match(src, /prize\.badge\?\.locked !== true/)
  assert.match(src, /<PublishedProbabilityPanel key=\{campaign\.id\} campaign=\{campaign\} \/>/)
})

test('Angel Gift actual public probability panel: opt-in and no hidden or scheduled data', {skip:process.env.ANGEL_GIFT_PROBABILITY_BROWSER_QA!=='1', timeout:120000}, async()=>{
  const bundle=await buildFixtureBundle(`import {createRoot} from 'react-dom/client';import {PublishedProbabilityPanel} from './components/AngelGiftClient';const root=createRoot(document.getElementById('root'));(window as any).show=(input:any)=>root.render(<PublishedProbabilityPanel campaign={input}/>);`)
  const css=await productionCss()
  const fixture={id:'public-test',status:'ACTIVE',probabilityPublic:true,prizes:[{id:'one',name:'公开奖品A',probability:17.5,badge:{locked:false}},{id:'two',name:'公开奖品B',probability:0.1234},{id:'locked',name:'LOCKED_SENTINEL',probability:6,badge:{locked:true}},{id:'missing',name:'PRIVATE_SENTINEL',probability:null}],cabinet:[{name:'CABINET_SENTINEL',probability:88}]}
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{for(const width of [320,390,1280])for(const theme of ['day','midnight']){
      const context=await browser.newContext({viewport:{width,height:800}})
      try{
        await serveShell(context,css+'\n'+bundle.css)
        const page=await context.newPage()
        await page.goto('http://post-qa.test/')
        await page.evaluate(t=>document.documentElement.dataset.theme=t,theme)
        await page.addScriptTag({content:bundle.js})
        const show=async (data:unknown)=>page.evaluate(value=>(window as unknown as {show:(input:unknown)=>void}).show(value),data)
        await show(fixture)
        const panel=page.locator('[data-published-probabilities]')
        await panel.getByText('公開概率',{exact:true}).waitFor()
        await panel.locator('summary').click()
        await panel.getByText('17.5%',{exact:true}).waitFor()
        await panel.getByText('0.1234%',{exact:true}).waitFor()
        assert.equal(await panel.locator('li').count(),2)
        for(const text of ['LOCKED_SENTINEL','PRIVATE_SENTINEL','CABINET_SENTINEL']) assert.equal(await page.getByText(text,{exact:true}).count(),0)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
        await show({...fixture,probabilityPublic:false})
        await panel.waitFor({state:'detached'})
        await show({...fixture,status:'SCHEDULED'})
        await page.waitForTimeout(75); assert.equal(await panel.count(),0)
        await show({...fixture,prizes:[{id:'none',name:'PRIVATE_SENTINEL',probability:null}]})
        await page.waitForTimeout(75); assert.equal(await panel.count(),0)
        await show({...fixture,id:'new-round',prizes:[{id:'changed',name:'第二期',probability:74}]})
        await panel.locator('summary').waitFor(); await panel.locator('summary').click()
        await panel.getByText('74%',{exact:true}).waitFor()
        assert.equal(await panel.getByText('17.5%',{exact:true}).count(),0)
      }finally{await context.close()}
    }}finally{await browser.close()}
  }
})
