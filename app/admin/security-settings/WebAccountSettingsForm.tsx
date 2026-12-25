'use client'

import { useState } from 'react'
import type { WebAccountAdminConfig } from '@/lib/web-account-admin-config'

type Props={initial:WebAccountAdminConfig;revision:string|null;runtimeReady:boolean;enrollmentAvailable:boolean}
const fields=[
  ['maxSlots','每个浏览器最多保存账号',1,1,20],
  ['memberSeconds','普通账号登录有效期（天）',86400,1/1440,90],
  ['adminSeconds','管理员登录有效期（小时）',3600,1/60,720],
  ['absoluteSeconds','普通账号最长免重新验证期限（天）',86400,1/1440,90],
  ['switchesPerMinute','每分钟允许切换次数',1,1,30],
] as const
export function WebAccountSettingsForm({initial,revision:initialRevision,runtimeReady,enrollmentAvailable}:Props){
  const [config,setConfig]=useState(initial),[revision,setRevision]=useState(initialRevision)
  const [message,setMessage]=useState(''),[error,setError]=useState(false),[saving,setSaving]=useState(false)
  async function save(event:React.FormEvent){
    event.preventDefault();setSaving(true);setError(false);setMessage('')
    try{
      const response=await fetch('/api/admin/security-settings/web-accounts',{method:'PUT',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({config,revision})})
      const data=await response.json()
      if(!response.ok){setError(true);setMessage(data.message||'保存失败');return}
      setConfig(data.config);setRevision(data.revision);setMessage(data.message||'已保存')
    }catch{setError(true);setMessage('暂时无法保存，请稍后重试')}finally{setSaving(false)}
  }
  return <form onSubmit={save} className="rounded-[28px] border border-sky-100 bg-white p-6 shadow-sm">
    <h2 className="text-xl font-black text-brand-950">Web 多账号快捷切换</h2>
    <p className="mt-2 text-sm text-slate-600">{!runtimeReady?'当前版本尚未开放此功能。':!enrollmentAvailable?'新增账号入口已暂停，已保存账号仍可正常使用。':'停用新增功能不会注销已保存账号。'} 配置调整不缩短已有普通账号的有效期。</p>
    <fieldset disabled={saving} className="mt-4 space-y-3">
      <label className="flex gap-3 rounded-xl bg-sky-50/60 p-4"><input type="checkbox" checked={config.enabled} onChange={e=>setConfig(old=>({...old,enabled:e.target.checked}))}/><span>启用多账号新增</span></label>
      <div className="grid gap-3 sm:grid-cols-2">{fields.map(([key,label,factor,min,max])=><label key={key} className="grid gap-1 text-sm font-medium"><span>{label}</span><input type="number" required className="rounded-xl border border-slate-200 p-2" min={min} max={max} step={factor===1?1:'any'} value={config[key]/factor} onChange={e=>setConfig(old=>({...old,[key]:Math.round(Number(e.target.value)*factor)}))}/></label>)}</div>
      <label className="flex gap-3 rounded-xl bg-sky-50/60 p-4"><input type="checkbox" checked={config.renewEnabled} onChange={e=>setConfig(old=>({...old,renewEnabled:e.target.checked}))}/><span>普通账号在有效期内自动续期（管理员仍需重新验证）</span></label>
      <p className="text-sm text-slate-600">会话撤销策略：仅撤销受影响账号。修改密码、权限变更等安全撤销不可关闭，也不会注销同浏览器的其他账号。</p>
    </fieldset>
    {message&&<p role="status" className={'mt-3 text-sm '+(error?'text-red-700':'text-emerald-700')}>{message}</p>}
    <button disabled={saving} className="mt-4 w-full rounded-xl bg-brand-950 px-4 py-3 font-semibold text-white disabled:opacity-50">{saving?'保存中…':'保存多账号设置'}</button>
  </form>
}
