import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'
const entry = `
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {writeStudioDraft} from './lib/studio/storage'
import {emptyFrameDocument} from './lib/studio/frame-document'
import {useFrameCloudDraft} from './lib/studio/use-frame-cloud-draft'
function Probe({fresh}){
 const [doc,setDoc]=useState(emptyFrameDocument),[sources,setSources]=useState({}),[names,setSourceNames]=useState({}),[kinds,setSourceKinds]=useState({}),[,setMessage]=useState('')
 const state=useFrameCloudDraft({viewerUid:777,fresh,doc,sources,sourceNames:names,sourceKinds:kinds,setDoc,setSources,setSourceNames,setSourceKinds,setMessage})
 return <output data-ready={state.ready}>{state.title}</output>
}
const root=createRoot(document.getElementById('root'))
window.seed=async()=>{await writeStudioDraft('avatar-frame:777:new',{tool:'avatar-frame',version:1,document:emptyFrameDocument(),sources:{},title:'Old draft retained',cloud:{id:'previous-project',version:2}})}
window.show=fresh=>root.render(<Probe key={fresh??'legacy'} fresh={fresh}/>)
`
async function run(){
 const fixture=await buildFixtureBundle(entry)
 const browser=await chromium.launch()
 try{
  const c=await browser.newContext({viewport:{width:390,height:700}})
  await serveShell(c,fixture.css)
  const p=await c.newPage()
  p.on('pageerror',error=>console.error(error.message))
  await p.goto('http://post-qa.test/')
  await p.addScriptTag({content:"window.__name=fn=>fn;if(!crypto.randomUUID) Object.defineProperty(crypto,'randomUUID',{value:()=> '00000000-0000-4000-8000-000000000001'});"})
  await p.addScriptTag({content:fixture.js})
  await p.evaluate(async()=>{await (window as unknown as {seed:()=>Promise<void>}).seed();(window as unknown as {show:(id:string)=>void}).show('00000000-0000-0000-0000-000000000001')})
  await p.locator('output[data-ready="true"]').waitFor()
  assert.equal(await p.locator('output').textContent(),'未命名头像框')
  await p.evaluate(()=>{(window as unknown as {show:()=>void}).show()})
  await p.locator('output[data-ready="true"]').waitFor()
  assert.equal(await p.locator('output').textContent(),'Old draft retained')
  console.log('fresh draft stays blank; explicitly resumed legacy draft remains intact')
 }finally{await browser.close()}
}
void run().catch(error=>{console.error(error);process.exitCode=1})
