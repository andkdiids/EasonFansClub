'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { AdminAvatarFrame } from './AvatarFrameManager'

type Series = { id: string; name: string; version: number; Frames: { id: string; name: string; imageUrl: string }[] }
const errors:Record<string,string> = {
  SERIES_HISTORICAL_CONFLICT:'已有用户获得过两款或以上，无法设为互斥系列。原有资产没有改变。',
  FRAME_ALREADY_ASSIGNED:'头像框已加入其他系列，请刷新后选择。',
  FRAME_NOT_MANUAL_OFFER:'仅支持官方免费领取、条件领取或挂号费兑换的头像框。',
  SERIES_CHANGED:'系列配置已变化，请刷新后重试。',
}
export function AvatarFrameSeriesManager({ initialSeries, frames }: { initialSeries: Series[]; frames: AdminAvatarFrame[] }) {
  const router=useRouter()
  const [series,setSeries]=useState(initialSeries)
  const [id,setId]=useState('')
  const [name,setName]=useState('')
  const [selected,setSelected]=useState<string[]>([])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const assigned=new Set(series.flatMap(s=>s.Frames.map(f=>f.id)))
  const available=frames.filter(f=>!assigned.has(f.id)&&f.source==='OFFICIAL'&&['FREE','CONDITIONAL_CLAIM','POINTS'].includes(f.distribution?.mode||''))
  const active=series.find(s=>s.id===id)
  async function save(){
    if(busy||!name.trim()||(!active&&!selected.length))return
    if(!window.confirm('确认保存互斥系列？加入后的款式不能移出或改归其他系列。用户已合法获得的单款将锁定其选择，历史多款冲突时系统拒绝保存。'))return
    setBusy(true);setError('')
    try {
      const res=await fetch('/api/admin/avatar-frames/series',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...(active?{seriesId:active.id,version:active.version}:{}),name,appendFrameIds:selected})})
      const result=await res.json().catch(()=>null)
      if(!res.ok)throw new Error(errors[result?.code]||'保存失败，请稍后重试。')
      const refreshed=await fetch('/api/admin/avatar-frames/series',{cache:'no-store'})
      if(!refreshed.ok)throw new Error('保存后读取失败，请刷新页面。')
      const payload=await refreshed.json() as {series:Series[]}
      setSeries(payload.series);setId(result.series.id);setName(result.series.name);setSelected([]);router.refresh()
    }catch(e){setError(e instanceof Error?e.message:'保存失败')}
    finally{setBusy(false)}
  }
  return <section className="mb-5 space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
    <h2 className="text-lg font-black">头像框互斥系列管理</h2>
    <p className="text-sm text-slate-500 dark:text-slate-400">每个账号在同一个系列内仅可选择一款；可持续追加款式。已加入款式不可移出，以保护用户已有选择。请先配置普通官方手动领取方式，不支持自动发放和市场兑换。</p>
    <label className="block">选择系列 <select value={id} disabled={busy} onChange={e=>{setId(e.target.value);setName(series.find(s=>s.id===e.target.value)?.name||'');setSelected([])}} className="ml-2 rounded border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700"><option value="">新建系列</option>{series.map(s=><option key={s.id} value={s.id}>{s.name}（{s.Frames.length} 款）</option>)}</select></label>
    <label className="block">系列名称 <input value={name} onChange={e=>setName(e.target.value)} maxLength={80} disabled={busy} className="ml-2 rounded border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700"/></label>
    {active?<div><p className="font-bold">已有款式</p><ul className="flex flex-wrap gap-2 text-sm">{active.Frames.map(f=><li key={f.id} className="rounded bg-slate-100 px-2 py-1 dark:bg-slate-800">{f.name}</li>)}</ul></div>:null}
    <fieldset disabled={busy} className="space-y-2">
      <legend className="font-bold">添加官方头像框</legend>
      {available.length?<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{available.map(f=><label key={f.id} className="flex items-center gap-2 rounded border border-slate-200 p-2 dark:border-slate-700"><input type="checkbox" checked={selected.includes(f.id)} onChange={e=>setSelected(old=>e.target.checked?[...old,f.id]:old.filter(x=>x!==f.id))}/><img src={f.imageUrl} alt="" className="size-10 object-contain"/>{f.name}</label>)}</div>:<p className="text-sm text-slate-500">暂无未加入系列的手动领取头像框。</p>}
    </fieldset>
    {error?<p role="alert" className="text-sm text-red-600">{error}</p>:null}
    <button type="button" disabled={busy||!name.trim()||(!active&&!selected.length)} onClick={()=>void save()} className="rounded-lg bg-blue-700 px-4 py-2 font-bold text-white disabled:opacity-50">{busy?'保存中…':'保存系列'}</button>
  </section>
}
