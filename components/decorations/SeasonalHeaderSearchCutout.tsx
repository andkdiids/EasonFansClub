'use client'

import { useEffect, useRef } from 'react'

export function SeasonalHeaderSearchCutout() {
  const marker=useRef<HTMLSpanElement>(null)
  useEffect(()=>{
    const layer=marker.current?.parentElement
    const header=layer?.closest('.app-topbar')
    if(!layer||!header)return
    const search=header.querySelector('.app-topbar-search')
    let pending=0
    // Exclude the real search footprint from foliage and glints, regardless of
    // whether the existing search surface is opaque or over a homepage hero.
    const paint=()=>{
      pending=0
      const slot=layer.getBoundingClientRect(), box=search?.getBoundingClientRect()
      if(!box||box.width<1||box.height<1||slot.width<1){layer.style.setProperty('--sd-search-cutout','inset(0)');return}
      const clamp=(value:number,extent:number)=>Math.max(0,Math.min(extent,value))
      const left=clamp(box.left-slot.left-16,slot.width),right=clamp(box.right-slot.left+16,slot.width)
      const top=0,bottom=slot.height
      const at=(n:number)=>n.toFixed(2)+'px'
      const cut='polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,'+at(left)+' '+at(top)+','+at(left)+' '+at(bottom)+','+at(right)+' '+at(bottom)+','+at(right)+' '+at(top)+','+at(left)+' '+at(top)+')'
      layer.style.setProperty('--sd-search-cutout',cut)
    }
    const schedule=()=>{if(!pending)pending=requestAnimationFrame(paint)}
    const resize=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null
    resize?.observe(header)
    if(search)resize?.observe(search)
    // Header controls can shift a centered search without changing its width.
    const actions=header.querySelector('.app-topbar-actions')
    if(actions)resize?.observe(actions)
    const mode=new MutationObserver(schedule)
    mode.observe(header,{attributes:true,attributeFilter:['class']})
    window.addEventListener('resize',schedule,{passive:true})
    paint()
    return ()=>{
      if(pending)cancelAnimationFrame(pending)
      resize?.disconnect();mode.disconnect();window.removeEventListener('resize',schedule)
      layer.style.removeProperty('--sd-search-cutout')
    }
  },[])
  return <span ref={marker} hidden aria-hidden="true"/>
}
