'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { FrameMarketPreview } from '@/components/market/FrameMarketPreview'
import type { HomeMarketRecommendation } from '@/lib/home-market-recommendations'

export function HomeMarketRecommendations({viewerScope}:{viewerScope:string}){
  const [state,setState]=useState<{scope:string;items:HomeMarketRecommendation[]}|null>(null)
  useEffect(()=>{
    let alive=true
    let request:AbortController|undefined
    let last=0
    const load=()=>{
      if(document.visibilityState==='hidden'||Date.now()-last<10_000)return
      last=Date.now()
      request?.abort()
      const controller=new AbortController()
      request=controller
      setState(null)
      void fetch('/api/home/market-recommendations',{cache:'no-store',signal:controller.signal})
        .then(async response=>response.ok?await response.json():null)
        .then(value=>{if(alive&&!controller.signal.aborted)setState({scope:viewerScope,items:Array.isArray(value?.items)?value.items.slice(0,4):[]})})
        .catch(()=>{if(alive&&!controller.signal.aborted)setState({scope:viewerScope,items:[]})})
    }
    const clear=()=>{request?.abort();setState(null);last=0}
    load()
    window.addEventListener('focus',load)
    window.addEventListener('pageshow',load)
    document.addEventListener('visibilitychange',load)
    window.addEventListener('ecfc:navigation-cleared',clear)
    return()=>{alive=false;request?.abort();window.removeEventListener('focus',load);window.removeEventListener('pageshow',load);document.removeEventListener('visibilitychange',load);window.removeEventListener('ecfc:navigation-cleared',clear)}
  },[viewerScope])
  const items=state?.scope===viewerScope?state.items:[]
  return <section className="community-panel home-market-recommendations" aria-label="跳蚤市场">
    <header><h2>跳蚤市场</h2><Link href="/market?type=avatar-frames" className="home-module-entry">查看更多 {'>>'}</Link></header>
    {items.length?<div className="home-market-grid">{items.map(item=><Link href={'/market/avatar-frames/'+item.id} key={item.id} className="home-market-product-link">
      <span className="home-market-product-art"><FrameMarketPreview frame={item.frame} nickname={item.name} size="size-14" outset={18}/></span>
      <strong title={item.name}>{item.name}</strong><small title={item.creatorName}>创作者 · {item.creatorName}</small>
    </Link>)}</div>:<p className="community-empty">{!state?'正在读取推荐头像框…':'暂无可推荐的头像框'}</p>}
  </section>
}
