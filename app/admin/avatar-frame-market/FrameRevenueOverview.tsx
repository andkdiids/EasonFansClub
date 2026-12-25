'use client'
import {useEffect,useState} from 'react'

type Overview={
 month:string;forecastMonth:string;active:boolean;creatorCount:number;zeroTier:number
 tiers:{threshold:number;points:number;count:number}[];expectedWeeklySalary:string|null;actualWeeklySalary:string
 monthSalaryPaid:string;monthCommissionPaid:string;monthTotalPaid:string;cappedCount:number;retryCount:number;reconcileCount:number
}
export function FrameRevenueOverview(){
 const [state,setState]=useState<Overview|null>(null),[failed,setFailed]=useState(false)
 useEffect(()=>{
  const abort=new AbortController()
  void fetch('/api/admin/avatar-frame-market/income-overview',{cache:'no-store',signal:abort.signal}).then(async r=>{
   if(!r.ok)throw Error('OVERVIEW')
   const data:Overview=await r.json()
   if(!abort.signal.aborted)setState(data)
  }).catch(e=>{if(e.name!=='AbortError')setFailed(true)})
  return()=>abort.abort()
 },[])
 if(failed)return <p role="status">暂时无法读取全站收益汇总，仍可查看下方账本。</p>
 if(!state)return <p role="status">正在读取全站收益汇总…</p>
 return <section className="space-y-2 border-y border-current/20 py-3">
  <h3 className="font-bold">全站收益汇总 · {state.month}</h3>
  <p>有效创作者 {state.creatorCount} 人 · 未达首档 {state.zeroTier} 人 · 月度额度已用尽 {state.cappedCount} 人</p>
  <p>{state.tiers.map(t=>`${t.points}挂号费档：${t.count}人`).join(' · ')}</p>
  <div className="grid gap-2 sm:grid-cols-2">
   <p>本周预计底薪：{state.active?`${state.expectedWeeklySalary} 挂号费（按 ${state.forecastMonth} 归属额度估算）`:'发放任务未启用'}</p>
   <p>本周底薪到账：{state.actualWeeklySalary} 挂号费（按到账时间）</p>
   <p>本月兑换提成到账：{state.monthCommissionPaid} 挂号费</p>
   <p>本月固定底薪到账：{state.monthSalaryPaid} 挂号费</p>
   <p>本月创作者收益实际合计：{state.monthTotalPaid} 挂号费（按收益归属月）</p>
   <p>待重试 {state.retryCount} 笔 · 流水待核对 {state.reconcileCount} 笔</p>
  </div>
 </section>
}
