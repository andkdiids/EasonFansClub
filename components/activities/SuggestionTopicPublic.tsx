'use client'
import Link from 'next/link'
import { useCallback,useEffect,useRef,useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { SUGGESTION_CONFIRMATION,SUGGESTION_IMAGE_ACCEPT,SUGGESTION_MAX_IMAGE_BYTES,SUGGESTION_MAX_IMAGES,suggestionRequestKey,suggestionRewardLabel,type SuggestionImage,type SuggestionProgram } from '@/lib/topic-suggestion-view'
import { SuggestionHttpError,SuggestionImagePreview,SuggestionPager,SuggestionSubmissionCard,suggestionButton,suggestionFetch,suggestionInput,suggestionPanel,suggestionPrimary } from './SuggestionTopicShared'

type LocalImage={key:string;file:File;preview:string;asset?:SuggestionImage}
type Attempt={requestKey:string;sectionId:string;sectionName:string;version:number;rewardPoints:number;badgeId:string|null;body:string;images:LocalImage[];sent:boolean}
const clearUrls=(images:LocalImage[])=>images.forEach(image=>URL.revokeObjectURL(image.preview))
function definitelyRejected(error:unknown){
  return error instanceof SuggestionHttpError&&['INVALID_SUBMISSION','SECTION_CHANGED','INVALID_ASSET','CONTENT_CONTAINS_BANNED_WORD','SUGGESTIONS_CLOSED'].includes(error.code)
}
export function SuggestionTopicPublic({activityId,viewerId,title,description}:{activityId:string;viewerId:string|null;title:string;description:string}){
  const endpoint='/api/topic-suggestions/'+encodeURIComponent(activityId)
  const [program,setProgram]=useState<SuggestionProgram|null>(null)
  const [loading,setLoading]=useState(Boolean(viewerId)),[loadError,setLoadError]=useState('')
  const [page,setPage]=useState(1),[sectionId,setSectionId]=useState(''),[body,setBody]=useState('')
  const [images,setImages]=useState<LocalImage[]>([]),imagesRef=useRef<LocalImage[]>([])
  const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[locked,setLocked]=useState(false)
  const [step,setStep]=useState(''),[error,setError]=useState(''),[success,setSuccess]=useState('')
  const fileInput=useRef<HTMLInputElement>(null)
  const attempt=useRef<Attempt|null>(null),busyRef=useRef(false),readRef=useRef<AbortController|null>(null),operation=useRef<AbortController|null>(null),active=useRef(true)
  const setLocalImages=(next:LocalImage[])=>{imagesRef.current=next;setImages(next)}
  useEffect(()=>{active.current=true;return()=>{active.current=false;readRef.current?.abort();operation.current?.abort();clearUrls(imagesRef.current)}},[])
  const load=useCallback(async(target:number):Promise<void>=>{
    if(!viewerId)return
    readRef.current?.abort()
    const controller=new AbortController();readRef.current=controller
    setLoading(true);setLoadError('')
    try{
      const result=await suggestionFetch<SuggestionProgram>(endpoint+'?page='+target,{signal:controller.signal})
      if(!controller.signal.aborted&&active.current){
        setProgram(result);setPage(result.pagination.page)
        setSectionId(current=>result.sections.some(section=>section.id===current)?current:result.sections[0]?.id||'')
        if(result.pagination.totalPages<result.pagination.page)void load(result.pagination.totalPages)
      }
    }catch(cause){if(!controller.signal.aborted&&active.current)setLoadError(cause instanceof Error?cause.message:'暂时无法读取投稿记录')}
    finally{if(!controller.signal.aborted&&active.current)setLoading(false)}
  },[endpoint,viewerId])
  useEffect(()=>{void load(1)},[load])
  const section=program?.sections.find(item=>item.id===sectionId)
  const editable=Boolean(program?.enabled&&!busy&&!locked)
  function addFiles(files:FileList|null){
    if(!files?.length||!editable)return
    const selected=Array.from(files)
    if(imagesRef.current.length+selected.length>SUGGESTION_MAX_IMAGES){setError('最多选择 9 张图片');return}
    if(selected.some(file=>file.size<1||file.size>SUGGESTION_MAX_IMAGE_BYTES||!( /^image\/(jpeg|png|webp|gif|heic|heif)$/i.test(file.type)||(!file.type&&/\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name)) ))){
      setError('请选择 JPEG、PNG、WebP、GIF、HEIC 或 HEIF 图片，每张不超过 10MB');return
    }
    try{
      const appended=selected.map(file=>({key:suggestionRequestKey(),file,preview:URL.createObjectURL(file)}))
      setLocalImages([...imagesRef.current,...appended]);setError('')
    }catch{setError('无法读取图片，请重新选择')}
  }
  function removeImage(id:string){
    if(!editable)return
    const removed=imagesRef.current.find(image=>image.key===id)
    if(removed)URL.revokeObjectURL(removed.preview)
    setLocalImages(imagesRef.current.filter(image=>image.key!==id))
  }
  function beginConfirmation(){
    if(busyRef.current)return
    if(attempt.current?.sent){setConfirm(true);return}
    if(!program?.enabled||!section||!body.trim()){setError('请选择投稿分区并填写正文');return}
    attempt.current={requestKey:suggestionRequestKey(),sectionId:section.id,sectionName:section.name,version:section.version,rewardPoints:section.rewardPoints,badgeId:section.badgeId,body:body.trim(),images:[...imagesRef.current],sent:false}
    setError('');setSuccess('');setConfirm(true)
  }
  function cancelConfirmation(){
    if(busyRef.current)return
    if(!attempt.current?.sent){attempt.current=null;setLocked(false)}
    setConfirm(false)
  }
  async function submit(){
    if(busyRef.current)return
    const current=attempt.current
    if(!current)return
    busyRef.current=true;setBusy(true);setLocked(true);setError('')
    const controller=new AbortController();operation.current=controller
    try{
      for(const image of current.images){
        if(image.asset)continue
        setStep('正在安全上传原图…')
        const form=new FormData();form.set('file',image.file)
        const response=await suggestionFetch<{image:SuggestionImage}>(endpoint+'/images',{method:'POST',body:form,signal:controller.signal})
        if(!response.image?.id)throw new Error('图片上传结果暂时无法确认')
        image.asset=response.image
        if(active.current)setLocalImages(imagesRef.current.map(item=>item.key===image.key?{...item,asset:image.asset}:item))
      }
      setStep('正在提交并确认结果…')
      current.sent=true
      const result=await suggestionFetch<{id:string;status:string;duplicate:boolean}>(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
        body:JSON.stringify({sectionId:current.sectionId,version:current.version,requestKey:current.requestKey,body:current.body,assetIds:current.images.map(image=>image.asset!.id),confirmed:true})})
      if(!result.id)throw new Error('暂时无法确认提交结果，请重试')
      if(!active.current)return
      clearUrls(imagesRef.current);setLocalImages([]);setBody('');attempt.current=null;setLocked(false);setConfirm(false)
      setSuccess('投稿已提交，等待人工审核。');void load(1)
    }catch(cause){
      if(!active.current||controller.signal.aborted)return
      if(definitelyRejected(cause)){
        attempt.current=null;setLocked(false);setConfirm(false);setError(cause instanceof Error?cause.message:'投稿未提交')
        if(cause instanceof SuggestionHttpError&&(cause.code==='SECTION_CHANGED'||cause.code==='SUGGESTIONS_CLOSED'))void load(page)
      }else{
        setError(current.sent?'暂时无法确认上一请求是否已提交，请使用同一次投稿重试确认。'+(cause instanceof Error?' '+cause.message:''):cause instanceof Error?cause.message:'图片上传失败，请重试')
        if(!current.sent)setLocked(false)
      }
    }finally{busyRef.current=false;if(active.current){setBusy(false);setStep('')}}
  }
  return <div className="min-w-0 space-y-4" data-suggestion-topic>
    <header className={suggestionPanel}>
      <Link href="/activities" className="text-sm font-bold text-[var(--primary)]">← 活动中心</Link>
      <p className="text-xs font-bold tracking-wider text-[var(--primary)]">建议话题 · 长期征集</p>
      <h1 className="break-words text-2xl font-black">{program?.title||title}</h1>
      <p className="whitespace-pre-wrap break-words text-sm leading-7">{program?.description||description}</p>
      <p className="text-xs leading-6 text-[var(--foreground-muted)]">投稿仅本人和有权限的审核人员可见。通过审核后发放对应分区奖励，无公共讨论区。</p>
    </header>
    {!viewerId?<section className={suggestionPanel}><p>请登录后选择分区投稿，并查看自己的审核记录。</p><Link className={suggestionPrimary} href={'/login?redirect='+encodeURIComponent('/activities/'+activityId)}>登录投稿</Link></section>:<>
      {loadError?<section className={suggestionPanel} role="alert"><p>{loadError}</p><button type="button" className={suggestionButton} onClick={()=>void load(page)}>重新读取</button></section>:null}
      {loading&&!program?<p role="status">正在读取建议征集…</p>:null}
      {program?<><section className={suggestionPanel} aria-label="分区投稿">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">选择分区投稿</h2><span className="text-xs text-[var(--foreground-muted)]">{program.enabled?'开放投稿':'当前暂停投稿'}</span></div>
        {!program.sections.length?<p className="text-sm text-[var(--foreground-muted)]">暂未开放投稿分区。</p>:null}
        <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="投稿分区">{program.sections.map(item=><button type="button" className={'min-w-0 space-y-2 rounded-sm border p-3 text-left '+(sectionId===item.id?'border-[var(--primary)] bg-[var(--surface-subtle)]':'border-[var(--border)] bg-[var(--surface)]')} key={item.id} disabled={!editable} aria-pressed={sectionId===item.id} onClick={()=>{setSectionId(item.id);attempt.current=null;setError('')}}>
          <strong className="block break-words">{item.name}</strong><p className="whitespace-pre-wrap break-words text-xs leading-5 text-[var(--foreground-muted)]">{item.description}</p>
          <p className="break-words text-sm font-bold text-[var(--primary)]">{suggestionRewardLabel(item.rewardPoints,item.badgeId,program.badges)}</p>
          <p className="text-xs text-[var(--foreground-muted)]">我在此分区投稿 {program.counts.sections[item.id]?.total??0} 次 · 通过 {program.counts.sections[item.id]?.approved??0} 次</p>
        </button>)}</div>
        <label className="block space-y-2 text-sm font-bold">投稿正文（必填）
          <textarea aria-label="投稿正文" className={suggestionInput+' min-h-40 resize-y'} disabled={!editable} required maxLength={20000} value={body} onChange={event=>{setBody(event.target.value);attempt.current=null;setError('')}} placeholder="请详细描述建议或反馈的问题，避免提交不必要的私人信息。"/>
        </label><p className="text-right text-xs text-[var(--foreground-muted)]">{body.length} / 20000</p>
        <div className="space-y-2"><p className="text-sm font-bold">图片附件（选填）</p><p className="text-xs text-[var(--foreground-muted)]">最多 9 张，每张不超过 10MB。原图私有上传，确认前不会提交投稿。</p>
          <input ref={fileInput} aria-label="选择图片附件" className="sr-only" type="file" multiple accept={SUGGESTION_IMAGE_ACCEPT} disabled={!editable||images.length>=SUGGESTION_MAX_IMAGES} onChange={event=>{addFiles(event.currentTarget.files);event.currentTarget.value=''}}/>
          <button type="button" className={suggestionButton} disabled={!editable||images.length>=SUGGESTION_MAX_IMAGES} onClick={()=>fileInput.current?.click()}>选择原图（{images.length}/9）</button>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{images.map(image=><div key={image.key} className="min-w-0 space-y-1"><SuggestionImagePreview src={image.preview} alt="已选择的图片附件"/><p className="truncate text-xs" title={image.file.name}>{image.file.name}</p><button type="button" className={suggestionButton} disabled={!editable} onClick={()=>removeImage(image.key)}>移除图片</button></div>)}</div>
        </div>
        {error?<p role="alert" className="text-sm text-[var(--danger)]">{error}</p>:null}
        {success?<p role="status" className="text-sm text-[var(--success)]">{success}</p>:null}
        {locked&&!busy?<p role="status" className="text-sm">上一请求尚未确认，请先完成同一次投稿的重试。</p>:null}
        <button type="button" className={suggestionPrimary+' w-full sm:w-auto'} disabled={busy||(!locked&&(!program.enabled||!section||!body.trim()))} onClick={beginConfirmation}>{locked?'继续确认上次投稿':'提交投稿'}</button>
      </section><section className={suggestionPanel} aria-label="我的投稿">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">我的投稿记录</h2><span className="text-sm">累计投稿 {program.counts.total} 次 · 通过 {program.counts.approved} 次</span></div>
        {program.submissions.length?program.submissions.map(row=><SuggestionSubmissionCard key={row.id} activityId={activityId} row={row} badges={program.badges}/>):<p className="text-sm text-[var(--foreground-muted)]">尚无投稿记录。</p>}
        <SuggestionPager pagination={program.pagination} busy={loading} onPage={target=>void load(target)}/>
      </section></>:null}
    </>}
    <ConfirmDialog open={confirm} tone="default" title="确认投稿" description={SUGGESTION_CONFIRMATION} confirmLabel={busy?'处理中…':locked?'重试确认':'确认投稿'} cancelLabel="返回修改" loading={busy} error={error} onCancel={cancelConfirmation} onConfirm={()=>void submit()}>{attempt.current?<p className="mt-3 break-words text-sm font-bold">分区：{attempt.current.sectionName} · {suggestionRewardLabel(attempt.current.rewardPoints,attempt.current.badgeId,program?.badges||[])}</p>:null}{step?<p role="status" className="mt-2 text-sm">{step}</p>:null}</ConfirmDialog>
  </div>
}
