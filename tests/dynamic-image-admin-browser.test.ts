import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {test} from 'node:test'
import {chromium} from 'playwright'
import {defaultDynamicImageConfig} from '../lib/dynamic-image-config'
const gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
test('real mobile admin panel saves configured module quota and groups; actual activity chooser uploads GIF unchanged', {timeout:120000,skip:process.env.DYNAMIC_AVATAR_BROWSER!=='1'}, async()=>{
  const esbuild=createRequire(require.resolve('tsx/package.json'))('esbuild')
  const {outputFiles}=await esbuild.build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:
    "import {createRoot} from 'react-dom/client'; import {useState} from 'react'; import {DynamicImageSettingsPanel} from './app/admin/appearance/DynamicImageSettingsPanel'; import {ActivityImageUploader,uploadActivityImage} from './components/activities/ActivityImageUploader'; function Fixture({config}){const [file,setFile]=useState(null);return <><DynamicImageSettingsPanel initial={config} revision={null}/><ActivityImageUploader label='活动封面' onSelectionChange={s=>setFile(s.file)}/><button type='button' disabled={!file} onClick={()=>void uploadActivityImage(file)}>提交封面</button></>};export function mount(el,config){createRoot(el).render(<Fixture config={config}/>)}"
  },bundle:true,write:false,platform:'browser',format:'cjs',jsx:'automatic',alias:{'@':process.cwd()},nodePaths:process.env.NODE_PATH?[process.env.NODE_PATH]:[],define:{'process.env.NODE_ENV':'"production"'}})
  const browser=await chromium.launch({channel:'chrome'}).catch(()=>chromium.launch())
  try{
    const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true})
    const received:unknown[]=[];const uploads:Buffer[]=[]
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url())
      if(url.hostname!=='fixture.test')return route.abort()
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'})
      if(url.pathname==='/api/admin/dynamic-image-settings'){
        const body=route.request().postDataJSON();received.push(body)
        return route.fulfill({json:{config:body.config,revision:new Date().toISOString(),message:'已保存'}})
      }
      if(url.pathname==='/api/uploads/activity-image'){
        const req=route.request(),body=req.postDataBuffer();if(!body)throw Error('missing body')
        const decoded=await new Request('https://fixture.test/upload',{method:'POST',headers:{'content-type':req.headers()['content-type']},body:new Uint8Array(body)}).formData()
        const file=decoded.get('file');assert.ok(file instanceof File);assert.equal(file.type,'image/gif');uploads.push(Buffer.from(await file.arrayBuffer()))
        return route.fulfill({json:{url:'/fixture.gif',mimeType:'image/gif'}})
      }
      return route.fulfill({json:{ok:true}})
    })
    const page=await context.newPage()
    await page.goto('https://fixture.test/')
    await page.evaluate(({compiled,config})=>{const out={exports:{}};Object.assign(globalThis,{process:{env:{NODE_ENV:'production'}}});new Function('module','exports',compiled)(out,out.exports);(out.exports as {mount(el:HTMLElement,props:unknown):void}).mount(document.getElementById('root')!,config)}, {compiled:outputFiles[0].text,config:defaultDynamicImageConfig()})
    await page.getByLabel('普通用户动态图片上传总开关').check()
    await page.getByLabel('指定用户 ID').fill('fixture-user,fixture-second')
    await page.getByLabel('每日次数').fill('2')
    await page.getByRole('button',{name:'新增用户组'}).click()
    await page.getByLabel('组成员用户 ID').fill('fixture-user,fixture-second')
    await page.getByRole('button',{name:'保存动态图片设置'}).click()
    await page.getByText('已保存',{exact:true}).waitFor()
    assert.equal(received.length,1)
    const body=received[0] as {config:ReturnType<typeof defaultDynamicImageConfig>}
    assert.equal(body.config.policy.ordinaryUploadsEnabled,true)
    assert.deepEqual(body.config.policy.grants[0].userIds,['fixture-user','fixture-second'])
    assert.equal(body.config.limits.avatar.dailyCount,2)
    assert.deepEqual(body.config.groups[0].userIds,['fixture-user','fixture-second'])
    await page.getByLabel('活动封面上传文件').setInputFiles({name:'fixture.gif',mimeType:'image/gif',buffer:gif})
    await page.getByRole('button',{name:'提交封面'}).waitFor()
    await page.getByRole('button',{name:'提交封面'}).click()
    await page.waitForResponse(r=>r.url().endsWith('/api/uploads/activity-image')).catch(()=>{})
    assert.equal(await page.getByRole('button',{name:'编辑',exact:true}).count(),0)
    assert.equal(uploads.length,1);assert.deepEqual(uploads[0],gif)
    await context.close()
  }finally{await browser.close()}
})
