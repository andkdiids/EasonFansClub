'use client'
import {forwardRef,useEffect,useImperativeHandle,useRef,useState} from 'react'
import {beginVoiceMedia} from '@/lib/voice-media-session'
import {voiceRequestKey} from '@/components/VoiceCommentPlayer'
import {CHAMELEON_RATE,type ChameleonEffect} from '@/lib/voice-chameleon-policy'
import {decodeChameleonPcm} from '@/lib/voice-chameleon-client'
import {VoiceChameleonIcon,VoiceChameleonLock} from '@/components/VoiceChameleonIcon'
type AvailableEffect=ChameleonEffect&{unlocked:boolean}
type Permission={chameleon?:{enabled:boolean;effects:AvailableEffect[]};historyEvidence?:string;syncing?:boolean;enabled:boolean;seconds:0|15|30|45|60;registeredDays:number;historicalLongestCheckin:number;historicalMaxSeconds:number;dailyTaskStreak:number;taskStreakExact:boolean;longQualificationSeconds:number;adminExempt:boolean;firstAdvancedDays:number;nestedReplyEnabled:boolean;textWithVoiceEnabled:boolean;advancedActive:boolean;unrepairedDays:number;recoveryRequired:number;recoveryProgress:number;recoveryRemaining:number;penalty:{permanent:boolean;startsAt:string|null;endsAt:string|null;effectiveViolationCount:number;reason:string|null}|null;globallyBlocked:boolean;stages:{seconds:number;registrationDays:number;checkinDays:number}[]}
export type VoiceDraftState={ready:boolean;busy:boolean;open:boolean}
export type VoiceCommentComposerHandle={prepareForSend:()=>Promise<string|undefined>;clear:()=>void}
type Props={postId:string;enabled?:boolean;accountKey?:string;disabled?:boolean;blocked?:boolean;nested?:boolean;hasText?:boolean;onStateChange:(state:VoiceDraftState)=>void}
type Lease=ReturnType<typeof beginVoiceMedia>
// Prefer explicitly negotiated Opus on Chromium; Safari falls back to explicit AAC.
// A generic MP4 support claim alone does not guarantee the browser encodes AAC.
const formats=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4;codecs=mp4a.40.2','audio/mp4','audio/webm']
let cached:{scope:string;at:number;promise:Promise<Permission|null>}|null=null
function scopeKey(accountKey?:string){const d=document.documentElement.dataset;return [accountKey||'',d.ecfcAccountScope||'',d.ecfcLegacyOwner||'',d.ecfcLegacyVersion||''].join('|')}
async function loadPermission(scope:string,force=false){
 if(!force&&cached&&cached.scope===scope&&Date.now()-cached.at<10_000)return cached.promise
 const promise=fetch('/api/voice-comment/permission',{credentials:'same-origin',cache:'no-store'}).then(async r=>{
  if(r.status===404)return null
  if(!r.ok)throw Error('語音權限暫時無法讀取')
  const j=await r.json();if(!j.ok||!j.data||!Array.isArray(j.data.stages))throw Error('語音權限暫時無法讀取')
  return j.data.enabled?j.data as Permission:null
 }).catch(e=>{if(cached?.scope===scope)cached=null;throw e})
 cached={scope,at:Date.now(),promise};return promise
}
function errorText(code:unknown){
 switch(code){
  case 'CHAMELEON_EFFECT_UNAVAILABLE':return '音效設定或權限已變更，請重新選擇或使用原聲。'
  case 'CHAMELEON_SOURCE_DURATION_LIMIT':case 'CHAMELEON_OUTPUT_DURATION_MISMATCH':return '變聲時長不符合目前權限，請重新選擇音效。'
  case 'CHAMELEON_FORMAT_INVALID':return '目前無法發送此變聲格式，可使用原聲。'
  case 'VOICE_COMMENT_NOT_PERMITTED':return '目前沒有語音發布權限，請查看成長條件或處罰狀態。'
  case 'VOICE_COMMENT_DURATION_LIMIT':case 'VOICE_AUDIO_DURATION_LIMIT':return '錄音超過目前可用時長，請重新錄製。'
  case 'VOICE_AUDIO_TOO_SHORT':return '語音不足1秒，請重新錄製。'
  case 'VOICE_UPLOAD_PENDING':case 'VOICE_UPLOAD_BUSY':return '語音正在處理，請稍後重試。'
  case 'VOICE_ATTACHMENT_CONFLICT':case 'VOICE_UPLOAD_REQUEST_CONFLICT':return '語音草稿已改變，請重新錄製。'
  case 'VOICE_COMMENT_VARIANT_DISABLED':return '目前不支持這種語音評論組合。'
  case 'VOICE_TOPIC_SUBMISSION_UNSUPPORTED':return '此投稿表單暫不支持語音。'
  default:return '語音上傳失敗，請稍後重試，原錄音仍保留。'
 }
}
export const VoiceCommentComposer=forwardRef<VoiceCommentComposerHandle,Props>(function VoiceCommentComposer({postId,enabled=true,accountKey,disabled=false,blocked=false,nested=false,hasText=false,onStateChange},ref){
 const [permission,setPermission]=useState<Permission|null>(null),[open,setOpen]=useState(false),[permissionError,setPermissionError]=useState(''),[status,setStatus]=useState<'idle'|'requesting'|'recording'|'preview'|'uploading'>('idle')
 const [elapsed,setElapsed]=useState(0),[wave,setWave]=useState<number[]>([]),[previewPlaying,setPreviewPlaying]=useState(false),[error,setError]=useState('')
 const [effectsOpen,setEffectsOpen]=useState(false),[selectedEffect,setSelectedEffect]=useState("original"),[processing,setProcessing]=useState(false),[effectNotice,setEffectNotice]=useState("")
 const rawOriginal=useRef<Blob|null>(null),originalWave=useRef<number[]>([]),originalElapsed=useRef(0),decodedPCM=useRef<Float32Array|null>(null),effectChoice=useRef<{effectId:string;effectVersion:number;sourceMs:number}|null>(null),effectWorker=useRef<Worker|null>(null),effectGeneration=useRef(0),processingRef=useRef(false)
 const generation=useRef(0),mounted=useRef(false),retired=useRef(false),media=useRef<MediaStream|null>(null),recorder=useRef<MediaRecorder|null>(null),context=useRef<AudioContext|null>(null),captureLease=useRef<Lease|null>(null),previewLease=useRef<Lease|null>(null),previewAudio=useRef<HTMLAudioElement|null>(null),previewUrl=useRef<string|null>(null),frame=useRef(0),timer=useRef<ReturnType<typeof setTimeout>|null>(null),samples=useRef<number[]>([]),started=useRef(0),blob=useRef<Blob|null>(null),key=useRef(''),uploaded=useRef<string|null>(null),uploadRequest=useRef<AbortController|null>(null)
 function stopSampling(){if(frame.current)cancelAnimationFrame(frame.current);frame.current=0;if(timer.current)clearTimeout(timer.current);timer.current=null}
 function releaseMic(resume:boolean){
  stopSampling();media.current?.getTracks().forEach(track=>track.stop());media.current=null
  const c=context.current;context.current=null;if(c)void c.close().catch(()=>{})
  const lease=captureLease.current;captureLease.current=null;lease?.release(resume)
 }
 function stopPreview(resume=true){const audio=previewAudio.current;previewAudio.current=null;if(audio){audio.onended=null;audio.onerror=null;audio.onpause=null;audio.pause();audio.removeAttribute('src');audio.load()}const lease=previewLease.current;previewLease.current=null;lease?.release(resume);if(mounted.current)setPreviewPlaying(false)}
 function cancelEffect(){effectGeneration.current++;effectWorker.current?.terminate();effectWorker.current=null;processingRef.current=false;if(mounted.current)setProcessing(false)}
 function replacePreview(next:Blob,peaks:number[],duration:number){stopPreview();if(previewUrl.current)URL.revokeObjectURL(previewUrl.current);previewUrl.current=URL.createObjectURL(next);blob.current=next;key.current=voiceRequestKey();uploaded.current=null;setWave(peaks);setElapsed(duration)}
 function clear(resume=true){
  cancelEffect();rawOriginal.current=null;decodedPCM.current=null;effectChoice.current=null;originalWave.current=[];originalElapsed.current=0
  if(mounted.current){setEffectsOpen(false);setSelectedEffect("original");setEffectNotice("")}
  generation.current++;uploadRequest.current?.abort();uploadRequest.current=null
  const r=recorder.current;recorder.current=null
  if(r&&r.state!=='inactive'){r.onstop=null;r.ondataavailable=null;r.onerror=null;try{r.stop()}catch{}}
  releaseMic(resume);stopPreview(resume);if(previewUrl.current)URL.revokeObjectURL(previewUrl.current);previewUrl.current=null
  blob.current=null;key.current='';uploaded.current=null;samples.current=[]
  if(mounted.current){setElapsed(0);setWave([]);setStatus('idle');setError('')}
 }
 const clearRef=useRef(clear);clearRef.current=clear
 function requestPermission(force=false){
  const scope=scopeKey(accountKey),g=generation.current
  void loadPermission(scope,force).then(p=>{if(mounted.current&&!retired.current&&generation.current===g){setPermission(p);setPermissionError('');if(!p)setOpen(false)}}).catch(()=>{if(mounted.current&&!retired.current&&generation.current===g)setPermissionError('語音權限暫時無法讀取')})
 }
 useEffect(()=>{
  mounted.current=true;retired.current=false
  setPermission(null);setPermissionError('');setOpen(false)
  if(enabled)requestPermission()
  const retire=()=>{retired.current=true;cached=null;clearRef.current(false);setOpen(false);setPermission(null)}
  const hidden=()=>{if(document.hidden){stopPreview(true);cancelEffect();if(recorder.current?.state==='recording')try{recorder.current.stop()}catch{clearRef.current(false)}}}
  window.addEventListener('ecfc:account-view-invalidated',retire);document.addEventListener('visibilitychange',hidden)
  return()=>{mounted.current=false;window.removeEventListener('ecfc:account-view-invalidated',retire);document.removeEventListener('visibilitychange',hidden);clearRef.current(false)}
 // Permission source is scoped to the existing comment document/account.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[postId,enabled,accountKey])
 useEffect(()=>{onStateChange({ready:!processing&&(status==='preview'||status==='uploading'),busy:processing||status==='requesting'||status==='recording'||status==='uploading',open})},[status,open,processing,onStateChange])
 async function start(){
  if(!permission?.seconds||blocked||disabled||retired.current)return
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){setError('目前裝置不支持錄音，仍可正常發送文字評論。');return}
  if(nested&&!permission.nestedReplyEnabled){setError('目前未開放樓中樓語音。');return}
  clear();const g=++generation.current,max=permission.seconds
  setStatus('requesting');setError('')
  try{
   captureLease.current=beginVoiceMedia(()=>{clearRef.current(false);setError('錄音已因新的音頻操作停止。')})
   const AC=window.AudioContext||(window as typeof window&{webkitAudioContext?:typeof AudioContext}).webkitAudioContext
   if(AC){try{context.current=new AC();void context.current.resume().catch(()=>{})}catch{}}
   const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:{ideal:1},echoCancellation:true,noiseSuppression:true,autoGainControl:true}})
   if(g!==generation.current||retired.current||!mounted.current){stream.getTracks().forEach(track=>track.stop());return}
   media.current=stream
   const mime=formats.find(m=>typeof MediaRecorder.isTypeSupported!=='function'||MediaRecorder.isTypeSupported(m))
   if(!mime)throw Error('不支援跨端錄音格式')
   const r=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:48000}),chunks:Blob[]=[];recorder.current=r
   let analyser:AnalyserNode|null=null
   try{const c=context.current;if(c){analyser=c.createAnalyser();analyser.fftSize=256;c.createMediaStreamSource(stream).connect(analyser)}}catch{analyser=null}
   const bins=new Uint8Array(256)
   r.ondataavailable=e=>{if(g===generation.current&&e.data.size)chunks.push(e.data)}
   r.onerror=()=>{if(g===generation.current){clear();setError('錄音中斷，請重新錄製。')}}
   r.onstop=()=>{
    if(g!==generation.current)return
    const duration=Math.min(max*1000,Math.max(0,performance.now()-started.current))
    recorder.current=null;releaseMic(true)
    const out=new Blob(chunks,{type:r.mimeType||mime})
    if(duration<1000||!out.size){setStatus('idle');setError('語音不足1秒，請重新錄製。');return}
    blob.current=out;key.current=voiceRequestKey();uploaded.current=null
    previewUrl.current=URL.createObjectURL(out)
    const actual=samples.current;const peaks=Array.from({length:40},(_,i)=>{const from=Math.floor(i*actual.length/40),to=Math.max(from+1,Math.floor((i+1)*actual.length/40));return Math.max(0,...actual.slice(from,to))})
    rawOriginal.current=out;originalWave.current=peaks;originalElapsed.current=duration;decodedPCM.current=null;effectChoice.current=null;setSelectedEffect("original");setEffectsOpen(false)
    setWave(peaks);setElapsed(duration);setStatus('preview')
    if(actual.length&&Math.max(...actual)<.025)setError('暫未檢測到明顯聲音，可先試聽確認。')
   }
   stream.getAudioTracks().forEach(track=>track.addEventListener('ended',()=>{if(g===generation.current&&r.state==='recording')try{r.stop()}catch{clear()}},{once:true}))
   r.start(250);started.current=performance.now();setStatus('recording')
   let tick=0
   const sample=()=>{if(g!==generation.current||r.state!=='recording')return
    const ms=Math.min(max*1000,performance.now()-started.current);setElapsed(ms)
    if(analyser&&++tick%3===0){analyser.getByteTimeDomainData(bins);let peak=0;for(const n of bins)peak=Math.max(peak,Math.abs(n-128)/128);samples.current.push(peak);if(samples.current.length>1200)samples.current.shift();setWave(samples.current.slice(-40))}
    frame.current=requestAnimationFrame(sample)
   }
   frame.current=requestAnimationFrame(sample)
   timer.current=setTimeout(()=>{if(r.state==='recording')try{r.stop()}catch{clear()}},Math.max(1000,max*1000-80))
  }catch(err){if(g!==generation.current)return;clear();setError(err instanceof DOMException&&err.name==='NotAllowedError'?'麥克風權限被拒絕，請在瀏覽器或裝置設定中開啟後重試。':'無法開始錄音，請檢查裝置及權限。')}
 }
 function finish(){const r=recorder.current;if(r?.state==='recording')try{r.stop()}catch{clear();setError('錄音未能正常完成。')}}
 async function chooseEffect(effect:AvailableEffect){
  setEffectNotice("");if(!rawOriginal.current||!permission?.seconds||retired.current||uploadRequest.current)return
  if(!effect.unlocked){setEffectNotice("解鎖"+effect.unlockSeconds+"秒語音權限後即可使用。");return}
  cancelEffect();stopPreview();const raw=rawOriginal.current,g=generation.current,t=effectGeneration.current,max=permission.seconds
  if(effect.id==="original"){effectChoice.current=null;setSelectedEffect("original");replacePreview(raw,originalWave.current,originalElapsed.current);return}
  processingRef.current=true;setProcessing(true);const begin=performance.now(),requestKey=voiceRequestKey()
  const stillCurrent=()=>g===generation.current&&t===effectGeneration.current&&mounted.current&&!retired.current
  const telemetry=(succeeded:boolean)=>{void fetch("/api/voice-comment/chameleon/event",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({requestKey,effectId:effect.id,effectVersion:effect.version,succeeded,processingMs:Math.min(120000,Math.max(0,Math.round(performance.now()-begin)))})}).catch(()=>{})}
  const failed=(unsupported=false)=>{if(!stillCurrent())return;cancelEffect();setEffectNotice(unsupported?"此裝置暫不支援變聲，可繼續使用原聲。":"變聲暫時失敗，可重試或使用原聲。");telemetry(false)}
  try{
   const pcm=decodedPCM.current??await decodeChameleonPcm(raw,max);if(!stillCurrent())return;decodedPCM.current=pcm
   const worker=new Worker(new URL("../lib/voice-chameleon-worker.ts",import.meta.url));effectWorker.current=worker
   worker.onerror=()=>failed()
   worker.onmessage=(event)=>{if(!stillCurrent())return;const result=event.data;if(result?.id!==t||!result.ok||!(result.wav instanceof ArrayBuffer)||!Array.isArray(result.waveform)||!Number.isInteger(result.durationMs)||result.durationMs<1000||result.durationMs>max*1000){failed();return}
    const next=new Blob([result.wav],{type:"audio/wav"});effectChoice.current={effectId:effect.id,effectVersion:effect.version,sourceMs:Math.ceil(pcm.length*1000/CHAMELEON_RATE)};setSelectedEffect(effect.id);replacePreview(next,result.waveform,result.durationMs);cancelEffect();telemetry(true)
   }
   const copy=pcm.slice().buffer;worker.postMessage({id:t,pcm:copy,params:effect.params,maxSeconds:max},[copy])
  }catch(error){failed(error instanceof Error&&error.message==="CHAMELEON_UNSUPPORTED")}
 }
 async function preview(){
  if(processingRef.current)return
  if(previewPlaying){stopPreview();return}
  if(!previewUrl.current||retired.current)return
  try{const audio=new Audio(previewUrl.current);const lease=beginVoiceMedia(()=>stopPreview(false));previewLease.current=lease;previewAudio.current=audio;audio.onended=()=>stopPreview();audio.onpause=()=>stopPreview();audio.onerror=()=>{stopPreview();setError('無法試聽，請重新錄製。')};await audio.play();if(previewAudio.current===audio&&lease.isCurrent())setPreviewPlaying(true)}
  catch{stopPreview();setError('無法試聽，請重試。')}
 }
 useImperativeHandle(ref,()=>({clear:()=>{clear();setOpen(false)},prepareForSend:async()=>{
  if(processingRef.current)throw Error("變聲處理中，請稍候。")
  if(!blob.current){if(status==='requesting'||status==='recording')throw Error('請先完成錄音');return undefined}
  if(retired.current)throw Error('帳號已切換，請重新錄製。')
  if(hasText&&permission&&!permission.textWithVoiceEnabled)throw Error('目前不支持文字與語音組合。')
  if(uploaded.current)return uploaded.current
  if(status==='uploading'||uploadRequest.current)throw Error('語音正在上傳')
  stopPreview();setStatus('uploading');const g=generation.current,controller=new AbortController();uploadRequest.current=controller
  try{
   const choice=effectChoice.current,params=new URLSearchParams({postId,requestKey:key.current,...(choice?{effectId:choice.effectId,effectVersion:String(choice.effectVersion),sourceMs:String(choice.sourceMs)}:{})})
   const response=await fetch('/api/voice-comment/upload?'+params.toString(),{method:'POST',credentials:'same-origin',headers:{'Content-Type':blob.current.type},body:blob.current,signal:controller.signal})
   const data=await response.json().catch(()=>null)
   if(!response.ok||!data?.ok||typeof data.data?.resourceId!=='string')throw Error(errorText(data?.code))
   if(g!==generation.current||retired.current)throw Error('帳號已切換，請重新錄製。')
   uploaded.current=data.data.resourceId;return uploaded.current||undefined
  }finally{if(g===generation.current&&mounted.current)setStatus('preview');if(uploadRequest.current===controller)uploadRequest.current=null}
 }}))
 if(!enabled||(!permission&&!permissionError))return null
 const allowed=Boolean(permission?.seconds&&(!nested||permission.nestedReplyEnabled))
 return <>
  <button type="button" disabled={disabled||blocked} onClick={()=>{if(!open){setOpen(true);requestPermission(true)}else{clear();setOpen(false)}}} aria-expanded={open} aria-label={allowed?'語音評論':'語音權限說明'} className="voice-comment-trigger inline-flex h-10 shrink-0 items-center justify-center rounded-md border border-slate-200 px-2.5 text-slate-700 dark:border-slate-700 dark:text-slate-200 disabled:opacity-50">
   <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0014 0v-2M12 19v3M8 22h8"/></svg>{!allowed?<span className="ml-0.5 text-xs">🔒</span>:null}
  </button>
  {open?<div className="voice-comment-panel order-last w-full min-w-0 basis-full space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200" aria-label="語音錄製面板">
   {permissionError?<p role="alert">{permissionError}</p>:null}{permission?.historyEvidence==="EXEMPTION_UNVERIFIED"?<p className="text-xs text-amber-700 dark:text-amber-300">歷史故障日結算證據不足，醫務部尚未確認修正結果。</p>:permission?.syncing?<p className="text-xs text-slate-500">正在重新核算真實活躍資格，請稍後查看。</p>:null}
   {permission&&!allowed?<div className="space-y-1 text-xs">
    {permission.penalty?<><b>{permission.penalty.permanent?'語音權限已永久停用':'語音權限已暫停'}</b><p>累計確認違規 {permission.penalty.effectiveViolationCount} 次</p>{permission.penalty.reason?<p>原因：{permission.penalty.reason}</p>:null}{permission.penalty.startsAt?<p>開始：{new Date(permission.penalty.startsAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}（北京時間）</p>:null}{permission.penalty.endsAt?<p>限制至 {new Date(permission.penalty.endsAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}（北京時間） · 尚餘 {Math.max(0,Math.ceil((Date.parse(permission.penalty.endsAt)-Date.now())/3600000))} 小時</p>:<p>如有異議可通過反饋渠道聯繫醫務部。</p>}</>:permission.globallyBlocked?<b>目前帳號不能發送語音。</b>:<><b>語音成長權限</b><p>目前最長 {permission.seconds} 秒 · 歷史最高 {permission.historicalMaxSeconds} 秒</p>{permission.stages.map(stage=><p key={stage.seconds}>{stage.seconds}秒：註冊 {permission.registeredDays}/{stage.registrationDays}天 · 歷史連續掛號 {permission.historicalLongestCheckin}/{stage.checkinDays}天{stage.seconds>15?' · 每日任務 '+permission.dailyTaskStreak+'/'+permission.firstAdvancedDays+'天':''}</p>)}</>}
   </div>:null}
   {allowed&&permission?<><div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><details className="min-w-0 flex-1 text-xs"><summary aria-label={`語音成長權限 · ${permission.seconds}秒`} className="cursor-pointer font-semibold"><span className="md:hidden">{permission.seconds}秒語音</span><span className="hidden md:inline">語音成長權限 · {permission.seconds}秒</span></summary><p>歷史最高已解鎖 {permission.historicalMaxSeconds}秒 · 長期資格 {permission.longQualificationSeconds}秒{permission.adminExempt?' · 管理員':''}</p>{permission.stages.map(stage=><p key={stage.seconds}>{stage.seconds}秒：註冊 {permission.registeredDays}/{stage.registrationDays}天 · 歷史最長掛號 {permission.historicalLongestCheckin}/{stage.checkinDays}天{stage.seconds>15?' · 每日任務 '+(permission.taskStreakExact?'':'至少')+permission.dailyTaskStreak+'/'+permission.firstAdvancedDays+'天':''}</p>)}</details>{status==='idle'?<button type="button" onClick={()=>void start()} disabled={disabled||blocked} className="min-h-10 shrink-0 rounded-md bg-brand-700 px-3 text-xs font-semibold text-white disabled:opacity-50">開始錄音</button>:<span className="shrink-0 text-xs tabular-nums">{(elapsed/1000).toFixed(1)}s / {permission.seconds}s</span>}</div>
    {permission.unrepairedDays>0&&permission.recoveryRequired>0?<div className="text-xs text-slate-600 dark:text-slate-300">高級權限恢復：{permission.recoveryProgress}/{permission.recoveryRequired}天，還需連續完成 {permission.recoveryRemaining} 天每日任務。<button type="button" disabled={status==='recording'||status==='requesting'} onClick={()=>window.dispatchEvent(new CustomEvent('friend-dock:open',{detail:{action:'growth-today'}}))} className="ml-2 underline">前往今天只做一件事</button></div>:null}
    {status==='recording'||status==='preview'||status==='uploading'?<><div className="flex h-8 items-center gap-0.5 overflow-hidden" aria-label="實時錄音聲紋">{wave.map((n,i)=><i key={i} className="min-w-px flex-1 rounded bg-brand-500" style={{height:Math.max(2,Math.round(n*32))}}/>)}</div><progress className="h-1 w-full" value={elapsed} max={permission.seconds*1000}/></>:null}
    {status!=='idle'?<div className="flex flex-wrap items-center gap-1.5 text-xs">
     {status==='requesting'?<span>正在等待麥克風授權…</span>:null}
     {status==='recording'?<button type="button" onClick={finish} className="min-h-10 rounded-md bg-brand-700 px-3 text-white">完成錄音</button>:null}
     {status==='preview'?<><button type="button" onClick={()=>void preview()} className="min-h-10 rounded-md border px-3">{previewPlaying?'暫停試聽':'試聽'}</button><button type="button" onClick={()=>{clear();void start()}} className="min-h-10 rounded-md border px-3">重新錄製</button></>:null}
     {status==="preview"&&permission.chameleon?.enabled?<button type="button" onClick={()=>{if(effectsOpen){cancelEffect();stopPreview();setEffectNotice("")}setEffectsOpen(v=>!v)}} aria-expanded={effectsOpen} aria-label="變色龍" className="min-h-9 rounded-md border px-2 text-xs font-semibold"><span aria-hidden="true" className="mr-1">⌁</span>變色龍{selectedEffect!=="original"? " · "+permission.chameleon.effects.find(e=>e.id===selectedEffect)?.name:""}</button>:null}
     {status==='uploading'?<span>語音上傳中…</span>:null}
     {status!=='uploading'?<button type="button" onClick={()=>clear()} className="min-h-10 rounded-md border px-3">{status==='preview'?'刪除':'取消'}</button>:null}
     {status==='preview'?<span className="hidden text-slate-500 dark:text-slate-300 md:inline">確認後發布</span>:null}
    </div>:null}
    {status==="preview"&&effectsOpen&&permission.chameleon?.enabled?<div className="space-y-1.5 rounded border border-slate-200 p-1.5 dark:border-slate-700" aria-label="變色龍音效"><div className="grid grid-cols-4 gap-1">{permission.chameleon.effects.map(effect=><button type="button" key={effect.id} aria-pressed={selectedEffect===effect.id} onClick={()=>void chooseEffect(effect)} className={"relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded border px-0.5 py-1 text-[10px] leading-tight "+(selectedEffect===effect.id?"border-brand-500 bg-brand-50 text-brand-700 dark:bg-slate-700 dark:text-brand-200":"border-transparent hover:border-slate-300")+(effect.unlocked?"":" opacity-50")}><VoiceChameleonIcon icon={effect.icon}/><span className="w-full truncate text-center">{effect.name}</span>{!effect.unlocked?<span aria-label="尚未解鎖" className="absolute right-1 top-1"><VoiceChameleonLock/></span>:null}</button>)}</div>{processing?<span role="status" className="text-xs opacity-70">變聲處理中…</span>:null}{effectNotice?<p role="status" className="text-xs opacity-80">{effectNotice}</p>:null}</div>:null}
    </>:null}
   {error?<p className="text-xs text-red-600" role="status">{error}</p>:null}
  </div>:null}
 </>
})
