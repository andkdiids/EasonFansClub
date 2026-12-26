'use client'

import { useEffect, useState } from 'react'
import type { DailyPrescriptionDistribution as Distribution } from '@/lib/daily-prescription-distribution'

const percent=(tenths:number)=>(tenths/10).toFixed(1)+'%'

export function DailyPrescriptionDistribution({refreshKey}:{refreshKey:number}){
  const [data,setData]=useState<Distribution|null>(null)
  const [unavailable,setUnavailable]=useState(false)
  useEffect(()=>{
    let active=true
    let pending=false
    const controller=new AbortController()
    const read=async()=>{
      if(document.hidden||pending)return
      pending=true
      try{
        const response=await fetch('/api/entertainment/daily-draw/distribution',{cache:'no-store',signal:controller.signal})
        const payload=await response.json()
        if(!response.ok||!payload.ok||!payload.data)throw new Error('unavailable')
        if(active){setData(payload.data);setUnavailable(false)}
      }catch{if(active){setData(null);setUnavailable(true)}}
      finally{pending=false}
    }
    void read()
    const timer=window.setInterval(()=>void read(),60_000)
    window.addEventListener('focus',read)
    return ()=>{active=false;controller.abort();window.clearInterval(timer);window.removeEventListener('focus',read)}
  },[refreshKey])
  return <section className="rx-distribution" aria-label="今日挂号费分布">
    <div className="rx-distribution-head"><h3>今日挂号费分布</h3><span>{data?data.total+' 人已领取':'全院统计'}</span></div>
    {data?<><div className="rx-distribution-columns">
      {data.ranges.map(range=><div className="rx-distribution-cell" key={range.min}>
        <span>{range.min}–{range.max}</span>
        <strong>{data.total?percent(range.percentTenths):'—'}</strong>
        <span className="rx-distribution-count">{range.count} 人</span>
        <span className="rx-distribution-track" aria-hidden="true"><span style={{width:percent(range.percentTenths)}}/></span>
      </div>)}
    </div>{data.outside.count>0?<p className="rx-distribution-note">常规区间外：{data.outside.count} 人（{percent(data.outside.percentTenths)}）</p>:null}
    {data.unverified>0?<p className="rx-distribution-note">另有 {data.unverified} 条领取记录未确认到账，未计入。</p>:null}
    <p className="rx-distribution-note">{data.total?'按今日已确认到账人数统计 · 约每分钟更新':'今日暂无确认到账记录'}</p></>:<p className="rx-distribution-note" role="status">{unavailable?'统计暂不可用，不影响领取处方':'正在读取今日统计…'}</p>}
  </section>
}
