'use client'
import Link from 'next/link'
import {useEffect,useState,useCallback} from 'react'
import {VoiceCommentPlayer,parseVoiceComment} from '@/components/VoiceCommentPlayer'
import {SafeAvatar} from '@/components/SafeAvatar'
type CaseRow={id:string;resourceId:string;originalPostId:string;originalReplyId:string;subjectUid:number|null;status:string;reportCount:number;firstReportedAt:string;lastReportedAt:string;temporarilyHiddenAt:string|null;decisionReason:string|null;evidenceUrl:string|null;evidenceContext?:{postTitle?:string;replyText?:string;parentId?:string|null};Resource:{durationMs:number;waveform:number[];transcriptionText?:string|null;chameleonEffectId?:string|null;chameleonEffectVersion?:number|null;chameleonEffectName?:string|null};Reports:{reasonCode:string;description:string|null;createdAt:string}[];subject?:{id:string;uid:number;nickname:string;avatarUrl:string|null}|null;violationCount:number;penalty?:{permanent:boolean;endsAt:string|null}|null;expectedPenalty?:{confirmedCount:number;permanent:boolean;endsAt:string|null}|null}
const reasons:Record<string,string>={ABUSE:'辱罵、人身攻擊',SEXUAL:'色情、低俗內容',SPAM:'廣告及垃圾信息',HARASSMENT:'騷擾、威脅他人',PRIVACY:'泄露他人隱私',OTHER:'其他違規內容'}
const statuses:Record<string,string>={PENDING:'待審核',CONFIRMED:'已確認違規',DISMISSED:'舉報不成立',REVERSED:'已撤銷處罰',ALL:'全部'}
const date=(value:string|null|undefined)=>value?new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—'
export function VoiceReviewPanel({canManage}:{canManage:boolean}){
 const [status,setStatus]=useState('PENDING'),[search,setSearch]=useState(''),[reasonFilter,setReasonFilter]=useState(''),[page,setPage]=useState(1),[start,setStart]=useState(''),[end,setEnd]=useState(''),[reload,setReload]=useState(0)
 const [rows,setRows]=useState<CaseRow[]>([]),[pending,setPending]=useState(0),[total,setTotal]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState(''),[selected,setSelected]=useState<string|null>(null),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[preview,setPreview]=useState<{token:string;mode:'CONFIRM'|'REVERSE';label:string}|null>(null)
 useEffect(()=>{const controller=new AbortController();setLoading(true);setError('');const query=new URLSearchParams({status,search,reason:reasonFilter,page:String(page),...(start?{start}:{}),...(end?{end}:{})})
  void fetch('/api/admin/voice-comments/reports?'+query,{cache:'no-store',credentials:'same-origin',signal:controller.signal}).then(async response=>{if(!response.ok)throw Error('無法讀取語音舉報');const data=await response.json();if(controller.signal.aborted)return;setRows(data.items??[]);setPending(data.pending??0);setTotal(data.total??0)}).catch(e=>{if(!controller.signal.aborted)setError(e.message)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)})
  return()=>controller.abort()
 },[status,search,reasonFilter,page,start,end,reload])
 const select=(id:string)=>{setSelected(s=>s===id?null:id);setReason('');setPreview(null);setError('')}
 const act=useCallback(async(row:CaseRow,action:'HIDE'|'DISMISS'|'PREVIEW'|'CONFIRM'|'REVERSE',mode:'CONFIRM'|'REVERSE'='CONFIRM')=>{
  if(busy||!reason.trim()){setError('請填寫審核原因。');return}
  setBusy(true);setError('')
  try{
   const url='/api/admin/voice-comments/reports/'+encodeURIComponent(row.id)+(mode==='REVERSE'?'/reverse':'')
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,reason,previewToken:preview?.token})})
   const result=await response.json().catch(()=>null)
   if(!response.ok||!result?.ok)throw Error(result?.code==='VOICE_REVIEW_CONFIRMATION_REQUIRED'?'確認資訊已失效，請重新預覽。':result?.code||'審核失敗')
   if(action==='PREVIEW'){
    const p=result.data.penalty??result.data
    setPreview({token:result.data.previewToken,mode,label:(p.permanent?'永久限制':p.endsAt?'限制至 '+date(p.endsAt):'解除目前限制')+' · 變更後有效違規 '+(p.confirmedCount??p.effectiveCount)+' 次'})
   }else{setPreview(null);setReason('');setReload(n=>n+1)}
  }catch(e){setError(e instanceof Error?e.message:'審核失敗')}
  finally{setBusy(false)}
 },[busy,reason,preview])
 return <section className="space-y-3">
  <div className="flex flex-wrap items-center gap-2"><b>語音舉報待審核：{pending}</b>{Object.entries(statuses).map(([value,label])=><button key={value} type="button" onClick={()=>{setStatus(value);setPage(1)}} className={'rounded border px-3 py-1.5 text-sm '+(status===value?'bg-brand-700 text-white':'')}>{label}</button>)}</div>
  <div className="flex flex-wrap gap-2 rounded-lg border p-3 text-sm">
   <input value={search} onChange={e=>{setSearch(e.target.value);setPage(1)}} placeholder="搜尋 UID / 暱稱" className="min-w-36 flex-1 rounded border bg-transparent p-2"/>
   <select value={reasonFilter} onChange={e=>{setReasonFilter(e.target.value);setPage(1)}} className="rounded border bg-transparent p-2"><option value="">全部原因</option>{Object.entries(reasons).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>
   <input type="date" aria-label="開始日期" value={start} onChange={e=>{setStart(e.target.value);setPage(1)}} className="rounded border bg-transparent p-2"/><input type="date" aria-label="結束日期" value={end} onChange={e=>{setEnd(e.target.value);setPage(1)}} className="rounded border bg-transparent p-2"/>
  </div>
  {error?<p role="alert" className="text-sm text-red-600">{error}</p>:null}
  {loading?<p role="status" className="text-sm opacity-60">載入中…</p>:null}
  {!loading&&!rows.length?<p className="rounded border p-4 text-center text-sm opacity-60">暫無語音舉報</p>:null}
  {rows.map(row=>{
   const voice=parseVoiceComment({resourceId:row.resourceId,durationMs:row.Resource.durationMs,waveform:row.Resource.waveform,hasAudibleSignal:true,...(row.Resource.chameleonEffectId?{effect:{id:row.Resource.chameleonEffectId,version:row.Resource.chameleonEffectVersion,name:row.Resource.chameleonEffectName}}:{})})
   return <article key={row.id} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
    <button type="button" onClick={()=>select(row.id)} className="flex w-full min-w-0 items-center gap-3 text-left" aria-expanded={selected===row.id}>
     <span className="avatar-frame-fit-slot grid h-9 w-9 shrink-0 place-items-center rounded-full"><SafeAvatar src={row.subject?.avatarUrl||null} name={row.subject?.nickname||'院友'} uid={row.subject?.uid||0} frameOutset={4}/></span>
     <div className="min-w-0 flex-1"><b className="block truncate">{row.subject?.nickname||'歷史用戶'} · UID {row.subject?.uid??row.subjectUid??'—'}</b><span className="text-xs opacity-70">{date(row.lastReportedAt)} · {row.reportCount} 人舉報</span></div>
     <span className="text-sm font-semibold">{statuses[row.status]||row.status}</span>
    </button>
    {selected===row.id?<div className="mt-3 space-y-3 border-t pt-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-2"><div><b>原帖</b>：{row.evidenceContext?.postTitle||'—'} <Link className="text-brand-700 underline" href={'/posts/'+row.originalPostId+'?focus='+row.originalReplyId}>查看上下文</Link></div><div>首次舉報：{date(row.firstReportedAt)}</div><div>確認違規次數：{row.violationCount}</div><div>目前限制：{row.penalty?.permanent?'永久':row.penalty?.endsAt?date(row.penalty.endsAt):'無'}</div></div>
      {row.evidenceContext?.replyText?<p className="break-all rounded bg-slate-100 p-2 dark:bg-slate-800">{row.evidenceContext.replyText}</p>:null}
      {voice&&row.evidenceUrl?<VoiceCommentPlayer voice={voice} evidenceUrl={row.evidenceUrl}/>:<p className="opacity-60">受限語音證據已不可用</p>}
      {row.Resource.chameleonEffectId?<p className="text-xs">變色龍：{row.Resource.chameleonEffectName} · 版本 {row.Resource.chameleonEffectVersion}</p>:null}
      {row.Resource.transcriptionText?<div><b>轉寫（輔助）</b><p>{row.Resource.transcriptionText}</p></div>:null}
      <div><b>舉報原因及補充說明（{row.reportCount} 人）</b>{row.Reports.map((report,i)=><p key={i} className="border-b py-1">{reasons[report.reasonCode]||report.reasonCode} {report.description||''}</p>)}</div>
      {row.decisionReason?<p>原審核原因：{row.decisionReason}</p>:null}
      {row.status==='PENDING'||row.status==='CONFIRMED'&&canManage?<><textarea className="w-full rounded border bg-transparent p-2" rows={2} maxLength={1000} value={reason} onChange={e=>{setReason(e.target.value);setPreview(null)}} placeholder="請填寫審核原因"/><div className="flex flex-wrap gap-2">
       {row.status==='PENDING'?<>{!row.temporarilyHiddenAt?<button disabled={busy} onClick={()=>void act(row,'HIDE')} className="rounded border px-3 py-2">臨時隱藏</button>:<span>已臨時隱藏</span>}<button disabled={busy} onClick={()=>void act(row,'DISMISS')} className="rounded border px-3 py-2">舉報不成立</button><button disabled={busy} onClick={()=>void act(row,'PREVIEW')} className="rounded bg-brand-700 px-3 py-2 text-white">確認違規</button></>:<button disabled={busy} onClick={()=>void act(row,'PREVIEW','REVERSE')} className="rounded border px-3 py-2">撤銷錯誤處罰</button>}
      </div>{preview?<div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2 text-slate-800 dark:bg-slate-800 dark:text-amber-100"><b>{preview.label}</b><div className="flex gap-2"><button disabled={busy} onClick={()=>setPreview(null)} className="rounded border px-3 py-2">返回</button><button disabled={busy} onClick={()=>void act(row,preview.mode,preview.mode)} className="rounded bg-brand-700 px-3 py-2 text-white">確認執行</button></div></div>:null}</>:null}
    </div>:null}
   </article>
  })}
  <div className="flex items-center justify-center gap-3 text-sm"><button type="button" disabled={page===1} onClick={()=>setPage(p=>p-1)} className="rounded border px-3 py-1 disabled:opacity-40">上一頁</button><span>{page} / {Math.max(1,Math.ceil(total/30))} · 共 {total} 條</span><button type="button" disabled={page*30>=total} onClick={()=>setPage(p=>p+1)} className="rounded border px-3 py-1 disabled:opacity-40">下一頁</button></div>
 </section>
}
