'use client'

import { useEffect, useState, type FormEvent } from 'react'

type SalaryPolicy = {
  version: number; enabled: boolean; payoutMinute: number; effectiveWeekStart: string
  tier1Count: number; tier1Points: number; tier2Count: number; tier2Points: number; tier3Count: number; tier3Points: number
}
type PolicyResult = { policies: SalaryPolicy[]; tracking: { coveredFrom: string | null } | null; workerEnabled: boolean }
const endpoint = '/api/admin/avatar-frame-market/salary-policies'
const dateZh = (s: string) => new Date(s).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })
const nextMonday = () => {
 const d = new Date(Date.now() + 8 * 3_600_000)
 d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7))
 return d.toISOString().slice(0,10)
}
const payoutClock = (n: number) => [Math.floor(n / 60), n % 60].map(v => String(v).padStart(2,'0')).join(':')
const defaultTierFields = { tier1Count: 1, tier1Points: 27, tier2Count: 3, tier2Points: 74, tier3Count: 7, tier3Points: 127 }
const tierFields = ['tier1Count','tier1Points','tier2Count','tier2Points','tier3Count','tier3Points'] as const
const tierLabels = ['第一档作品数','第一档底薪','第二档作品数','第二档底薪','第三档作品数','第三档底薪']
const explain: Record<string,string> = {
 INVALID_FRAME_SALARY_TIERS:'作品数必须依次增加，底薪金额也应依次增加，且最高为127。',
 INVALID_FRAME_SALARY_TIME:'结算时间须为北京时间周一00:10至23:59。',
 FRAME_SALARY_EFFECTIVE_WEEK_INVALID:'生效日必须是未来的星期一。',
 FRAME_SALARY_POLICY_CHANGED:'已有更新版本，请重新加载后再提交。',
 FRAME_SALARY_POLICY_ORDER_INVALID:'生效日不得早于上一配置的生效日。',
}

export function FrameSalaryPolicyPanel() {
 const [data,setData] = useState<PolicyResult | null>(null)
 const [form,setForm] = useState({...defaultTierFields,enabled:false,payoutTime:'00:10',effectiveDate:''})
 const [message,setMessage] = useState('')
 const [busy,setBusy] = useState(false)
 async function load(signal?: AbortSignal) {
  const response = await fetch(endpoint,{cache:'no-store',signal})
  if(!response.ok) throw new Error('暂时无法读取底薪配置。')
  const result: PolicyResult = await response.json()
  setData(result)
  const latest=result.policies[0]
  const minDate=nextMonday()
  const policyDate=latest?new Date(new Date(latest.effectiveWeekStart).getTime()+8*3_600_000).toISOString().slice(0,10):minDate
  if(latest) {
   const { tier1Count,tier1Points,tier2Count,tier2Points,tier3Count,tier3Points,enabled,payoutMinute }=latest
   setForm({tier1Count,tier1Points,tier2Count,tier2Points,tier3Count,tier3Points,enabled,payoutTime:payoutClock(payoutMinute),effectiveDate:policyDate>minDate?policyDate:minDate})
  } else setForm({...defaultTierFields,enabled:false,payoutTime:'00:10',effectiveDate:minDate})
 }
 useEffect(()=>{const controller=new AbortController();void load(controller.signal).catch(error=>{if(error.name!=='AbortError')setMessage(error.message)})
  return ()=>controller.abort()},[])
 async function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  if(!data||busy) return
  setBusy(true);setMessage('')
  try {
   const {effectiveDate,payoutTime,...inputs}=form
   const [hours,minutes]=payoutTime.split(':').map(Number)
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({...inputs,expectedVersion:data.policies[0]?.version??0,
     effectiveWeekStart:new Date(effectiveDate+'T00:00:00+08:00').toISOString(),payoutMinute:hours*60+minutes})})
   if(!response.ok){const failure=await response.json().catch(()=>({}));throw new Error(explain[String(failure.code)]||'底薪配置未保存。')}
   await load()
   setMessage('新底薪规则已保存，只对生效日以后的自然周生效。')
  }catch(error){setMessage(error instanceof Error?error.message:'底薪配置未保存。')}
  finally{setBusy(false)}
 }
 return <section className="space-y-3 border p-4">
  <h2 className="font-bold">每周固定底薪规则</h2>
  <p>底薪与兑换提成分别发放，共用月度额度。只影响未来的完整自然周。</p>
  {data&&<p>发放任务：{data.workerEnabled&&data.tracking?.coveredFrom?'已启用':'未启用'} · 资格记录：{data.tracking?.coveredFrom?`自 ${dateZh(data.tracking.coveredFrom)} 已追踪`:'未初始化'}</p>}
  <form onSubmit={submit} className="space-y-3">
   <label className="block"><input type="checkbox" checked={form.enabled} onChange={e=>setForm({...form,enabled:e.target.checked})}/> 此版本启用周薪</label>
   <div className="flex flex-wrap gap-3">
    <label>生效日（北京时间周一）<input className="block border bg-transparent p-2" type="date" required value={form.effectiveDate} onChange={e=>setForm({...form,effectiveDate:e.target.value})}/></label>
    <label>结算时间（北京时间）<input className="block border bg-transparent p-2" type="time" min="00:10" required value={form.payoutTime} onChange={e=>setForm({...form,payoutTime:e.target.value})}/></label>
   </div>
   <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{tierFields.map((key,i)=><label key={key}>{tierLabels[i]}<input className="block w-full border bg-transparent p-2" type="number" min={i%2===0?1:0} max={i%2===0?100000:127} required value={form[key]} onChange={e=>setForm({...form,[key]:Number(e.target.value)})}/></label>)}</div>
   <button className="min-h-11 border px-4" disabled={busy||!data} type="submit">保存未来版本</button>
   <button className="min-h-11 px-4" type="button" disabled={busy} onClick={()=>void load().catch(e=>setMessage(e.message))}>重新加载</button>
  </form>
  {message&&<p role="status">{message}</p>}
  {data?.policies.length?<details><summary>查看已保存版本</summary><ul>{data.policies.map(rule=><li key={rule.version}>版本 {rule.version} · {dateZh(rule.effectiveWeekStart)} · {rule.enabled?'启用':'停用'} · 每周一 {payoutClock(rule.payoutMinute)}</li>)}</ul></details>:null}
 </section>
}
