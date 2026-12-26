import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium,webkit } from 'playwright'
import { buildFixtureBundle,productionCss,serveShell } from './fixtures/post-detail-harness'

const entry=`
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ProfileExperience} from './components/profile/ProfileExperience'
import {UserPrivacySettingsForm} from './components/UserPrivacySettingsForm'
import {DEFAULT_USER_PRIVACY_SETTINGS} from './lib/user-privacy-types'
const base={id:'owner-id',uid:100,displayName:'Fixture Owner',bio:'',avatarUrl:null,backgroundUrl:null,locationLabel:null,ipRegion:null,createdAt:new Date('2026-01-01T00:00:00Z'),followingCount:0,followersCount:0,wallVisibility:'PUBLIC',publicLiveCount:0,equippedBadge:null,privacy:{...DEFAULT_USER_PRIVACY_SETTINGS,profileCheckInMessageWindow:'THREE_DAYS'}}
function Fixture(){
 const [viewer,setViewer]=useState('viewer-id')
 const [settings,setSettings]=useState(false)
 const self=viewer==='owner-id'
 return <><button onClick={()=>setViewer(self?'viewer-id':'owner-id')}>切换测试账号</button><button onClick={()=>setSettings(value=>!value)}>打开隐私测试</button>
 {settings?<UserPrivacySettingsForm initialSettings={base.privacy}/>:
 <ProfileExperience profile={base} growth={{levelName:'Fixture',experience:10,nextRequiredExp:100,progressPercent:10}} relationship={{isSelf:self,isFriend:false,isBlocked:false,isFollowed:false,hasViewer:true,viewerId:viewer,friendStatus:'NONE',initialRemark:null}} backgroundLikeSummary={null} canEditProfile={self}/> }</>
}
createRoot(document.getElementById('root')).render(<Fixture/>)
`

test('real profile Works pill, scoped page loading and privacy controls on desktop/mobile two themes', {
  skip:process.env.PROFILE_CHECKIN_MESSAGE_BROWSER_QA!=='1',timeout:120_000,
},async()=>{
  const bundle=await buildFixtureBundle(entry)
  const css=await productionCss()+bundle.css
  const output=process.env.PROFILE_CHECKIN_MESSAGE_QA_OUTPUT
  if(output)await mkdir(output,{recursive:true})
  for(const [engine,provider] of [['chromium',chromium],['webkit',webkit]] as const){
    const browser=await provider.launch()
    try{
      for(const width of [390,1280]){
        for(const theme of ['day','midnight']){
          const context=await browser.newContext({viewport:{width,height:850},colorScheme:theme==='day'?'light':'dark'})
          try{
            let currentViewer='viewer-id'
            const updates:unknown[]=[]
            await serveShell(context,css)
            await context.route('**/api/users/*/public-modules?**',route=>{
              const query=new URL(route.request().url()).searchParams
              if(query.get('module')!=='recent-messages')return route.fulfill({json:{items:[],pagination:{page:1,totalPages:1,total:0},groups:[],profilePostWindow:'ALL',profilePostRevision:'fixture'}})
              assert.equal(query.get('ownerId'),'owner-id')
              const number=Number(query.get('page')||1)
              return route.fulfill({json:{ownerId:'owner-id',viewerId:currentViewer,visibility:{visible:true},items:[{id:'message-'+number,date:'2026-12-26T16:00:00.000Z',createdAt:'2026-12-26T16:15:00.000Z',content:(currentViewer==='owner-id'?'Owner history ':'Visitor history ')+number,mood:null,moodType:null,moodEmoji:null,moodText:null,moderationStatus:'APPROVED',editedAt:null,canEdit:currentViewer==='owner-id',ipRegion:null,likeCount:3,commentCount:0,comments:[]}],pagination:{page:number,pageSize:10,total:11,totalPages:2,hasMore:number===1}}})
            })
            await context.route('**/api/settings/privacy',route=>{const update=route.request().postDataJSON();updates.push(update);return route.fulfill({json:{privacy:update}})})
            await context.route('**/api/**',route=>route.fallback())
            const page=await context.newPage()
            await page.goto('http://post-qa.test/')
            await page.evaluate(value=>{document.documentElement.dataset.theme=value},theme)
            await page.addScriptTag({content:bundle.js})
            await page.getByRole('tab',{name:'挂号留言',exact:true}).click()
            await page.getByText('Visitor history 1',{exact:true}).waitFor()
            assert.equal(await page.getByRole('button',{name:'编辑留言'}).count(),0)
            assert.equal(await page.getByRole('button',{name:'删除留言'}).count(),0)
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
            if(output)await page.screenshot({path:join(output,engine+'-'+width+'-'+theme+'-visitor.png'),fullPage:true})
            await page.getByRole('navigation',{name:'check-in messages pagination'}).getByRole('button',{name:'下一页'}).click()
            await page.getByText('Visitor history 2',{exact:true}).waitFor()
            await page.getByRole('tab',{name:'帖子',exact:true}).click()
            assert.equal(await page.getByText('Visitor history 2',{exact:true}).count(),0)
            currentViewer='owner-id'
            await page.getByRole('button',{name:'切换测试账号'}).click()
            await page.getByRole('tab',{name:'挂号留言',exact:true}).click()
            await page.getByText('Owner history 1',{exact:true}).waitFor()
            assert.equal(await page.getByRole('button',{name:'编辑留言'}).count(),1)
            assert.equal(await page.getByRole('button',{name:'删除留言'}).count(),1)
            assert.equal(await page.getByRole('link',{name:'设置挂号留言可见范围'}).getAttribute('href'),'/settings/privacy')
            if(output)await page.screenshot({path:join(output,engine+'-'+width+'-'+theme+'-owner.png'),fullPage:true})
            await page.getByRole('button',{name:'打开隐私测试'}).click()
            await page.getByRole('button',{name:/允许他人查看挂号留言的范围/}).click()
            await page.getByRole('radio',{name:'仅自己可见',exact:true}).last().check()
            await page.getByRole('status').filter({hasText:'隐私设置已更新'}).waitFor()
            assert.deepEqual(updates,[{profileCheckInMessageWindow:'ONLY_ME'}])
          }finally{await context.close()}
        }
      }
    }finally{await browser.close()}
  }
})
