'use client'
import {useEffect,useRef,useState} from 'react'
import {beginVoiceMedia} from '@/lib/voice-media-session'
import {pinCurrentDocumentAudioURL} from '@/lib/web-account-media-view'
export type VoiceCommentView={resourceId:string;durationMs:number;waveform:number[];hasAudibleSignal:boolean;effect?:{id:string;version:number;name:string}}
export function parseVoiceComment(value:unknown):VoiceCommentView|null{
 if(!value||typeof value!=='object')return null
 const v=value as Partial<VoiceCommentView>
 const e=v.effect,effect=e&&typeof e.id==="string"&&/^[a-z0-9-]{1,40}$/.test(e.id)&&e.id!=="original"&&Number.isSafeInteger(e.version)&&e.version>0&&typeof e.name==="string"&&e.name.length>0&&e.name.length<=12?{id:e.id,version:e.version,name:e.name}:undefined
 return typeof v.resourceId==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(v.resourceId)&&Number.isSafeInteger(v.durationMs)&&v.durationMs!>=1000&&v.durationMs!<=60_000&&Array.isArray(v.waveform)&&v.waveform.length===80&&v.waveform.every(n=>Number.isInteger(n)&&n>=0&&n<=255)?{resourceId:v.resourceId,durationMs:v.durationMs!,waveform:v.waveform,hasAudibleSignal:Boolean(v.hasAudibleSignal),...(effect?{effect}:{})}:null
}
export function voiceRequestKey(){
 const bytes=new Uint8Array(16);window.crypto.getRandomValues(bytes)
 return [...bytes].map(value=>value.toString(16).padStart(2,'0')).join('')
}
type Lease=ReturnType<typeof beginVoiceMedia>
const seconds=(ms:number)=>Math.max(0,Math.ceil(ms/1000))
export function VoiceCommentPlayer({voice,canReport=false,evidenceUrl}:{voice:VoiceCommentView;canReport?:boolean;evidenceUrl?:string|null}){
 const audioRef=useRef<HTMLAudioElement|null>(null),leaseRef=useRef<Lease|null>(null),positionRef=useRef(0),rateRef=useRef(1),mounted=useRef(false)
 const [position,setPosition]=useState(0),[playing,setPlaying]=useState(false),[loading,setLoading]=useState(false),[rate,setRate]=useState(1),[error,setError]=useState('')
 const [reportOpen,setReportOpen]=useState(false),[reason,setReason]=useState(''),[description,setDescription]=useState(''),[reportBusy,setReportBusy]=useState(false),[reportResult,setReportResult]=useState('')
 const reportRequest=useRef<AbortController|null>(null)
 function clearAudio(resume:boolean,reset=false){
  const audio=audioRef.current;audioRef.current=null
  if(audio){if(!reset&&Number.isFinite(audio.currentTime)){positionRef.current=Math.min(voice.durationMs,audio.currentTime*1000)}audio.onplaying=null;audio.onpause=null;audio.ontimeupdate=null;audio.onended=null;audio.onerror=null;audio.onloadedmetadata=null;audio.pause();audio.removeAttribute('src');audio.load()}
  const lease=leaseRef.current;leaseRef.current=null;lease?.release(resume)
  if(reset)positionRef.current=0
  if(mounted.current){setPlaying(false);setLoading(false);setPosition(positionRef.current)}
 }
 const cleanupRef=useRef(clearAudio);cleanupRef.current=clearAudio
 useEffect(()=>{
  mounted.current=true
  const retire=()=>{cleanupRef.current(false,true);reportRequest.current?.abort()}
  const hidden=()=>{if(document.hidden)cleanupRef.current(true)}
  window.addEventListener('ecfc:account-view-invalidated',retire)
  document.addEventListener('visibilitychange',hidden)
  return()=>{mounted.current=false;window.removeEventListener('ecfc:account-view-invalidated',retire);document.removeEventListener('visibilitychange',hidden);retire()}
 },[voice.resourceId])
 async function toggle(){
  if(playing||loading){clearAudio(true);return}
  setError('');setLoading(true)
  try{
   const playbackKey=voiceRequestKey(),url=pinCurrentDocumentAudioURL(evidenceUrl||'/api/voice-comment/audio/'+encodeURIComponent(voice.resourceId))
   const audio=new Audio();audio.preload='none';audio.playbackRate=rateRef.current
   const lease=beginVoiceMedia(()=>cleanupRef.current(false));leaseRef.current=lease;audioRef.current=audio
   audio.onloadedmetadata=()=>{if(audioRef.current===audio&&positionRef.current>0)try{audio.currentTime=Math.min(positionRef.current/1000,Math.max(0,audio.duration-.05))}catch{}}
   audio.ontimeupdate=()=>{if(audioRef.current===audio&&lease.isCurrent()){positionRef.current=Math.min(voice.durationMs,audio.currentTime*1000);setPosition(positionRef.current)}}
   audio.onended=()=>{if(audioRef.current===audio)clearAudio(true,true)}
   audio.onerror=()=>{if(audioRef.current===audio){setError('語音載入失敗，請重試。');clearAudio(true)}}
   audio.onpause=()=>{if(audioRef.current===audio&&!audio.ended)clearAudio(true)}
   audio.onplaying=()=>{if(audioRef.current===audio&&lease.isCurrent()){setLoading(false);setPlaying(true)}else audio.pause()}
   audio.src=url
   await audio.play()
   if(audioRef.current!==audio||!lease.isCurrent()){audio.pause();return}
   setLoading(false);setPlaying(true)
   if(!evidenceUrl)void fetch('/api/voice-comment/audio/'+encodeURIComponent(voice.resourceId)+'/event',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestKey:playbackKey})}).catch(()=>{})
  }catch{setError('暫時無法播放語音，請重試。');clearAudio(true)}
 }
 function seek(next:number){positionRef.current=next;setPosition(next);if(audioRef.current&&Number.isFinite(audioRef.current.duration))audioRef.current.currentTime=Math.min(next/1000,Math.max(0,audioRef.current.duration-.05))}
 function cycleRate(){const next=rate===1?1.5:rate===1.5?2:1;setRate(next);rateRef.current=next;if(audioRef.current)audioRef.current.playbackRate=next}
 const pct=position/voice.durationMs
 // Bin consecutive real waveform samples; preserve actual peaks without synthesizing bars.
 const barCount=seconds(voice.durationMs)<=15?24:seconds(voice.durationMs)<=30?32:40
 const displayWaveform=Array.from({length:barCount},(_,index)=>Math.max(...voice.waveform.slice(Math.floor(index*voice.waveform.length/barCount),Math.floor((index+1)*voice.waveform.length/barCount))))
 async function submitReport(){
  if(!reason||reportBusy)return
  setReportBusy(true);setReportResult('');const controller=new AbortController();reportRequest.current=controller
  try{const response=await fetch('/api/voice-comment/report/'+encodeURIComponent(voice.resourceId),{method:'POST',credentials:'same-origin',signal:controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({reason,description})});if(!response.ok)throw Error();setReportResult('已收到你的舉報，醫務部將進行審核。');setReportOpen(false)}catch{if(!controller.signal.aborted)setReportResult('舉報提交失敗，請稍後重試。')}finally{if(mounted.current)setReportBusy(false)}
 }
 return <div className="voice-comment-player w-fit max-w-full" data-resource-id={voice.resourceId}>
  <div className={`voice-comment-strip${playing?' is-playing':''}`} style={{width:Math.min(260,Math.max(150,139+seconds(voice.durationMs)*1.6)+(canReport?26:0)+(voice.effect?42:0))}}>
   <button type="button" aria-label={playing?'暫停語音':'播放語音'} aria-busy={loading} onClick={()=>void toggle()} className="voice-comment-play">
    {loading?<span className="text-[10px]">•••</span>:playing?<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 2.5h3.6v11H3zM9.4 2.5H13v11H9.4z"/></svg>:<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M5 2.8 12.8 8 5 13.2Z"/></svg>}
   </button>
   <label className="voice-comment-waveform" aria-label="語音播放進度">
    {displayWaveform.map((value,index)=><i key={index} aria-hidden="true" className={pct>0&&index/displayWaveform.length<pct?'is-played':undefined} style={{height:Math.max(2,Math.round(value/255*16))}}/>)}
    <input type="range" min="0" max={voice.durationMs} step="100" value={Math.round(position)} onChange={e=>seek(Number(e.target.value))} className="absolute inset-0 h-full w-full opacity-0" aria-label="拖動語音播放進度"/>
   </label>
   <span className="voice-comment-time">{seconds(playing?voice.durationMs-position:voice.durationMs)}″</span>
   {voice.effect?<span className="max-w-12 shrink-0 truncate rounded bg-slate-200 px-1 py-0.5 text-[9px] leading-none text-slate-600 dark:bg-slate-700 dark:text-slate-300" title={voice.effect.name}>{voice.effect.name}</span>:null}
   <button type="button" onClick={cycleRate} className="voice-comment-rate" aria-label={'倍速 '+rate}>{rate}x</button>
   {canReport?<button type="button" onClick={()=>setReportOpen(v=>!v)} aria-label="舉報語音" className="voice-comment-report">⋯</button>:null}
  </div>
  {error?<p className="mt-1 text-xs text-red-600" role="alert">{error}</p>:null}
  {reportOpen?<div className="mt-1 space-y-2 rounded-md border border-slate-200 bg-white p-2 text-sm dark:border-slate-700 dark:bg-slate-800">
   <label className="text-xs font-semibold">舉報語音<select value={reason} onChange={e=>setReason(e.target.value)} className="mt-1 block w-full rounded border bg-transparent p-1">
    <option value="">請選擇原因</option><option value="ABUSE">辱罵、人身攻擊</option><option value="SEXUAL">色情、低俗內容</option><option value="SPAM">廣告及垃圾信息</option><option value="HARASSMENT">騷擾、威脅他人</option><option value="PRIVACY">泄露他人隱私</option><option value="OTHER">其他違規內容</option>
   </select></label><textarea value={description} onChange={e=>setDescription(e.target.value)} maxLength={1000} placeholder="補充說明（選填）" rows={2} className="w-full rounded border bg-transparent p-1"/>
   <div className="flex justify-end gap-2"><button type="button" onClick={()=>setReportOpen(false)} className="px-2 py-1">取消</button><button type="button" disabled={!reason||reportBusy} onClick={()=>void submitReport()} className="rounded bg-brand-700 px-2 py-1 text-white disabled:opacity-50">提交舉報</button></div>
  </div>:null}
  {reportResult?<div className="mt-1 text-xs" role="status">{reportResult}</div>:null}
 </div>
}
