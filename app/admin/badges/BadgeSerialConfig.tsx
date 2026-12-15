'use client'

import { useEffect, useState } from 'react'

type Draft={enabled:boolean;kind:'TIMED'|'LIMITED';totalText:string;digitsText:string;method:'SEQUENTIAL'|'RANDOM'|'MANUAL';reservedText:string}
type ConfigResponse={edition:null|{enabled:boolean;kind:Draft['kind'];total:number|null;digits:number;method:Draft['method'];updatedAt:string};counts:{owners:number;unnumbered:number;issued:number;reserved:number[]};remaining:number|null}
type RecordView={serial:number;nickname:string|null;uid:number|null;assignedMethod:string|null;assignedAt:string|null;firstObtainedAt:string|null;held:boolean}
const methodLabel:Record<string,string>={SEQUENTIAL:'顺序',RANDOM:'随机',MANUAL:'指定'}
const timeText=(stamp:string|null)=>stamp ? new Date(stamp).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '—'
const initial:Draft={enabled:false,kind:'TIMED',totalText:'',digitsText:'5',method:'SEQUENTIAL',reservedText:''}

export function BadgeSerialConfig({badgeId}:{badgeId?:string|null}){
  const [open,setOpen]=useState(false)
  const [draft,setDraft]=useState(initial)
  const [snapshot,setSnapshot]=useState<ConfigResponse|null>(null)
  const [message,setMessage]=useState('')
  const [saving,setSaving]=useState(false)
  const [revision,reload]=useState(0)
  const [uid,setUid]=useState('')
  const [serial,setSerial]=useState('')
  const [query,setQuery]=useState('')
  const [records,setRecords]=useState<RecordView[]|null>(null)
  const [next,setNext]=useState<number|null>(null)
  const endpoint=badgeId ? '/api/admin/badges/'+encodeURIComponent(badgeId)+'/serial-edition' : null
  useEffect(()=>{
    if(!open || !endpoint) return
    const abort=new AbortController()
    setSnapshot(null)
    void fetch(endpoint,{cache:'no-store',signal:abort.signal}).then(async response=>{
      if(!response.ok) throw new Error('读取收藏编号配置失败')
      const next=await response.json() as ConfigResponse
      if(abort.signal.aborted)return
      setSnapshot(next)
      setDraft(next.edition ? {
        enabled:next.edition.enabled, kind:next.edition.kind, method:next.edition.method,
        totalText:next.edition.total===null?'':String(next.edition.total), digitsText:String(next.edition.digits),
        reservedText:next.counts.reserved.join('，'),
      } : initial)
    }).catch(error=>{if(!abort.signal.aborted)setMessage(error instanceof Error?error.message:'读取失败')})
    return ()=>abort.abort()
  },[endpoint,open,revision])

  const save=async()=>{
    if(!endpoint||saving||!snapshot)return
    setSaving(true);setMessage('')
    try{
      const response=await fetch(endpoint,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        enabled:draft.enabled,kind:draft.kind,method:draft.method,
        digits:Number(draft.digitsText), total:draft.kind==='LIMITED'?Number(draft.totalText):null,
        reserved:draft.reservedText.split(/[，,\s]+/).filter(Boolean).map(Number),
      })})
      const result=await response.json().catch(()=>null)
      if(!response.ok)throw new Error(result?.message||'保存失败')
      setMessage('收藏编号配置已保存');reload(n=>n+1)
    }catch(error){setMessage(error instanceof Error?error.message:'保存失败')}
    finally{setSaving(false)}
  }
  const manage=async(action:'BACKFILL'|'ASSIGN_HISTORICAL'|'EXPORT')=>{
    if(!endpoint||!snapshot?.edition||saving)return
    const prompt=action==='BACKFILL'?'按已保存的发行方式，为历史持有人补编号？只写编号，不重新发勋章或通知。':action==='ASSIGN_HISTORICAL'?'确认给 UID '+uid+' 的已有勋章分配编号 '+serial+'？编号分配后不能改。':null
    if(prompt && !window.confirm(prompt))return
    setSaving(true);setMessage('')
    try{
      let count=0, more=false, revision=snapshot.edition.updatedAt
      for(let batch=0;batch<(action==='BACKFILL'?10:1);batch++){
        const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,confirmed:true,revision,uid:Number(uid),serial:Number(serial)})})
        if(!response.ok){const data=await response.json().catch(()=>null);throw new Error(data?.message||'操作失败')}
        if(action==='EXPORT'){
          const objectUrl=URL.createObjectURL(await response.blob()); const link=document.createElement('a')
          link.href=objectUrl; link.download='勋章收藏编号.csv'; link.click(); setTimeout(()=>URL.revokeObjectURL(objectUrl),1000)
          setMessage('已导出发行记录');return
        }
        const result=await response.json()
        if(action==='ASSIGN_HISTORICAL'){setMessage(result.alreadyAssigned?'已保留原编号':'指定编号已绑定');break}
        count+=result.assigned;more=result.hasMore;revision=result.revision
        setMessage('已补发 '+count+' 个编号，未重新发放勋章')
        if(!more)break
      }
      if(action==='BACKFILL'&&more)setMessage('已补发 '+count+' 个编号；仍有待补记录，可继续下一轮')
      setRecords(null);reload(value=>value+1)
    }catch(error){setMessage(error instanceof Error?error.message:'操作失败');reload(value=>value+1)}
    finally{setSaving(false)}
  }

  const loadRecords=async(after=0)=>{
    if(!endpoint||saving)return
    setSaving(true);setMessage('')
    try{
      const params=new URLSearchParams({view:'records',after:String(after),q:query.trim()})
      const response=await fetch(endpoint+'?'+params,{cache:'no-store'})
      if(!response.ok)throw new Error('读取发行记录失败')
      const body=await response.json() as {records:RecordView[];nextAfter:number|null}
      setRecords(previous=>after>0?[...(previous??[]),...body.records]:body.records);setNext(body.nextAfter)
    }catch(error){setMessage(error instanceof Error?error.message:'读取失败')}
    finally{setSaving(false)}
  }
  const fixed=Boolean(snapshot?.counts.issued)
  const size=Math.min(12,Math.max(1,Number(draft.digitsText)||1))
  const number=String(1).padStart(draft.kind==='LIMITED'?Math.max(size,draft.totalText.length):size,'0')
  return <section className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700" aria-label="收藏编号">
    <button type="button" aria-expanded={open} className="admin-badge-list-button" onClick={()=>setOpen(value=>!value)}>收藏编号 {open?'▴':'▾'}</button>
    {open && !endpoint ? <p className="text-sm text-slate-500">先保存新勋章，再配置收藏编号。默认关闭。</p> : null}
    {open && endpoint && !snapshot ? <p role="status" className="text-sm">{message||'正在读取收藏编号…'}</p> : null}
    {open && snapshot ? <>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/>启用收藏编号</label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">发行类型<select className="admin-badge-input" disabled={fixed} value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value as Draft['kind']})}><option value="TIMED">限时限定</option><option value="LIMITED">限量发行</option></select></label>
        {draft.kind==='LIMITED' ? <label className="text-sm">发行总量<input className="admin-badge-input" disabled={fixed} type="number" min={1} max={4294967295} value={draft.totalText} onChange={e=>setDraft({...draft,totalText:e.target.value})}/></label> : null}
        <label className="text-sm">编号位数<input className="admin-badge-input" disabled={fixed} type="number" min={1} max={12} value={draft.digitsText} onChange={e=>setDraft({...draft,digitsText:e.target.value})}/></label>
        <label className="text-sm">分配方式<select className="admin-badge-input" value={draft.method} onChange={e=>setDraft({...draft,method:e.target.value as Draft['method']})}><option value="SEQUENTIAL">顺序分配</option><option value="RANDOM">随机分配</option><option value="MANUAL">管理员指定</option></select></label>
        <label className="text-sm sm:col-span-2">预留编号（用逗号或空格分隔）<input className="admin-badge-input" value={draft.reservedText} onChange={e=>setDraft({...draft,reservedText:e.target.value})} placeholder="00001，00027，00727"/></label>
      </div>
      <div className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
        <p className="tabular-nums">编号预览：{draft.kind==='TIMED' ? 'No. '+number : number+' / '+(draft.totalText||'…')}</p>
        <p>历史获得 {snapshot.counts.owners} 人 · 已编号 {snapshot.counts.issued} · 待编号 {snapshot.counts.unnumbered} · 已预留 {snapshot.counts.reserved.length}{snapshot.remaining!==null?' · 剩余可分配 '+snapshot.remaining:' '}</p>
      </div>
      <button className="admin-badge-list-button" type="button" disabled={saving} onClick={()=>void save()}>{saving?'保存中…':'保存收藏编号'}</button>
      {snapshot.edition ? <div className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-700">
        <div className="space-y-2">
          <h3 className="font-bold">历史编号补发</h3>
          <p className="text-xs">按记录中的原获得时间排序，同一时间按记录 ID 排序。不改获得时间、奖励、通知或佩戴状态。管理员指定模式需逐个填写。</p>
          <button type="button" className="admin-badge-list-button" disabled={saving||!snapshot.edition.enabled||snapshot.edition.method==='MANUAL'||!snapshot.counts.unnumbered} onClick={()=>void manage('BACKFILL')}>开始分批补发</button>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-sm">已有勋章的用户 UID<input className="admin-badge-input" value={uid} inputMode="numeric" onChange={e=>setUid(e.target.value)}/></label>
            <label className="text-sm">指定收藏编号<input className="admin-badge-input" value={serial} inputMode="numeric" onChange={e=>setSerial(e.target.value)}/></label>
            <button type="button" className="admin-badge-list-button self-end" disabled={saving||!snapshot.edition.enabled||!/^\d{1,5}$/.test(uid)||!/^\d{1,12}$/.test(serial)} onClick={()=>void manage('ASSIGN_HISTORICAL')}>指定编号补发</button>
          </div>
        </div>
        <div className="space-y-2">
          <h3 className="font-bold">编号发行记录</h3>
          <div className="flex flex-wrap gap-2">
            <input className="admin-badge-input max-w-xs" aria-label="搜索发行记录" placeholder="UID、昵称或收藏编号" value={query} onChange={e=>{setQuery(e.target.value);setRecords(null);setNext(null)}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void loadRecords()}}}/>
            <button type="button" className="admin-badge-list-button" disabled={saving} onClick={()=>void loadRecords()}>查看记录</button>
            <button type="button" className="admin-badge-list-button" disabled={saving} onClick={()=>void manage('EXPORT')}>导出 CSV</button>
          </div>
          {records?.length ? <ul className="divide-y divide-slate-200 text-sm dark:divide-slate-700">{records.map(row=><li key={row.serial} className="grid gap-1 py-2 sm:grid-cols-3">
            <strong className="tabular-nums">{String(row.serial).padStart(Math.max(snapshot.edition!.digits,String(snapshot.edition!.total??'').length),'0')} · {row.held?'持有中':'目前未持有'}</strong>
            <span>{row.nickname||'用户已不可见'}{row.uid!==null?' · UID '+String(row.uid).padStart(5,'0'):''}</span>
            <span className="text-xs">获得 {timeText(row.firstObtainedAt)}<br/>编号 {timeText(row.assignedAt)} · {methodLabel[row.assignedMethod??'']||'—'}</span>
          </li>)}</ul> : records ? <p className="text-xs">暂无符合条件的编号记录。</p> : null}
          {next!==null ? <button type="button" className="admin-badge-list-button" disabled={saving} onClick={()=>void loadRecords(next)}>加载更多</button> : null}
        </div>
      </div> : null}
      {message ? <p role="status" className="text-sm">{message}</p> : null}
    </> : null}
  </section>
}
