'use client'

import { useCallback,useEffect,useRef,useState } from 'react'
import { formatBeijingDateTimeMinute } from '@/lib/beijing-time'
import type { MaterialReminderCard,ReminderState } from '@/lib/material-reminder-domain'

export type MaterialReminderForm={
  enabled:boolean;title:string;description:string;imageUrl:string;displayStartAt:string;displayEndAt:string
}
export type MaterialReminderAdminView=Omit<MaterialReminderForm,'title'|'description'|'imageUrl'|'displayStartAt'|'displayEndAt'>&{
  title:string|null;description:string|null;imageUrl:string|null;displayStartAt:string|null;displayEndAt:string|null
  stoppedForDate:string|null;preview:MaterialReminderCard|null;runtimeEnabled:boolean
}
type Stats={shownUsers:number;shownCount:number;clickedUsers:number;clickedCount:number;clickThroughRate:number;convertedUsers:number}
type AdminResponse={ok?:boolean;config?:MaterialReminderAdminView|null;stats?:Stats;currentDayStats?:Stats|null;runtimeEnabled?:boolean;message?:string}
const states:Record<ReminderState,string>={DISABLED:'未开启/未发布',PENDING:'等待提醒窗口',UPCOMING:'今日开放兑换',ACTIVE:'现已开放兑换',SOLD_OUT:'已兑完',ENDED:'提醒已结束'}

function localTime(value:string|null|undefined){
  return value&&Number.isFinite(new Date(value).getTime())?formatBeijingDateTimeMinute(value).replace(' ','T'):''
}
export function materialReminderForm(config?:MaterialReminderAdminView|null,creating=false):MaterialReminderForm{
  return {enabled:config?.enabled??creating,title:config?.title??'',description:config?.description??'',imageUrl:config?.imageUrl??'',
    displayStartAt:localTime(config?.displayStartAt),displayEndAt:localTime(config?.displayEndAt)}
}

export function MaterialReminderAdminFields({value,onChange,materialId,saved,title,coverImageUrl,exchangeStartAt,exchangeEndAt,busy,onUpload,onRefresh}:{
  value:MaterialReminderForm;onChange:(value:MaterialReminderForm)=>void;materialId:string|null;saved?:MaterialReminderAdminView|null
  title:string;coverImageUrl:string;exchangeStartAt:string;exchangeEndAt:string;busy:boolean;onUpload:(file:File)=>void;onRefresh:()=>void
}){
  const [preview,setPreview]=useState(false)
  const [stats,setStats]=useState<AdminResponse|null>(null)
  const [error,setError]=useState('')
  const [ending,setEnding]=useState(false)
  const [revision,setRevision]=useState(0)
  const currentMaterial=useRef(materialId)
  currentMaterial.current=materialId
  const update=(key:keyof MaterialReminderForm,val:string|boolean)=>onChange({...value,[key]:val})
  useEffect(()=>{
    setStats(null);setError('')
    if(!materialId)return
    const controller=new AbortController()
    void fetch('/api/admin/material-redemptions/'+encodeURIComponent(materialId)+'/reminder',{signal:controller.signal,cache:'no-store'})
      .then(async response=>{
        const data=await response.json() as AdminResponse
        if(!response.ok||!data.ok)throw Error(data.message||'提醒统计加载失败')
        if(!controller.signal.aborted)setStats(data)
      }).catch((reason:unknown)=>{if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:'提醒统计加载失败')})
    return()=>controller.abort()
  },[materialId,saved,revision])
  const end=useCallback(async()=>{
    if(!materialId||ending||!window.confirm('确认提前结束该物料本次兑换日期的提醒？不会停止物料兑换本身。'))return
    setEnding(true);setError('')
    try{
      const response=await fetch('/api/admin/material-redemptions/'+encodeURIComponent(materialId)+'/reminder',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'END_CURRENT_WINDOW'}),
      })
      const data=await response.json() as AdminResponse
      if(!response.ok||!data.ok)throw Error(data.message||'结束提醒失败')
      if(currentMaterial.current===materialId)setStats(data)
      onRefresh()
    }catch(reason){if(currentMaterial.current===materialId)setError(reason instanceof Error?reason.message:'结束提醒失败')}
    finally{setEnding(false)}
  },[materialId,ending,onRefresh])
  const current=stats?.config??saved
  const startLabel=exchangeStartAt?exchangeStartAt.replace('T',' '):'按关联活动原配置'
  const endLabel=exchangeEndAt?exchangeEndAt.replace('T',' '):'按关联活动原配置'
  const input='mt-1 w-full min-h-10 border border-[var(--border)] bg-[var(--surface)] px-2 text-sm'
  return <section className="space-y-3 border border-[var(--border)] bg-[var(--surface-subtle)] p-3" aria-label="兑换提醒弹窗设置">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-black">兑换提醒弹窗</h3>
      <label className="inline-flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" className="size-5" checked={value.enabled} onChange={event=>update('enabled',event.target.checked)} />
        开启提醒
      </label>
    </div>
    <p className="text-xs text-[var(--foreground-muted)]">默认兑换日北京时间 00:00 至 23:59:59。兑换时间由物料或关联活动决定；默认提醒窗口随改期更新，不会自动兑换。</p>
    <label className="block text-xs font-bold">提醒标题（默认物料名称）<input className={input} maxLength={100} value={value.title} placeholder={title||'物料名称'} onChange={event=>update('title',event.target.value)}/></label>
    <label className="block text-xs font-bold">简介（选填）<textarea rows={2} className={input} maxLength={500} value={value.description} onChange={event=>update('description',event.target.value)}/></label>
    <div className="space-y-1.5">
      <p className="text-xs font-bold">展示图（默认封面，原比例展示）</p>
      {value.imageUrl?<button type="button" className="min-h-9 border border-[var(--border)] px-2 text-xs" onClick={()=>update('imageUrl','')}>恢复默认封面</button>:null}
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" aria-label="上传提醒展示图" disabled={busy}
        className="block w-full text-xs" onChange={event=>{const file=event.target.files?.[0];if(file)onUpload(file);event.currentTarget.value=''}} />
      {value.imageUrl?<span className="text-xs text-[var(--foreground-muted)]">已选择独立提醒图</span>:<span className="text-xs text-[var(--foreground-muted)]">使用物料封面</span>}
    </div>
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="min-w-0 text-xs font-bold">自定义提醒开始（北京时间）<input type="datetime-local" className={input} value={value.displayStartAt} onChange={event=>update('displayStartAt',event.target.value)} /></label>
      <label className="min-w-0 text-xs font-bold">自定义提醒结束（北京时间）<input type="datetime-local" className={input} value={value.displayEndAt} onChange={event=>update('displayEndAt',event.target.value)} /></label>
    </div>
    {(value.displayStartAt||value.displayEndAt)&&<button type="button" className="min-h-9 border border-[var(--border)] px-2 text-xs" onClick={()=>onChange({...value,displayStartAt:'',displayEndAt:''})}>恢复兑换日默认时间</button>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="min-h-10 border border-[var(--border)] px-3 text-xs font-bold" onClick={()=>setPreview(v=>!v)}>{preview?'关闭预览':'预览提醒'}</button>
      {materialId&&current?.enabled&&current.preview&&current.stoppedForDate!==current.preview.redemptionDate&&<button type="button" onClick={()=>void end()} disabled={ending||busy}
        className="min-h-10 border border-red-300 px-3 text-xs font-bold text-[var(--danger)] disabled:opacity-50">提前结束本次提醒</button>}
    </div>
    {preview&&<div className="space-y-2 border border-[var(--border)] bg-[var(--surface)] p-3" aria-label="兑换提醒预览">
      {(value.imageUrl||coverImageUrl)&&<img src={value.imageUrl||coverImageUrl} alt="物料提醒展示图" className="mx-auto max-h-56 w-full object-contain" />}
      <p className="font-black">{value.title||title||'物料名称'}</p>
      {value.description&&<p className="whitespace-pre-wrap break-words text-sm">{value.description}</p>}
      <p className="text-sm font-bold">{current?.preview?states[current.preview.state]:'今日开放兑换'}</p>
      <p className="text-xs text-[var(--foreground-muted)]">兑换：{startLabel} 至 {endLabel}（北京时间）</p>
      <p className="text-xs text-[var(--foreground-muted)]">提醒：{value.displayStartAt.replace('T',' ')||'兑换日 00:00'} 至 {value.displayEndAt.replace('T',' ')||'兑换日 23:59:59'}</p>
    </div>}
    {materialId&&<div className="space-y-2 border-t border-[var(--border)] pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-xs font-black">已保存提醒状态与真实统计</h4>
        <button type="button" className="min-h-9 border border-[var(--border)] px-2 text-xs" onClick={()=>setRevision(v=>v+1)}>刷新</button></div>
      <p className="text-xs">{(stats?.runtimeEnabled??saved?.runtimeEnabled)?(current?.preview?states[current.preview.state]:'未开启'):'全站提醒尚未启用'}{current?.stoppedForDate?' · 已提前结束 '+current.stoppedForDate:''}</p>
      {current?.preview&&<p className="text-xs text-[var(--foreground-muted)]">有效窗口：{formatBeijingDateTimeMinute(current.preview.displayStartAt)} 至 {formatBeijingDateTimeMinute(current.preview.displayEndAt)}（北京时间）</p>}
      {error&&<p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
      {stats?.stats?<><StatsPanel caption="该物料/活动累计" stats={stats.stats}/>{stats.currentDayStats&&<StatsPanel caption="当前兑换日期" stats={stats.currentDayStats}/>}</>:!error?<p className="text-xs text-[var(--foreground-muted)]">正在读取统计…</p>:null}
      <p className="text-[11px] text-[var(--foreground-muted)]">展示只计实际可见回执；点击率按点击次数/展示次数；成功兑换只计点击后24小时内、原兑换截止时间前的合法成功订单。</p>
    </div>}
  </section>
}
function StatsPanel({caption,stats}:{caption:string;stats:Stats}){
  return <div><p className="text-xs font-bold">{caption}</p><dl className="mt-1 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
    {([['展示用户',stats.shownUsers],['展示次数',stats.shownCount],['点击用户',stats.clickedUsers],['点击次数',stats.clickedCount],['点击率',stats.clickThroughRate+'%'],['成功兑换人数',stats.convertedUsers]] as const).map(([label,value])=><div key={label} className="border border-[var(--border)] p-2"><dt className="text-[var(--foreground-muted)]">{label}</dt><dd className="mt-1 font-black tabular-nums">{value}</dd></div>)}
  </dl></div>
}
