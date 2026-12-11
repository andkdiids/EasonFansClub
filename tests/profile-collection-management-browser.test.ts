import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'
test('real profile collection controls work with no collections and stay owner only', { skip: process.env.PROFILE_COLLECTION_BROWSER_QA !== '1', timeout: 90_000 }, async () => {
const bundle = await buildFixtureBundle("import {useState} from 'react'; import {createRoot} from 'react-dom/client'; import {ProfilePostCollectionCards} from './components/ProfilePostGroups'; const url=new URL(location.href); function App(){const [groups,setGroups]=useState(url.searchParams.has('empty')?[]:[{id:'g1',name:'合集一',sortOrder:0,postCount:1},{id:'g2',name:'合集二',sortOrder:1,postCount:1}]);const [active,setActive]=useState('g1');return <><ProfilePostCollectionCards groups={groups} uid=\"10001\" activeGroupId={active} isSelf={!url.searchParams.has('visitor')} onSelect={setActive} onChanged={()=>setGroups(window.__groups||groups)}/><output id=\"active\">{active}</output></>};createRoot(document.getElementById('root')).render(<App/>);")
const css = (await productionCss()) + '\n' + bundle.css
for(const [engine,width] of [[chromium,1280],[webkit,390]] as const){
const browser=await engine.launch()
try {
 let privatePayload: unknown
 const context=await browser.newContext({viewport:{width,height:800}})
 await context.route('http://post-qa.test/**',async route=>{
   const url=new URL(route.request().url())
   if(url.pathname==='/profile')return route.fulfill({body:'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body><div id="root"></div></body></html>',contentType:'text/html'})
   if (url.pathname==='/api/profile/post-groups' && route.request().method()==='POST') {
     privatePayload=route.request().postDataJSON()
     return route.fulfill({json:{group:{...(privatePayload as object),id:'g1',sortOrder:0,postCount:0}}})
   }
   const group=url.searchParams.get('groupId')
   if(url.pathname.endsWith('public-modules'))return route.fulfill({json:{items:[{id:group+'post',title:group==='g1'?'封面甲':'封面乙'}]}})
   return route.fulfill({json:{ok:true}})
 })
 const page=await context.newPage()
 page.setDefaultTimeout(8000)
 await page.goto('http://post-qa.test/profile?empty')
 await page.addScriptTag({content:"window.__groups=[{id:'g1',name:'已新建',description:'测试简介',visibility:'PRIVATE',sortOrder:0,postCount:0}]"})
 await page.addScriptTag({content:bundle.js})
 await page.getByRole('button',{name:'新建合集',exact:true}).click()
 await page.locator('form input').fill('已新建')
 await page.getByRole('textbox',{name:'合集简介'}).fill('测试简介')
 await page.getByRole('dialog',{name:'新建合集'}).getByRole('button',{name:'仅自己可见',exact:true}).click()
 await page.getByRole('dialog',{name:'新建合集'}).getByRole('button',{name:'创建',exact:true}).click()
 await page.getByRole('button',{name:/已新建.*私密/}).waitFor()
 assert.deepEqual(privatePayload,{name:'已新建',description:'测试简介',visibility:'PRIVATE'})
 await page.getByText('测试简介',{exact:true}).waitFor()
 await page.goto('http://post-qa.test/profile')
 await page.addScriptTag({content:bundle.js})
 await page.getByRole('button',{name:'设置合集封面',exact:true}).click()
 await page.getByRole('button',{name:/封面甲/}).waitFor()
 await page.locator('.profile-collection-cover-picker select').selectOption('g2')
 await page.getByRole('button',{name:/封面乙/}).waitFor()
 assert.equal(await page.getByRole('button',{name:/封面甲/}).count(),0)
 await page.getByRole('button',{name:'管理合集',exact:true}).click()
 await page.getByRole('button',{name:'删除',exact:true}).first().click()
 await page.getByText('删除“合集一”？帖子不会被删除，并会变为未分组。').waitFor()
 await page.getByRole('button',{name:'取消',exact:true}).click()
 await page.getByRole('button',{name:'删除',exact:true}).first().click()
 await page.getByRole('button',{name:'删除合集',exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('#active')?.textContent==='__ungrouped__')
 await page.goto('http://post-qa.test/profile?visitor')
 await page.addScriptTag({content:bundle.js})
 await page.getByRole('button',{name:/合集一/}).waitFor()
 assert.equal(await page.getByRole('button',{name:/新建合集|管理合集|设置合集封面/}).count(),0)
 console.log('PASS Collection UI '+engine.name()+' '+width)
 await context.close()
}finally{await browser.close()}}

})
