'use client'

import { useEffect, useState } from 'react'

type Draft={enabled:boolean;kind:'TIMED'|'LIMITED';totalText:string;digitsText:string;method:'SEQUENTIAL'|'RANDOM'|'MANUAL';reservedText:string}
type ConfigResponse={edition:null|{enabled:boolean;kind:Draft['kind'];total:number|null;digits:number;method:Draft['method']};counts:{owners:number;unnumbered:number;issued:number;reserved:number[]};remaining:number|null}
const initial:Draft={enabled:false,kind:'TIMED',totalText:'',digitsText:'5',method:'SEQUENTIAL',reservedText:''}

export function BadgeSerialConfig({badgeId}:{badgeId?:string|null}){
  const [open,setOpen]=useState(false)
  const [draft,setDraft]=useState(initial)
  const [snapshot,setSnapshot]=useState<ConfigResponse|null>(null)
  const [message,setMessage]=useState('')
  const [saving,setSaving]=useState(false)
  const [revision,reload]=useState(0)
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
      {message ? <p role="status" className="text-sm">{message}</p> : null}
    </> : null}
  </section>
}
