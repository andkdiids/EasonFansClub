import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

const entry = "import {createRoot} from 'react-dom/client';import {AdminCheckInMakeup} from './app/admin/checkin-makeup/AdminCheckInMakeup';import {AdminCheckInMakeupRecords} from './app/admin/checkin-makeup/AdminCheckInMakeupRecords';createRoot(document.getElementById('root')).render(<><AdminCheckInMakeup/><AdminCheckInMakeupRecords/></>);"

test('admin makeup date options remain browser-only and server uses the same values',async()=>{
  const client=await readFile(join(process.cwd(),'app/admin/checkin-makeup/AdminCheckInMakeup.tsx'),'utf8')
  const options=await readFile(join(process.cwd(),'lib/admin-checkin-makeup-options.ts'),'utf8')
  const server=await readFile(join(process.cwd(),'lib/admin-checkin-makeup.ts'),'utf8')
  assert.match(client,/from '@\/lib\/admin-checkin-makeup-options'/)
  assert.doesNotMatch(client,/from '@\/lib\/admin-checkin-makeup'/)
  assert.doesNotMatch(options,/^\s*import\s/m)
  assert.match(server,/from '@\/lib\/admin-checkin-makeup-options'/)
})
test('actual admin makeup search, range and history render on Chromium and WebKit without database code in browser',{skip:process.env.ADMIN_MAKEUP_BROWSER_QA!=='1',timeout:120000},async()=>{
  const bundle=await buildFixtureBundle(entry)
  assert.doesNotMatch(bundle.js,/PrismaClient is unable to run in this browser environment/)
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{for(const width of [390,1280]){
      const context=await browser.newContext({viewport:{width,height:800}})
      try{
        await serveShell(context,'')
        const user={id:'synthetic-qa-user',uid:999901,nickname:'QA only',points:100}
        const days:number[]=[]
        let writes=0
        await context.route('http://post-qa.test/api/admin/checkin-makeup**',route=>{
          const req=route.request(),url=new URL(req.url())
          if(req.method()!=='GET'){writes++;return route.abort()}
          if(url.pathname.endsWith('/records'))return route.fulfill({json:{records:[],total:0,page:1,pageSize:20,totalPages:1}})
          if(url.searchParams.has('q'))return route.fulfill({json:{users:[user]}})
          const rangeDays=Number(url.searchParams.get('rangeDays'));days.push(rangeDays)
          return route.fulfill({json:{user:{...user,createdDateKey:'2026-01-01'},rangeDays,startDateKey:'2026-10-01',todayKey:'2027-01-02',eligibleMissingDates:['2027-01-01','2026-12-31'],recentCheckIns:[]}})
        })
        const page=await context.newPage();const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message))
        await page.goto('http://post-qa.test/')
        await page.addScriptTag({content:bundle.js})
        await page.getByRole('heading',{name:'补签记录'}).waitFor()
        await page.getByPlaceholder('昵称 / 用户名 / E院ID').fill('999901')
        await page.getByRole('button',{name:'搜索用户'}).click()
        const select=page.getByLabel('漏签查询范围')
        await page.getByRole('group',{name:'选择多个漏签日期'}).waitFor()
        assert.equal(await select.inputValue(),'90')
        assert.deepEqual(await select.locator('option').evaluateAll(els=>els.map(el=>(el as HTMLOptionElement).value)),['30','90','180'])
        await select.selectOption('180')
        await page.waitForFunction(()=>!document.querySelector('select')?.disabled)
        await page.getByRole('group',{name:'选择多个漏签日期'}).waitFor()
        assert.deepEqual(days,[90,180])
        await page.getByRole('checkbox').first().check()
        await page.getByPlaceholder('系统异常 / 客服补偿 / 数据修复 / 其他详细原因').fill('isolated test')
        assert.equal(await page.getByRole('button',{name:'确认补签 1 天'}).isEnabled(),true)
        assert.deepEqual(errors,[])
        assert.equal(writes,0,'read-only fixture must not submit')
      }finally{await context.close()}
    }}finally{await browser.close()}
  }
})
