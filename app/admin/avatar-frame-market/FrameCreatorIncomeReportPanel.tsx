'use client'
import { useEffect, useState, type FormEvent } from 'react'
import { FrameRevenueOverview } from './FrameRevenueOverview'

type Row={id:string;uid:number;nickname:string;kind:'salary'|'commission';productName:string|null;productId:string|null;exchangeId:string|null;
 orderValue:number|null;basisPoints:number|null;earnedAt:string;month:string;paidAt:string|null;projected:string;eligible:string;paid:string|null;
 excluded:string;status:string;pointLogId:string|null;validWorks:number|null}
type Form = {kind:'salary'|'commission';creator:string;productId:string;tier:string;from:string;through:string}
const emptyForm:Form={kind:'salary',creator:'',productId:'',tier:'',from:'',through:''}
type Result={rows: Row[]; count:number; page:number; pageSize:number; from:string; through:string}
const url='/api/admin/avatar-frame-market/income-report'
const label:Record<string,string>={PENDING:'待发放',PAID:'已到账',SETTLED:'已结算',NOT_PAID:'未发放',RECONCILIATION_REQUIRED:'待核对账本'}
const stamp=(s:string)=>new Date(s).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})
function queryFor(form:Form,page=1){
 const q=new URLSearchParams({kind:form.kind,page:String(page)})
 Object.entries(form).forEach(([key,value])=>{if(value&&key!=='kind')q.set(key,value)})
 return q
}
export function FrameCreatorIncomeReportPanel(){
 const [form,setForm]=useState<Form>(emptyForm),[applied,setApplied]=useState<Form>(emptyForm)
 const [result,setResult]=useState<Result|null>(null),[page,setPage]=useState(1),[error,setError]=useState('')
 useEffect(()=>{
  const abort=new AbortController()
  void fetch(url+'?'+queryFor(applied,page),{cache:'no-store',signal:abort.signal}).then(async response=>{
   const payload=await response.json()
   if(!response.ok) throw Error(payload.code?.startsWith('INVALID_')?'请检查筛选条件，时间范围最多 92 天。':'暂时无法获取收益记录。')
   if(!abort.signal.aborted){setResult(payload);setError('')}
  }).catch(e=>{if(e.name!=='AbortError')setError(e.message)})
  return ()=>abort.abort()
 },[applied,page])
 function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();setPage(1);setApplied({...form})}
 const csv=async()=>{
  setError('')
  try{
   const q=queryFor(applied);q.set('format','csv')
   const response=await fetch(url+'?'+q,{cache:'no-store'})
   if(!response.ok){
    const payload=await response.json()
    throw Error(payload.code==='CREATOR_INCOME_EXPORT_TOO_LARGE'?'超过 1,000 条，请缩小日期或用户范围后再导出。':'暂时无法导出。')
   }
   const objectUrl=URL.createObjectURL(await response.blob()),link=document.createElement('a')
   link.href=objectUrl;link.download=`creator-${applied.kind}-income.csv`;link.click()
   window.setTimeout(()=>URL.revokeObjectURL(objectUrl),1_000)
  }catch(e){setError(e instanceof Error?e.message:'暂时无法导出。')}
 }
 return <section className="space-y-3 border p-4">
  <h2 className="font-bold">创作者收益账本</h2>
  <FrameRevenueOverview/>
  <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
   <label>收益类型<select className="block border bg-transparent p-2" value={form.kind} onChange={e=>setForm({...form,kind:e.target.value as Form['kind'],tier:'',productId:''})}><option value="salary">每周固定底薪</option><option value="commission">头像框兑换提成</option></select></label>
   <label>创作者<input className="block border bg-transparent p-2" placeholder="UID 或昵称" value={form.creator} onChange={e=>setForm({...form,creator:e.target.value})}/></label>
   {form.kind==='salary'?<label>底薪档位<input className="block border bg-transparent p-2" type="number" min={0} max={127} placeholder="理论金额" value={form.tier} onChange={e=>setForm({...form,tier:e.target.value})}/></label>:<label>作品<input className="block border bg-transparent p-2" placeholder="作品 ID" value={form.productId} onChange={e=>setForm({...form,productId:e.target.value})}/></label>}
   <label>开始日期<input className="block border bg-transparent p-2" type="date" value={form.from} onChange={e=>setForm({...form,from:e.target.value})}/></label>
   <label>结束日期<input className="block border bg-transparent p-2" type="date" value={form.through} onChange={e=>setForm({...form,through:e.target.value})}/></label>
   <button className="min-h-11 border px-3" type="submit">筛选</button><button className="min-h-11 border px-3" type="button" onClick={()=>void csv()}>导出已应用筛选</button>
  </form>
  {error&&<p role="alert">{error}</p>}
  {result&&<p>{result.from} 至 {result.through}（北京时间） · {result.count} 条</p>}
  {result?.rows.map(r=><article className="space-y-1 border-b border-current/20 py-2" key={r.id}>
   <p><strong>{r.nickname||'院友'} · UID {r.uid}</strong> · {r.month} · {label[r.status]||r.status}</p>
   {r.kind==='salary'?<p>有效作品 {r.validWorks} 件</p>:<p>{r.productName} · 兑换 {r.orderValue} 挂号费 · 提成 {Number(r.basisPoints)/100}%</p>}
   <p>应计 {stamp(r.earnedAt)} · 应发 {r.projected} · 有效 {r.eligible} · 到账 {r.paid??'—'} · 封顶未发 {r.excluded}</p>
   {r.pointLogId&&<p className="break-all text-xs">挂号费流水 {r.pointLogId}{r.paidAt?` · ${stamp(r.paidAt)}`:''}</p>}
  </article>)}
  {!!result&&!result.rows.length&&<p>没有匹配的收益记录。</p>}
  <div className="flex gap-4"><button type="button" disabled={page<=1} onClick={()=>setPage(page-1)}>上一页</button>
   <button type="button" disabled={!result||page*result.pageSize>=result.count} onClick={()=>setPage(page+1)}>下一页</button></div>
 </section>
}
