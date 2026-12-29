import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry=`
import React from 'react'
import {createRoot} from 'react-dom/client'
import {AdminManager} from './app/admin/admins/AdminManager'
const make=(uid,permissions=[],role='ADMIN')=>({id:'fixture-'+uid,uid,nickname:'Fixture '+uid,displayName:null,avatarUrl:null,email:'fixture-'+uid+'@example.invalid',phone:null,role,createdAt:'2026-01-01T00:00:00Z',version:'2026-01-01T00:00:00.000Z',permissions,canPlayFullMusic:false})
const admins=[make(90),make(10,['post_manage']),make(1,[],'SUPER_ADMIN'),make(2),...Array.from({length:24},(_,i)=>make(i+100))]
createRoot(document.getElementById('root')).render(<main className="flat-page"><AdminManager admins={admins} searchUsers={[{...admins[3],status:'ACTIVE'},{...make(500,[],'USER'),status:'ACTIVE'}]} query="fixture" logs={[]} canManageUserRewardPermission actorId="fixture-1" actorPermissions={[]} /></main>)
`

test('real admin manager: numeric UID order, expand and search persistence, hidden batch deltas, confirmation and failure', {
  skip:process.env.ADMIN_PERMISSIONS_BULK_BROWSER_QA!=='1',timeout:100_000,
},async()=>{
  const bundle=await buildFixtureBundle(entry)
  const css=await productionCss()+bundle.css
  const output=process.env.ADMIN_PERMISSIONS_BULK_QA_OUTPUT
  if(output)await mkdir(output,{recursive:true})
  for(const [name,provider] of [['chromium',chromium],['webkit',webkit]] as const){
    const browser=await provider.launch()
    try{
      for(const width of [320,1280]){
        for(const theme of ['day','midnight']){
          const ctx=await browser.newContext({viewport:{width,height:850},colorScheme:theme==='day'?'light':'dark'})
          try{
            const requests:unknown[]=[]
            let fail=true
            await serveShell(ctx,css)
            await ctx.route('**/api/admin/admins/permissions/bulk',route=>{
              const payload=route.request().postDataJSON()
              requests.push(payload)
              if(fail){fail=false;return route.fulfill({status:409,json:{message:'管理员权限已更新'}})}
              return route.fulfill({json:{message:'功能权限已保存',updated:payload.changes.map((change:{userId:string;enabled:boolean;permissions?:{permissionKey:string;enabled:boolean}[]})=>({userId:change.userId,enabled:change.enabled,permissions:change.permissions,version:'2026-01-02T00:00:00.000Z'}))}})
            })
            const page=await ctx.newPage()
            await page.goto('http://post-qa.test/')
            await page.evaluate(value=>{document.documentElement.dataset.theme=value},theme)
            await page.addScriptTag({content:bundle.js})
            const headers=page.locator('.personHeader')
            await headers.first().waitFor()
            assert.match(await headers.nth(0).innerText(),/UID 00001/)
            assert.match(await headers.nth(1).innerText(),/UID 00002/)
            assert.match(await headers.nth(2).innerText(),/UID 00010/)
            assert.equal(await page.locator('.personBody').count(),0)
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
            if(output)await page.screenshot({path:join(output,name+'-'+width+'-'+theme+'-collapsed.png')})
            const search=page.getByLabel('搜索现有管理员')
            await search.fill('00002')
            const user2=headers.filter({hasText:'UID 00002'})
            await user2.click()
            const permission=page.locator('.permissionGrid label').filter({hasText:'帖子管理'}).getByRole('checkbox')
            await permission.check()
            await user2.click()
            await search.fill('00010')
            await search.fill('00002')
            await user2.click()
            assert.equal(await permission.isChecked(),true)
            await page.getByRole('button',{name:'按功能管理'}).click()
            assert.equal(await page.getByRole('checkbox',{name:'帖子管理',exact:true}).isChecked(),false)
            await page.getByRole('checkbox',{name:'帖子管理',exact:true}).check()
            await search.fill('')
            await page.getByRole('checkbox',{name:'Fixture 2 的功能权限',exact:true}).check()
            await page.getByRole('checkbox',{name:'Fixture 10 的功能权限',exact:true}).uncheck()
            await search.fill('00010')
            assert.equal(await page.getByRole('checkbox',{name:'Fixture 2 的功能权限',exact:true}).count(),0)
            await page.getByRole('button',{name:'统一保存（2）'}).click()
            assert.equal(requests.length,0)
            const review=page.getByRole('group',{name:'确认批量权限修改'})
            assert.match(await review.innerText(),/Fixture 2/)
            assert.match(await review.innerText(),/Fixture 10/)
            if(output)await page.screenshot({path:join(output,name+'-'+width+'-'+theme+'-confirm.png')})
            await review.getByRole('button',{name:'确认保存'}).click()
            await page.getByRole('alert').waitFor()
            assert.equal(requests.length,1)
            await review.getByRole('button',{name:'确认保存'}).click()
            await page.getByText('功能权限已保存',{exact:true}).waitFor()
            assert.equal(requests.length,2)
            const payload=requests[1] as {permissionKey:string;changes:{userId:string;expectedEnabled:boolean;enabled:boolean}[]}
            assert.equal(payload.permissionKey,'post_manage')
            assert.deepEqual(payload.changes.map(change=>[change.userId,change.expectedEnabled,change.enabled]).sort(),[['fixture-10',true,false],['fixture-2',false,true]])
            await search.fill('')
            assert.equal(await page.getByRole('checkbox',{name:'Fixture 2 的功能权限',exact:true}).isChecked(),true)
            assert.equal(await page.getByRole('checkbox',{name:'Fixture 10 的功能权限',exact:true}).isChecked(),false)
            assert.equal(await page.getByRole('checkbox',{name:'Fixture 1 的功能权限',exact:true}).isDisabled(),true)
            await page.getByRole('button',{name:'按管理员查看'}).click()
            await search.fill('00002')
            assert.equal(await user2.getAttribute('aria-expanded'),'true')
            assert.equal(await permission.isChecked(),true)
            await page.getByRole('button',{name:'按功能管理'}).click()
            await page.getByRole('checkbox',{name:'回复管理',exact:true}).check()
            await search.fill('00010')
            assert.equal(await page.getByRole('checkbox',{name:'Fixture 2 的功能权限',exact:true}).count(),0)
            await page.getByRole('button',{name:'全选当前搜索结果（1）'}).click()
            await page.getByRole('button',{name:'统一保存（1）'}).click()
            assert.match(await review.innerText(),/Fixture 10/)
            assert.doesNotMatch(await review.innerText(),/Fixture 123/)
            await page.getByRole('button',{name:'取消批量修改'}).click()
            // Select all means every eligible admin, not merely the filtered list.
            await page.getByRole('button',{name:/全选可修改管理员/}).click()
            await page.getByRole('button',{name:'统一保存（27）'}).click()
            assert.equal(requests.length,2)
            assert.match(await review.innerText(),/Fixture 2/)
            assert.match(await review.innerText(),/授予 · 回复管理/)
            assert.match(await review.innerText(),/Fixture 123/)
            await review.getByRole('button',{name:'确认保存'}).click()
            await page.getByText('功能权限已保存',{exact:true}).waitFor()
            const multi=requests[2] as {changes:{userId:string;expectedVersion:string;permissions:{permissionKey:string;expectedEnabled:boolean;enabled:boolean}[]}[]}
            assert.equal(multi.changes.length,27)
            assert.equal(multi.changes.some(change=>change.userId==='fixture-1'),false)
            assert.deepEqual(multi.changes.find(change=>change.userId==='fixture-2')?.permissions,[{permissionKey:'reply_manage',expectedEnabled:false,enabled:true}])
            assert.deepEqual(multi.changes.find(change=>change.userId==='fixture-10')?.permissions,[{permissionKey:'post_manage',expectedEnabled:false,enabled:true},{permissionKey:'reply_manage',expectedEnabled:false,enabled:true}])
            await page.getByRole('checkbox',{name:'Fixture 10 的功能权限',exact:true}).uncheck()
            await page.getByRole('button',{name:'统一保存（1）'}).click()
            assert.match(await review.innerText(),/撤销 · 帖子管理/)
            assert.match(await review.innerText(),/撤销 · 回复管理/)
            await review.getByRole('button',{name:'确认保存'}).click()
            await page.getByText('功能权限已保存',{exact:true}).waitFor()
            const revoked=requests[3] as typeof multi
            assert.deepEqual(revoked.changes[0].permissions.map(item=>[item.permissionKey,item.enabled]),[['post_manage',false],['reply_manage',false]])
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
          }finally{await ctx.close()}
        }
      }
    }finally{await browser.close()}
  }
})
