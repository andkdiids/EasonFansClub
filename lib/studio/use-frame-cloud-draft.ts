'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { emptyFrameDocument, parseFrameDocument, type FrameDocument } from '@/lib/studio/frame-document'
import { readStudioDraft, writeStudioDraft } from '@/lib/studio/storage'
import type { StudioProjectData } from '@/lib/studio/types'

type CloudProject={id:string;version:number}
type SourceNames=Record<string,string>
type SourceKinds=Record<string,'BODY'|'DECORATION'>
type SubmissionIntent={projectId:string;expectedVersion:number;finalAssetId:string;copyrightDeclaration:string;aiDeclaration?:'是'|'否'}
type LocalDraft=StudioProjectData&{document:FrameDocument;sources:Record<string,string>;title?:string;description?:string;cloud?:CloudProject;assetIds?:Record<string,string>;requestKey?:string;submission?:SubmissionIntent;submitted?:boolean;savedAt?:number;sourceNames?:SourceNames;sourceKinds?:SourceKinds}
const declaration='本人确认对投稿素材拥有合法使用及投稿权利，并同意作品经审核后公开展示。'
async function jsonRequest(url:string,body?:unknown){
 const response=await fetch(url,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
 const result=await response.json().catch(()=>({}))
 if(!response.ok)throw Error(result.message||({DRAFT_VERSION_CHANGED:'云草稿已在其他设备更新。请另存新稿保留当前编辑内容。',ASSET_OWNERSHIP_INVALID:'素材已不可用，请重新上传。',DRAFT_IDEMPOTENCY_CONFLICT:'初次保存内容已改变，请另存新稿。',CROP_NOT_APPLIED:'请先执行圆环裁剪。',PROJECT_ASSETS_TOO_LARGE:'单个草稿素材超过10MB技术保护范围，请优化素材。'} as Record<string,string>)[result.code]||'保存暂未完成，请保留当前页面后重试。')
 return result
}
async function dataUrl(blob:Blob){return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(blob)})}
async function uploadAsset(blob:Blob,purpose:string){const form=new FormData();form.set('file',blob,'frame-asset');form.set('purpose',purpose);const response=await fetch('/api/studio/frame-assets',{method:'POST',body:form});const result=await response.json();if(!response.ok)throw Error(result.message||'素材上传未完成，请重试');return result.asset.id as string}

/** Local drafts are scoped to the authenticated user and project, never shared across accounts. */
export function useFrameCloudDraft(input:{viewerUid?:number;projectId?:string;fresh?:string;doc:FrameDocument;sources:Record<string,string>;sourceNames:SourceNames;sourceKinds:SourceKinds;setSourceNames:(value:SourceNames)=>void;setSourceKinds:(value:SourceKinds)=>void;setDoc:(doc:FrameDocument)=>void;setSources:(sources:Record<string,string>)=>void;setMessage:(message:string)=>void}){
 const {viewerUid,projectId,fresh,doc,sources,sourceNames,sourceKinds,setSourceNames,setSourceKinds,setDoc,setSources,setMessage}=input
 const router=useRouter()
 const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[title,setTitle]=useState('未命名头像框'),[description,setDescription]=useState(''),[cloud,setCloud]=useState<CloudProject>(),[accepted,setAccepted]=useState(false),[submitted,setSubmitted]=useState(false)
 const [savedAt,setSavedAt]=useState<number>(),[operation,setOperation]=useState<'save'|'submit'|'copy'>(),[reviewStatus,setReviewStatus]=useState<string>()
 const lastSaved=useRef<number|undefined>(undefined)
 const lastAccountFingerprint=useRef<string|null>(null),discardedForAccountSwitch=useRef(false)
 const accountFingerprintFor=(value:LocalDraft)=>JSON.stringify({...value,savedAt:undefined})
 const requestKey=useRef(''),assetIds=useRef<Record<string,string>>({}),submission=useRef<SubmissionIntent|undefined>(undefined),running=useRef(false)
 const localKey=`avatar-frame:${viewerUid??'guest'}:${projectId??(fresh?'fresh-'+fresh:'new')}`
 const snapshot=useCallback((extra:Partial<LocalDraft>={}):LocalDraft=>({tool:'avatar-frame',version:1,document:doc,sources,sourceNames,sourceKinds,title,description,cloud,assetIds:assetIds.current,requestKey:requestKey.current,submission:submission.current,submitted,savedAt:lastSaved.current,...extra}),[doc,sources,sourceNames,sourceKinds,title,description,cloud,submitted])
 const persist=useCallback(async (key:string, draft:LocalDraft, notify=true)=>{const timestamp=Date.now();const ok=await writeStudioDraft(key,{...draft,savedAt:timestamp});if(ok&&key.includes(':fresh-')&&viewerUid){try{const k='ecfc-avatar-frame-local:'+viewerUid;const previous=JSON.parse(localStorage.getItem(k)||'{}');localStorage.setItem(k,JSON.stringify({...previous,[key.split(':fresh-')[1]]:{title:draft.title,savedAt:timestamp}}))}catch{} }if(ok&&notify){lastSaved.current=timestamp;lastAccountFingerprint.current=accountFingerprintFor(draft);setSavedAt(timestamp)}return ok},[viewerUid])
 async function saveLocal(){if(!viewerUid){setMessage('请登录后保存草稿；当前作品可直接导出。');return false}const ok=await persist(localKey,snapshot());setMessage(ok?'草稿已保存到本机':'已尝试备用存储，请勿清理浏览器数据。');return ok}
 useEffect(()=>{let live=true;discardedForAccountSwitch.current=false;lastAccountFingerprint.current=null;setReady(false);setCloud(undefined);setReviewStatus(undefined);lastSaved.current=undefined;setSavedAt(undefined);setSubmitted(false);setAccepted(false);setTitle('未命名头像框');setDescription('');assetIds.current={};submission.current=undefined;requestKey.current=crypto.randomUUID();setDoc(emptyFrameDocument());setSources({});setSourceNames({});setSourceKinds({});void(async()=>{
  try{
   if(!viewerUid)return
   const local=await readStudioDraft<LocalDraft>(localKey);if(!live)return
   const parsed=parseFrameDocument(local?.document)
   if(parsed&&local?.sources){setDoc(parsed);setSources(local.sources);setSourceNames(local.sourceNames||{});setSourceKinds(local.sourceKinds||{});setTitle(local.title||'未命名头像框');setDescription(local.description||'');setCloud(local.cloud);assetIds.current=local.assetIds||{};requestKey.current=local.requestKey||crypto.randomUUID();submission.current=local.submission;setSubmitted(local.submitted===true);lastSaved.current=local.savedAt;setSavedAt(local.savedAt);setMessage('已恢复本机草稿。云端更新不会覆盖尚未保存的编辑。')}
   else if(projectId){
    const result=await jsonRequest(`/api/studio/projects/${encodeURIComponent(projectId)}`),project=result.project,document=parseFrameDocument(project?.data)
    if(!document||project.toolSlug!=='avatar-frame')throw Error('头像框草稿不存在')
    const sourceMap:Record<string,string>={},ids=[...new Set(document.layers.map(l=>l.assetId))]
    // Bound memory and requests; private assets remain behind the authenticated owner endpoint.
    for(const id of ids){const response=await fetch(`/api/studio/frame-assets/${encodeURIComponent(id)}`,{cache:'no-store'});if(!response.ok)throw Error('草稿素材暂时无法加载，请稍后重试');sourceMap[id]=await dataUrl(await response.blob())}
    if(!live)return;setDoc(document);setSources(sourceMap);assetIds.current=Object.fromEntries(ids.map(id=>[id,id]));setTitle(project.title);setDescription(project.description||'');setCloud({id:project.id,version:project.version});if(project.updatedAt&&Number.isFinite(Date.parse(project.updatedAt))){lastSaved.current=Date.parse(project.updatedAt);setSavedAt(lastSaved.current)}requestKey.current=crypto.randomUUID();setMessage('已载入云草稿。')
   }else requestKey.current=crypto.randomUUID()
  }catch(error){if(live)setMessage(error instanceof Error?error.message:'草稿恢复失败')}
  finally{if(live)setReady(true)}
 })();return()=>{live=false}},[localKey,projectId,viewerUid,setDoc,setSources,setSourceNames,setSourceKinds,setMessage])
 useEffect(()=>{if(discardedForAccountSwitch.current||!ready||!viewerUid||busy||(!doc.layers.length&&!cloud&&title==='未命名头像框'&&!description&&!lastSaved.current))return;const timer=setTimeout(()=>{if(!discardedForAccountSwitch.current)void persist(localKey,snapshot())},900);return()=>clearTimeout(timer)},[ready,viewerUid,busy,doc.layers.length,cloud,title,description,localKey,snapshot,persist])
 const cloudId=cloud?.id, cloudVersion=cloud?.version
 useEffect(()=>{
  if(!ready||!viewerUid||!cloudId)return
  let active=true
  const controller=new AbortController()
  void fetch('/api/studio/projects/'+encodeURIComponent(cloudId),{cache:'no-store',signal:controller.signal}).then(async response=>{
    if(!response.ok)return
    const {project}=await response.json()
    if(active&&project?.version===cloudVersion&&typeof project.reviewStatus==='string')setReviewStatus(project.reviewStatus)
  }).catch(()=>{})
  return()=>{active=false;controller.abort()}
 },[ready,viewerUid,cloudId,cloudVersion,submitted])
 async function saveCloud(){
  if(!viewerUid)throw Error('请先登录后保存云草稿或投稿。')
  if(submission.current&&!submitted)throw Error('有一次投稿等待确认，请先重试该投稿。')
  if(!doc.layers.length)throw Error('请先添加作品素材。')
  if(!requestKey.current)requestKey.current=crypto.randomUUID()
  await writeStudioDraft(localKey,snapshot())
  for(const layer of doc.layers){if(assetIds.current[layer.assetId])continue;const source=sources[layer.assetId];if(!source)throw Error('素材缺失，请重新上传');const blob=await(await fetch(source)).blob();assetIds.current[layer.assetId]=await uploadAsset(blob,layer.kind==='DECORATION'?'DECORATION':'ORIGINAL');await writeStudioDraft(localKey,snapshot())}
  const document={...doc,layers:doc.layers.map(l=>({...l,assetId:assetIds.current[l.assetId]}))}
  const result=await jsonRequest('/api/studio/avatar-frame/projects',{projectId:cloud?.id,expectedVersion:cloud?.version,requestKey:requestKey.current,title,description,document})
  const saved={id:result.project.id as string,version:result.project.version as number};setCloud(saved);setReviewStatus('NONE');setSubmitted(false);submission.current=undefined
  await persist(localKey,snapshot({cloud:saved,submitted:false,submission:undefined}));return saved
 }
 async function act(type:'save'|'submit'|'copy',work:()=>Promise<void>){if(running.current)return;running.current=true;setOperation(type);setBusy(true);try{await work()}catch(error){setMessage(error instanceof Error?error.message:'操作暂未完成，请重试。')}finally{running.current=false;setBusy(false);setOperation(undefined)}}
 async function submit(makePng:()=>Promise<Blob>,aiDeclaration?:'是'|'否'){await act('submit',async()=>{
  if(!submission.current&&!accepted)throw Error('请先阅读并确认版权及投稿声明。')
  if(submitted){setMessage('该版本已提交审核。修改后可保存新版本再投稿。');return}
  const answer=submission.current?.aiDeclaration??aiDeclaration
  if(answer!=='是'&&answer!=='否')throw Error('请填写AI创作声明。')
  if(!submission.current){if(!viewerUid)throw Error('请先登录后投稿。');if(!title.trim()||title.trim()==='未命名头像框')throw Error('请为作品填写明确的名称。');const png=await makePng();const saved=await saveCloud();if(!saved)throw Error('请先保存云草稿');const finalAssetId=await uploadAsset(png,'FINAL');submission.current={projectId:saved.id,expectedVersion:saved.version,finalAssetId,copyrightDeclaration:declaration,aiDeclaration:answer}}
  const intent={...submission.current,aiDeclaration:answer}
  submission.current=intent
  await writeStudioDraft(localKey,snapshot({cloud:{id:intent.projectId,version:intent.expectedVersion},submission:intent,submitted:false}))
  const result=await jsonRequest('/api/studio/avatar-frame/submit',intent)
  setSubmitted(true);setReviewStatus(result.submission.status);await persist(localKey,snapshot({cloud:{id:submission.current.projectId,version:submission.current.expectedVersion},submitted:true}));setMessage(`已提交审核，状态：${result.submission.status==='APPROVED'?'审核通过':'待审核'}。可在我的创作查看进度。`)
 })}
 const accountDraftFingerprint=()=>accountFingerprintFor(snapshot())
 const accountDraftPersisted=()=>lastAccountFingerprint.current===accountDraftFingerprint()
 const discardAccountChanges=()=>{discardedForAccountSwitch.current=true;return true}
 async function startFresh() {
  if (!ready || running.current) return
  if (viewerUid && (doc.layers.length || cloud || description || title !== '未命名头像框')) {
   if (!(await saveLocal())) return
  }
  router.push('/studio/avatar-frame?fresh='+crypto.randomUUID())
 }
 return {ready,busy,startFresh,accountDraftFingerprint,accountDraftPersisted,discardAccountChanges,title,setTitle,description,setDescription,cloud,accepted,setAccepted,submitted,declaration,savedAt,operation,reviewStatus,retryDeclared:Boolean(submission.current?.aiDeclaration&&!submitted),pendingSubmission:Boolean(submission.current&&!submitted),saveLocal,submit,saveCloud:()=>act('save',async()=>{await saveCloud();setMessage('云草稿已保存，可在我的创作继续编辑。')}),newCopy:()=>{void act('copy',async()=>{const key=crypto.randomUUID();if(viewerUid){const saved=await persist(`avatar-frame:${viewerUid}:fresh-${key}`,snapshot({cloud:undefined,requestKey:key,submission:undefined,submitted:false}),false);if(!saved)throw Error('当前浏览器无法安全另存，请先下载PNG保留作品。');router.push('/studio/avatar-frame?fresh='+key);return}submission.current=undefined;requestKey.current=key;setCloud(undefined);setReviewStatus(undefined);setSubmitted(false);setMessage('当前内容已保留为新草稿，请保存到云端。')})}}
}
