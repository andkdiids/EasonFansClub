import assert from 'node:assert/strict'
import { mkdir,readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { chromium,webkit,type Page } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'
const entry=`
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {PostReplyBottomSheet} from './components/PostReplyBottomSheet'
import {ReplyForm} from './components/ReplyForm'
import {NotificationReplyComposer} from './components/NotificationReplyComposer'
function App(){const [draft,setDraft]=useState(''),[open,setOpen]=useState(true)
const notice=location.search.includes('notice')
return <main style={{width:'100%',maxWidth:notice?480:760,margin:'auto'}}>
{notice?<NotificationReplyComposer actorName="測試" rich postId="qa-post" parentId="qa-reply" onCancel={()=>{}} onSubmit={()=>{}}/>:matchMedia('(max-width:767px)').matches?<PostReplyBottomSheet open={open} postId="qa-post" onClose={()=>setOpen(false)} onReplyCreated={()=>{}} draftContent={draft} onDraftChange={setDraft} onDraftClear={()=>setDraft('')}/>:<ReplyForm postId="qa-post"/>}
</main>}
createRoot(document.getElementById('root')).render(<App/>)
`
const permission={enabled:true,seconds:15,registeredDays:80,historicalLongestCheckin:17,historicalMaxSeconds:15,longQualificationSeconds:30,taskStreakExact:true,adminExempt:false,dailyTaskStreak:4,firstAdvancedDays:15,nestedReplyEnabled:true,textWithVoiceEnabled:true,advancedActive:false,unrepairedDays:0,recoveryRequired:0,recoveryProgress:0,recoveryRemaining:0,penalty:null,globallyBlocked:false,stages:[{seconds:15,registrationDays:15,checkinDays:10},{seconds:30,registrationDays:60,checkinDays:10},{seconds:45,registrationDays:100,checkinDays:90},{seconds:60,registrationDays:150,checkinDays:120}]}
async function bounds(page:Page){
 return page.evaluate(()=>{
  const panel=document.querySelector<HTMLElement>('.voice-comment-panel')!,toolbar=panel.closest<HTMLElement>('div.relative')!,mic=document.querySelector<HTMLElement>('.voice-comment-trigger')!
  const start=Array.from(panel.querySelectorAll('button')).find(x=>x.textContent==='開始錄音')!,summary=panel.querySelector<HTMLElement>('summary')!
  const emoji=Array.from(toolbar.querySelectorAll('button')).find(x=>x.textContent?.includes('表情'))!,submit=Array.from(toolbar.querySelectorAll('button')).find(x=>/发布回复|发送/.test(x.textContent||''))!
  const r=(e:HTMLElement)=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,mid:b.y+b.height/2,bottom:b.bottom,right:b.right}}
  const image=document.querySelector<HTMLElement>('.post-content-image-uploader-trigger'),clipboard=image?.parentElement?.querySelector<HTMLElement>('button')
  return {panel:r(panel),toolbar:r(toolbar),mic:r(mic),emoji:r(emoji),submit:r(submit),start:r(start),summary:r(summary),image:image?r(image):null,clipboard:clipboard?r(clipboard):null,scrollWidth:document.documentElement.scrollWidth}
 })
}
test('actual Web reply and notification composers align voice controls and make the idle panel compact',{skip:process.env.VOICE_COMMENT_COMPACT_QA!=='1',timeout:180_000},async()=>{
 const fixture=await buildFixtureBundle(entry)
 const require=createRequire(import.meta.url),postcss=require('postcss'),tailwind=require('tailwindcss'),config=require('../tailwind.config.ts').default
 const css=(await postcss([tailwind({...config,content:['./components/ReplyForm.tsx','./components/PostReplyBottomSheet.tsx','./components/VoiceCommentComposer.tsx','./components/NotificationReplyComposer.tsx','./components/ContentImageUploader.tsx','./components/FriendMentionInput.tsx','./components/ReplyLengthCounter.tsx',{raw:fixture.js,extension:'js'}]})]).process(await readFile('app/globals.css','utf8'),{from:join(process.cwd(),'app/globals.css')})).css
 const out='artifacts/evidence/voice-comment-compact';await mkdir(out,{recursive:true})
 for(const [engine,driver] of [['chromium',chromium],['webkit',webkit]] as const){
  const browser=await driver.launch()
  try{
   for(const width of [320,390,1280])for(const theme of ['day','midnight'])for(const notice of [false,true]){
    const ctx=await browser.newContext({viewport:{width,height:width<768?760:900}})
    try{
     await ctx.route('**/*',route=>route.abort())
     await ctx.route('http://post-qa.test/**',route=>{
      const u=new URL(route.request().url())
      if(u.pathname==='/api/voice-comment/permission')return route.fulfill({json:{ok:true,data:permission}})
      if(u.pathname.startsWith('/api/'))return route.fulfill({json:{ok:true,data:[],friends:[],stickers:[]}})
      return route.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme="'+theme+'"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+fixture.css+'</style><div id="root"></div></html>'})
     })
     const page=await ctx.newPage();await page.goto('http://post-qa.test/'+(notice?'?notice':''))
     await page.addScriptTag({content:'globalThis.__name=(value)=>value;'+fixture.js})
     const textarea=page.locator('textarea').first();await textarea.fill('語音草稿保留')
     const mic=page.getByRole('button',{name:'語音評論'});await mic.waitFor();assert.equal(await mic.getAttribute('aria-expanded'),'false');assert.equal(await page.locator('.voice-comment-panel').count(),0)
     if(!notice&&width<768)assert.equal(await page.locator('.ecfc-desktop-image-drop-hint').isVisible(),false)
     if(width===390&&!notice)await page.screenshot({path:out+'/'+engine+'-'+theme+'-collapsed.png'})
     await page.getByRole('button',{name:'語音評論'}).click();await page.getByRole('button',{name:'開始錄音'}).waitFor()
     const b=await bounds(page);console.log(JSON.stringify({engine,width,theme,notice,...b}))
     assert.ok(b.panel.w>=b.toolbar.w-3,'voice panel must fill toolbar')
     assert.ok(Math.abs(b.mic.mid-b.emoji.mid)<=3,'emoji and microphone aligned')
     assert.ok(Math.abs(b.mic.mid-b.submit.mid)<=3,'send and microphone aligned')
     assert.ok(b.panel.y>=b.mic.bottom,'panel below tools')
     assert.ok(b.panel.h<=68,'idle panel compact')
     assert.ok(Math.abs(b.summary.mid-b.start.mid)<=4,'permission and record centered')
     assert.ok(b.scrollWidth<=width+1,'no viewport horizontal overflow')
     if(!notice&&width<768&&b.image&&b.clipboard)assert.ok(Math.abs(b.image.mid-b.clipboard.mid)<=2,'mobile image and clipboard on same row')
     await page.locator('.voice-comment-panel summary').click();await page.getByText(/歷史最高已解鎖/).waitFor();await page.locator('.voice-comment-panel summary').click()
     if(width===390&&!notice)await page.screenshot({path:out+'/'+engine+'-'+theme+'.png'})
     await page.getByRole('button',{name:'語音評論'}).click();assert.equal(await textarea.inputValue(),'語音草稿保留');assert.equal(await page.locator('.voice-comment-panel').count(),0)
    }finally{await ctx.close()}
   }
  }finally{await browser.close()}
 }
})
