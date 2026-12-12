'use client'

import { useEffect, useRef } from 'react'

export function SeasonalHeaderSearchCutout() {
  const marker=useRef<HTMLSpanElement>(null)
  useEffect(()=>{
    const layer=marker.current?.parentElement
    const header=layer?.closest('.app-topbar')
    if(!layer||!header)return
    const search=header.querySelector('.app-topbar-search')
    const brand=header.querySelector('.app-topbar-brand')
    const actions=header.querySelector('.app-topbar-actions')
    let pending=0
    // Fit complete garland sections beside the real search, never crop near its edges.
    const paint=()=>{
      pending=0
      const slot=layer.getBoundingClientRect(), box=search?.getBoundingClientRect()
      const clamp=(value:number)=>Math.max(0,Math.min(slot.width,value))
      const left=box&&box.width>0&&box.height>0?clamp(box.left-slot.left-7):slot.width/2-6
      const right=box&&box.width>0&&box.height>0?clamp(slot.right-box.right-7):slot.width/2-6
      layer.style.setProperty('--sd-pine-left',Math.max(0,left)+'px')
      layer.style.setProperty('--sd-pine-right',Math.max(0,right)+'px')
      const brandRect=brand?.getBoundingClientRect(), actionRect=actions?.getBoundingClientRect()
      const leftOfArt=brandRect?.width?clamp(brandRect.right-slot.left+5):slot.width*.3
      const rightOfArt=actionRect?.width?clamp(actionRect.left-slot.left-5):slot.width*.86
      layer.style.setProperty('--sd-brand-end',leftOfArt+'px')
      layer.style.setProperty('--sd-actions-gap',(slot.width-rightOfArt)+'px')
      layer.style.setProperty('--sd-pine-center',((leftOfArt+Math.max(leftOfArt,rightOfArt))/2)+'px')
      layer.style.setProperty('--sd-desktop-bow',Math.max(22,left*.55)+'px')
    }
    const schedule=()=>{if(!pending)pending=requestAnimationFrame(paint)}
    const resize=typeof ResizeObserver==='function'?new ResizeObserver(schedule):null
    resize?.observe(header)
    if(search)resize?.observe(search)
    // Header controls can shift a centered search without changing its width.
    if(actions)resize?.observe(actions)
    if(brand)resize?.observe(brand)
    const mode=new MutationObserver(schedule)
    mode.observe(header,{attributes:true,attributeFilter:['class']})
    window.addEventListener('resize',schedule,{passive:true})
    paint()
    return ()=>{
      if(pending)cancelAnimationFrame(pending)
      resize?.disconnect();mode.disconnect();window.removeEventListener('resize',schedule)
      for(const key of ['--sd-pine-left','--sd-pine-right','--sd-brand-end','--sd-actions-gap','--sd-pine-center','--sd-desktop-bow'])layer.style.removeProperty(key)
    }
  },[])
  return <span ref={marker} hidden aria-hidden="true"/>
}
