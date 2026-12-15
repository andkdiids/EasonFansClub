'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { activityDateRangeLabel, type ActivityView } from '@/lib/activity'
import type { ActivityRegistrationView } from '@/lib/activity-registration-shared'

type Entry={activity:ActivityView;registration:Omit<ActivityRegistrationView,'verificationToken'|'answers'>;ticketAvailable:boolean;refundedAmount:number|null}
function stillActive(entry:Entry) {
  return entry.registration.status==='ACTIVE' && (entry.activity.displayStatus==='ONGOING'||entry.activity.displayStatus==='UPCOMING')
}
export function ActivityMyRegistrations(){
  const [rows,setRows]=useState<Entry[]>([])
  const [page,setPage]=useState(1)
  const [more,setMore]=useState(false)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState(false)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    const abort=new AbortController()
    setLoading(true)
    setError(false)
    void fetch('/api/activities/me/registrations?view=history&pageSize=20&page='+page,{credentials:'same-origin',cache:'no-store',signal:abort.signal})
      .then(async response=>{if(!response.ok)throw new Error('registration list unavailable');return await response.json() as {registrations:Entry[];hasMore:boolean}})
      .then(result=>{
        if(abort.signal.aborted)return
        setRows(previous=>page===1?result.registrations:[...new Map([...previous,...result.registrations].map(item=>[item.registration.id,item])).values()])
        setMore(result.hasMore)
      })
      .catch(()=>{if(!abort.signal.aborted)setError(true)})
      .finally(()=>{if(!abort.signal.aborted)setLoading(false)})
    return ()=>abort.abort()
  },[page,retry])
  const current=rows.filter(stillActive)
  const historic=rows.filter(item=>!stillActive(item))
  function card({activity,registration,ticketAvailable,refundedAmount}:Entry){
    const status=registration.status==='CANCELLED'?'已取消':registration.checkInSource==='AUTO_AFTER_ACTIVITY_END'?'活动结束自动核销':registration.verifiedAt?'已核销':'未核销'
    const canOpenTicket=registration.status==='ACTIVE' && ticketAvailable
    return <article key={registration.id} className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className="flex items-start justify-between gap-3">
        <Link href={'/activities/'+activity.id} className="min-w-0 break-words text-sm font-bold">{activity.title}</Link>
        <span className="shrink-0 text-xs font-semibold text-[var(--primary)]">{status}</span>
      </div>
      {activity.startsAt?<p className="mt-1 text-xs text-[var(--foreground-muted)]">{activityDateRangeLabel(activity.startsAt,activity.endsAt)}</p>:null}
      {refundedAmount ? <p className="mt-1 text-xs text-[var(--foreground-muted)]">已退款 · {refundedAmount} 挂号费</p> : null}
      {registration.linkedMaterialRedemption ? <p className="mt-1 text-xs text-[var(--foreground-muted)]">物料 · {registration.linkedMaterialRedemption.status==='REDEEMED'?'已领取':registration.linkedMaterialRedemption.status==='CANCELLED'?'已取消':registration.linkedMaterialRedemption.status==='REFUNDED'?'已退款':'待领取'}</p>:null}
      <Link href={'/activities/'+activity.id+(canOpenTicket?'#activity-ticket-'+activity.id:'')} className="mt-2 inline-flex min-h-9 items-center text-xs font-semibold text-[var(--primary)]">{canOpenTicket?'查看电子票券':'查看报名详情'}</Link>
    </article>
  }
  return <section aria-label="我的报名" className="mb-5 space-y-3">
    <h2 className="text-base font-semibold">我的报名</h2>
    {current.length>0?<div className="grid gap-2 md:grid-cols-2">{current.map(card)}</div>:null}
    {historic.length>0?<><h3 className="text-sm text-[var(--foreground-muted)]">历史活动</h3><div className="grid gap-2 md:grid-cols-2">{historic.map(card)}</div></>:null}
    {loading?<p role="status" className="text-sm text-[var(--foreground-muted)]">正在加载报名记录…</p>:null}
    {!loading&&error?<button type="button" onClick={()=>setRetry(n=>n+1)} className="text-sm text-[var(--primary)]">加载失败，重试</button>:null}
    {!loading&&!error&&!rows.length?<p className="text-sm text-[var(--foreground-muted)]">暂无报名记录</p>:null}
    {more&&!loading&&!error?<button type="button" onClick={()=>setPage(p=>p+1)} className="text-sm text-[var(--primary)]">查看更多报名</button>:null}
  </section>
}
