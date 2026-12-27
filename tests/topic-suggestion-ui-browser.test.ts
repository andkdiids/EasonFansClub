import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { chromium,webkit } from 'playwright'
import { buildFixtureBundle,productionCss } from './fixtures/post-detail-harness'
import { SUGGESTION_CONFIRMATION,type SuggestionSection,type SuggestionSubmission } from '../lib/topic-suggestion-view'

const enabled=process.env.TOPIC_SUGGESTION_UI_QA==='1'
const evidence=process.env.TOPIC_SUGGESTION_UI_EVIDENCE
const entry=`
import { createRoot } from 'react-dom/client'
import { SuggestionTopicPublic } from './components/activities/SuggestionTopicPublic'
import { SuggestionTopicAdmin } from './components/activities/SuggestionTopicAdmin'
const mode=location.pathname.split('/').pop()
createRoot(document.getElementById('root')).render(<main className="mx-auto max-w-5xl space-y-3 px-4 py-3">{mode==='user'?<SuggestionTopicPublic activityId="fixture" viewerId="fixture-user" title="建议话题" description="长期征集"/>:<SuggestionTopicAdmin canManageRewards={mode!=='readonly'}/>}</main>)
`
const date='2026-12-27T02:00:00Z'
const initialSections:SuggestionSection[]=[{id:'suggestion',name:'建议',description:'提交功能建议',enabled:true,rewardPoints:30,badgeId:'badge-1',version:1,sortOrder:0},{id:'bug',name:'BUG反馈',description:'提交问题反馈',enabled:true,rewardPoints:10,badgeId:null,version:1,sortOrder:1}]
const badges=[{id:'badge-1',name:'建议贡献勋章'}]
const row=(id:string,status:SuggestionSubmission['status']='PENDING'):SuggestionSubmission=>({id,sectionId:'suggestion',sectionName:'建议',ruleVersion:1,body:'合成私有投稿 '+id,rewardPoints:30,badgeId:'badge-1',badgeRewardFulfilled:status==='APPROVED',status,submittedAt:date,reviewedAt:status==='PENDING'?null:date,rejectReason:null,rewardedAt:status==='APPROVED'?date:null,Images:[]})
type Capture={path:string;method:string;body?:unknown}
type RequestBody={requestKey:string;sectionId:string;version:number;body:string;assetIds:string[];confirmed:boolean}
async function serve(css:string,js:string,png:Buffer,theme:string){
  const captures:Capture[]=[],uploads:Buffer[]=[],requests:RequestBody[]=[]
  const rows=Array.from({length:35},(_,i)=>row('old-'+i,i<7?'APPROVED':'PENDING'))
  const accepted=new Map<string,{id:string;status:'PENDING'}>()
  const adminRows=[{...row('approval'),User:{uid:102,nickname:'测试建议者'},selfOwned:false,userCounts:{total:5,approved:2,sections:{suggestion:{total:3,approved:2}}},reviewedByUid:null as number|null},{...row('rejection'),User:{uid:103,nickname:'测试反馈者'},selfOwned:false,userCounts:{total:2,approved:0,sections:{suggestion:{total:2,approved:0}}},reviewedByUid:null as number|null},{...row('self'),User:{uid:104,nickname:'测试审核者'},selfOwned:true,userCounts:{total:1,approved:0,sections:{suggestion:{total:1,approved:0}}},reviewedByUid:null as number|null}]
  const programs=[{activityId:'fixture',enabled:true,Activity:{title:'建议征集',description:'合成长期征集'}}]
  const sectionMap=new Map<string,SuggestionSection[]>([['fixture',initialSections.map(x=>({...x}))]])
  const counts=()=>({total:rows.length,approved:rows.filter(x=>x.status==='APPROVED').length,sections:Object.fromEntries(initialSections.map(section=>{const own=rows.filter(x=>x.sectionId===section.id);return[section.id,{total:own.length,approved:own.filter(x=>x.status==='APPROVED').length}]}))})
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url||'/','http://127.0.0.1'),path=url.pathname,method=req.method||'GET'
    const send=(status:number,body:unknown,mime='application/json')=>{const payload=Buffer.isBuffer(body)?body:Buffer.from(mime==='application/json'?JSON.stringify(body):String(body));res.writeHead(status,{'Content-Type':mime,'Cache-Control':'private, no-store','Content-Length':payload.length});res.end(payload)}
    const readBody=async()=>{const parts:Buffer[]=[];for await(const value of req)parts.push(Buffer.from(value));return Buffer.concat(parts)}
    try{
      if(['/user','/admin','/readonly'].includes(path))return send(200,'<!doctype html><html data-theme="'+theme+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body><div id="root"></div><script>globalThis.__name=target=>target</script><script src="/fixture.js"></script></body></html>','text/html')
      if(path==='/fixture.js')return send(200,js,'text/javascript')
      if(path==='/api/admin/activities/badges')return send(200,{badges})
      if(path==='/api/topic-suggestions/fixture/images'&&method==='POST'){
        const bytes=await readBody(),form=await new Request('http://127.0.0.1',{method:'POST',headers:{'content-type':String(req.headers['content-type'])},body:new Uint8Array(bytes)}).formData()
        const file=form.get('file');assert.ok(file&&typeof file!=='string')
        uploads.push(Buffer.from(await file.arrayBuffer()));assert.equal(file.type,'image/png')
        captures.push({path,method});return send(201,{image:{id:'asset-'+uploads.length,mimeType:'image/png',size:file.size}})
      }
      if(path.startsWith('/api/topic-suggestions/fixture/images/'))return send(200,png,'image/png')
      if(path==='/api/topic-suggestions/fixture'&&method==='GET'){
        const p=Number(url.searchParams.get('page')||1),total=rows.length
        return send(200,{title:'建议征集',description:'长期征集',enabled:true,sections:initialSections,badges,counts:counts(),submissions:rows.slice((p-1)*30,p*30),pagination:{page:p,pageSize:30,total,totalPages:Math.ceil(total/30)}})
      }
      if(path==='/api/topic-suggestions/fixture'&&method==='POST'){
        const b=JSON.parse((await readBody()).toString()) as RequestBody;requests.push(b);captures.push({path,method,body:b})
        const previous=accepted.get(b.requestKey)
        if(previous)return send(200,{...previous,duplicate:true})
        const id='new-'+accepted.size,section=initialSections.find(s=>s.id===b.sectionId)!
        accepted.set(b.requestKey,{id,status:'PENDING'})
        rows.unshift({...row(id),sectionId:section.id,sectionName:section.name,rewardPoints:section.rewardPoints,badgeId:section.badgeId,body:b.body,Images:b.assetIds.map(id=>({id,mimeType:'image/png',size:png.length}))})
        if(accepted.size===1)return send(503,{code:'SUGGESTION_FAILED',message:'模拟响应丢失'})
        return send(201,{id,status:'PENDING',duplicate:false})
      }
      if(path==='/api/admin/topic-suggestions'&&method==='GET')return send(200,{programs})
      if(path==='/api/admin/topic-suggestions'&&method==='POST'){
        const b=JSON.parse((await readBody()).toString());captures.push({path,method,body:b})
        const id='new-program';programs.unshift({activityId:id,enabled:false,Activity:{title:b.title,description:b.description}});sectionMap.set(id,[]);return send(201,{id,title:b.title})
      }
      if(path.startsWith('/api/admin/topic-suggestions/')){
        const id=path.split('/')[4],program=programs.find(p=>p.activityId===id)
        if(!program)return send(404,{})
        if(method==='GET'){
          const submissions=id==='fixture'?adminRows:[]
          return send(200,{title:program.Activity.title,enabled:program.enabled,sections:sectionMap.get(id)||[],badges,submissions,pagination:{page:1,pageSize:30,total:submissions.length,totalPages:1}})
        }
        const b=JSON.parse((await readBody()).toString());captures.push({path,method,body:b})
        if(path.endsWith('/review')&&method==='POST'){
          const target=adminRows.find(row=>row.id===b.submissionId)!;target.status=b.decision==='APPROVE'?'APPROVED':'REJECTED';target.reviewedAt=date;target.reviewedByUid=104;target.rewardedAt=b.decision==='APPROVE'?date:null;target.badgeRewardFulfilled=b.decision==='APPROVE';target.rejectReason=b.decision==='REJECT'?b.reason:null
          return send(200,{id:target.id,status:target.status,duplicate:false})
        }
        if(method==='PATCH'&&b.action==='toggle'){program.enabled=b.enabled;return send(200,{activityId:id,enabled:program.enabled})}
        if(method==='PATCH'&&b.action==='section'){
          const sections=sectionMap.get(id)!
          const old=sections.find(section=>section.id===b.sectionId)
          if(old)assert.equal(b.version,old.version)
          const next={id:old?.id||'section-'+sections.length,name:b.name,description:b.description,enabled:b.enabled,rewardPoints:b.rewardPoints,badgeId:b.badgeId,sortOrder:b.sortOrder,version:old?old.version+1:1}
          if(old)sections[sections.indexOf(old)]=next;else sections.push(next)
          return send(200,next)
        }
      }
      return send(404,{message:'测试未匹配'})
    }catch(error){return send(500,{message:String(error)})}
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const address=server.address();assert.ok(address&&typeof address!=='string')
  return {url:'http://127.0.0.1:'+address.port,captures,uploads,requests,accepted,
    close:async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}}
}
test('real suggestion public and admin UI: private multipart, immutable retry, repeat submissions, sections and human review',{skip:!enabled,timeout:180_000},async()=>{
  if(evidence)await mkdir(evidence,{recursive:true})
  const [css,bundle,png]=await Promise.all([productionCss(),buildFixtureBundle(entry),sharp({create:{width:64,height:64,channels:4,background:{r:100,g:140,b:220,alpha:.7}}}).png().toBuffer()])
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      for(const width of [390,1280]){
        const theme=width===390?'midnight':'day',fixture=await serve(css+'\n'+bundle.css,bundle.js,png,theme)
        try{
          const page=await browser.newPage({viewport:{width,height:900},hasTouch:width<768})
          await page.goto(fixture.url+'/user')
          await page.getByText('累计投稿 35 次 · 通过 7 次').waitFor()
          assert.equal(await page.locator('[data-suggestion-submission]').count(),30)
          await page.getByRole('button',{name:'下一页'}).click();await page.getByText('第 2 / 2 页 · 共 35 条').waitFor()
          assert.equal(await page.locator('[data-suggestion-submission]').count(),5)
          await page.getByRole('button',{name:'上一页'}).click();await page.getByText('第 1 / 2 页 · 共 35 条').waitFor()
          await page.getByRole('button',{name:/BUG反馈/}).click()
          const text=page.getByRole('textbox',{name:'投稿正文'})
          await text.fill('合成BUG复现说明：打开测试页面后出现布局问题。')
          await page.getByLabel('选择图片附件').setInputFiles({name:'original-test.png',mimeType:'image/png',buffer:png})
          await page.getByRole('button',{name:'提交投稿',exact:true}).click()
          await page.getByRole('dialog').getByText(SUGGESTION_CONFIRMATION,{exact:true}).waitFor()
          await page.getByRole('button',{name:'返回修改'}).click()
          assert.ok((await text.inputValue()).includes('合成BUG复现'))
          assert.equal(await page.getByText('original-test.png',{exact:true}).count(),1)
          assert.equal(fixture.uploads.length,0);assert.equal(fixture.requests.length,0)
          await page.getByRole('button',{name:'提交投稿',exact:true}).click()
          await page.getByRole('dialog').getByRole('button',{name:'确认投稿',exact:true}).click()
          await page.getByRole('dialog').getByText(/暂时无法确认上一请求是否已提交/).waitFor()
          assert.equal(fixture.uploads.length,1);assert.deepEqual(fixture.uploads[0],png)
          assert.equal(fixture.requests.length,1)
          assert.equal(fixture.requests[0].sectionId,'bug');assert.deepEqual(fixture.requests[0].assetIds,['asset-1'])
          await page.getByRole('dialog').getByRole('button',{name:'返回修改'}).click()
          assert.equal(await text.isDisabled(),true)
          await page.getByRole('button',{name:'继续确认上次投稿'}).click()
          await page.getByRole('dialog').getByRole('button',{name:'重试确认'}).click()
          await page.getByText('投稿已提交，等待人工审核。',{exact:true}).waitFor()
          await page.getByText('累计投稿 36 次 · 通过 7 次').waitFor()
          assert.equal(fixture.uploads.length,1);assert.deepEqual(fixture.requests[1],fixture.requests[0]);assert.equal(fixture.accepted.size,1)
          const saved=page.locator('[data-suggestion-submission="new-0"]')
          await saved.getByRole('link',{name:/查看原图/}).waitFor()
          assert.match(await saved.getByRole('link',{name:/查看原图/}).getAttribute('href')||'',/\/images\/asset-1$/)
          await saved.locator('img').scrollIntoViewIfNeeded()
          await page.waitForFunction(()=>{const img=document.querySelector<HTMLImageElement>('[data-suggestion-submission="new-0"] img');return !!img&&img.complete&&img.naturalWidth===64})
          await text.fill('另一份独立建议，请改善合成测试功能。')
          await page.getByRole('button',{name:'提交投稿',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'确认投稿',exact:true}).click()
          await page.getByText('累计投稿 37 次 · 通过 7 次').waitFor()
          assert.notEqual(fixture.requests[2].requestKey,fixture.requests[0].requestKey);assert.equal(fixture.accepted.size,2)
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
          assert.equal(await page.getByText(/五个平台|公共讨论分区/).count(),0)
          if(evidence)await page.screenshot({path:join(evidence,engine.name()+'-user-'+width+'.png'),fullPage:false})
          await page.close()
          const admin=await browser.newPage({viewport:{width,height:900},hasTouch:width<768})
          await admin.goto(fixture.url+'/admin')
          await admin.getByText('投稿人：测试建议者',{exact:false}).waitFor()
          const approval=admin.locator('[data-suggestion-submission="approval"]')
          assert.equal(await approval.getByText(/投稿时约定奖励：30 挂号费 \+ 勋章/).count(),1)
          assert.equal(await admin.locator('[data-suggestion-submission="self"]').getByRole('button',{name:'通过并发放奖励'}).count(),0)
          await approval.getByRole('button',{name:'通过并发放奖励'}).click()
          await admin.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click()
          await approval.getByText(/已发放 30 挂号费/).waitFor()
          const rejection=admin.locator('[data-suggestion-submission="rejection"]')
          await rejection.getByRole('button',{name:'不通过'}).click()
          const rejectDialog=admin.getByRole('dialog',{name:'确认不通过？'})
          const rejectButton=rejectDialog.getByRole('button',{name:'确认',exact:true})
          await rejectDialog.waitFor()
          assert.equal(await rejectButton.isDisabled(),true)
          await admin.waitForFunction(()=>{const el=document.activeElement;return el?.closest('[role="dialog"]')?.getAttribute('aria-label')==='确认不通过？'&&el?.textContent?.trim()==='取消'})
          const rejectReason=rejectDialog.getByRole('textbox',{name:'未通过原因'})
          await rejectReason.click()
          await rejectReason.fill('内容与已有投稿大体重复')
          await admin.waitForFunction(()=>{const dialog=document.querySelector('[role="dialog"][aria-label="确认不通过？"]');const field=dialog?.querySelector<HTMLTextAreaElement>('textarea[aria-label="未通过原因"]');const confirm=Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button')||[]).find(button=>button.textContent?.trim()==='确认');return field?.value==='内容与已有投稿大体重复'&&confirm?.disabled===false})
          await rejectButton.click()
          await rejection.getByText(/审核说明：内容与已有投稿大体重复/).waitFor()
          await admin.getByRole('textbox',{name:'话题标题'}).fill('长期合成建议')
          await admin.getByRole('textbox',{name:'活动说明'}).fill('独立的长期建议模式')
          await admin.getByRole('button',{name:'创建建议话题',exact:true}).click()
          await admin.getByText('建议话题已创建，默认暂停投稿。请配置分区后明确开放。').waitFor()
          await admin.getByText('暂停投稿 · 长期征集',{exact:true}).waitFor()
          for(const [name,points,badge] of [['建议','30','badge-1'],['BUG反馈','10',''],['其他体验','15','']]){
            await admin.getByRole('textbox',{name:'分区名称'}).fill(name)
            await admin.getByRole('spinbutton',{name:'挂号费奖励'}).fill(points)
            await admin.getByRole('combobox',{name:'勋章奖励'}).selectOption(badge)
            await admin.getByRole('button',{name:'保存分区'}).click()
            await admin.getByRole('button',{name:'编辑分区 '+name}).waitFor()
          }
          await admin.getByRole('button',{name:'编辑分区 BUG反馈'}).click()
          await admin.getByRole('spinbutton',{name:'挂号费奖励'}).fill('11')
          await admin.getByRole('button',{name:'保存分区'}).click()
          await admin.getByText('BUG反馈 · 开放 · v2',{exact:true}).waitFor()
          const update=fixture.captures.filter(c=>c.method==='PATCH'&&(c.body as {action?:string})?.action==='section').at(-1)!
          assert.equal((update.body as {version:number}).version,1);assert.equal((update.body as {rewardPoints:number}).rewardPoints,11)
          await admin.getByRole('button',{name:'开放投稿',exact:true}).click()
          await admin.getByRole('dialog').getByRole('button',{name:'确认',exact:true}).click()
          await admin.getByText('开放投稿 · 长期征集',{exact:true}).waitFor()
          assert.equal(await admin.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
          if(evidence)await admin.screenshot({path:join(evidence,engine.name()+'-admin-'+width+'.png'),fullPage:false})
          await admin.close()
          const readOnly=await browser.newPage({viewport:{width,height:900}})
          await readOnly.goto(fixture.url+'/readonly')
          await readOnly.getByText(/仅有活动查看权限/).waitFor()
          assert.equal(await readOnly.getByRole('button',{name:'创建建议话题',exact:true}).count(),0)
          assert.equal(await readOnly.getByRole('button',{name:'新增分区',exact:true}).count(),0)
          assert.equal(await readOnly.getByRole('button',{name:'通过并发放奖励',exact:true}).count(),0)
          await readOnly.close()
        }finally{await fixture.close()}
      }
    }finally{await browser.close()}
  }
})
