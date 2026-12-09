'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

type Box = Readonly<{ left:number; top:number; width:number; height:number }>
type Accent = Readonly<{ box:Box; left:Box; right:Box; greeting:Box|null; lights:Box|null; base:(Box&{ clipPath:string })|null }>
type Frame = Readonly<{ host:Element; accent:Accent }>
const portalSelector = '.friend-dock-modal-root'

function usedRadius(value:string, width:number, height:number): [number,number] {
  const [x,y=x]=value.split(/\s+/)
  const size=(part:string,axis:number)=>Math.max(0, Math.min(axis/2,(Number.parseFloat(part)||0)*(part.endsWith('%')?axis/100:1)))
  return [size(x,width),size(y,height)]
}

function snowContour(panel:Element,rect:DOMRect,x:number,width:number,top:number,height:number):string {
  const style=getComputedStyle(panel)
  const left=usedRadius(style.borderBottomLeftRadius,rect.width,rect.height)
  const right=usedRadius(style.borderBottomRightRadius,rect.width,rect.height)
  const edge=rect.bottom-top
  // Use the bottom tangency for the entire thin border pixel. This avoids
  // painting beyond the corner when its preceding fractional row is antialiased.
  const inset=([rx]:[number,number],y:number)=>rx+Math.min(6,rx*.26+1)*Math.max(0,y-edge)/Math.max(1,height-edge)
  const yStops=[0,edge*.25,edge*.5,edge*.75,edge,height]
  const clamp=(value:number)=>Math.min(width,Math.max(0,value))
  const leftPoints=yStops.map(y=>[clamp(rect.left-x+inset(left,y)),y])
  const rightPoints=yStops.slice().reverse().map(y=>[clamp(rect.right-x-inset(right,y)),y])
  return 'polygon('+[...leftPoints,...rightPoints].map(([a,b])=>a.toFixed(3)+'px '+b.toFixed(3)+'px').join(',')+')'
}

function topAccent(panel:Element): Accent|null {
  const rect=panel.getBoundingClientRect(), vv=window.visualViewport
  const left=vv?.offsetLeft??0,top=vv?.offsetTop??0
  const right=left+(vv?.width??document.documentElement.clientWidth)
  const x=Math.max(left,rect.left), r=Math.min(right,rect.right)
  const width=r-x, overhead=Math.min(23,rect.top-top)
  if(width<160||overhead<8)return null
  const controls=Array.from(panel.querySelectorAll('.friend-dock-title,.friend-dock-header a,.friend-dock-header button,.friend-dock-header span,.friend-dock-tabs,.friend-dock-body'),node=>node.getBoundingClientRect()).filter(box=>box.width>0&&box.height>0)
  const greetingWidth=Math.min(192,width*.69)
  const greetingLeft=x+(width-greetingWidth)/2
  const greetingLimit=controls.reduce((y,box)=>box.right>greetingLeft&&box.left<greetingLeft+greetingWidth?Math.min(y,box.top):y,rect.top+8)
  const greetingTop=Math.min(rect.top-13,greetingLimit-21)
  const wing=(edge:'left'|'right'):Box=>{
    const nominalWidth=Math.min(102,width*.31)
    const start=edge==='left'?x:r-nominalWidth
    const limit=controls.reduce((y,box)=>box.right>start&&box.left<start+nominalWidth?Math.min(y,box.top):y,rect.top+12)
    // Alpha medians measured from the two official SVGs, not their transparent box midpoints.
    const alphaMedian=.496
    const inside=Math.max(0,Math.min(11,limit-rect.top-.75))
    const height=Math.min(22,inside/(1-alphaMedian),overhead/alphaMedian)
    const wingWidth=nominalWidth*Math.min(1,height/17)
    return {left:edge==='left'?x:r-wingWidth,top:rect.top-height*alphaMedian,width:wingWidth,height}
  }
  const strandWidth=Math.min(13,x-left)
  const bottom=top+(vv?.height??document.documentElement.clientHeight)
  const contentBottom=panel.querySelector('.friend-dock-body')?.getBoundingClientRect().bottom??rect.bottom-1
  const baseTop=Math.max(contentBottom,rect.bottom-1)
  const bottomControls=Array.from(document.querySelectorAll('.friend-dock-actions button,[data-mobile-main-nav] a,[data-mobile-main-nav] button'),node=>node.getBoundingClientRect())
  const baseLimit=bottomControls.reduce((y,box)=>box.width>0&&box.height>0&&box.top>=baseTop&&box.right>x&&box.left<r?Math.min(y,box.top):y,bottom)
  const baseHeight=Math.min(14,baseLimit-baseTop-.35)
  return {
    box:{left:x,top:rect.top-overhead,width,height:overhead},
    left:wing('left'),right:wing('right'),
    greeting:greetingTop>=top ? {left:greetingLeft,top:greetingTop,width:greetingWidth,height:20} : null,
    lights:strandWidth>=8 ? {left:x-strandWidth,top:rect.top+1,width:strandWidth,height:Math.min(rect.height*.70,bottom-rect.top-2)} : null,
    base:baseHeight>=3 ? {left:x,top:baseTop,width,height:baseHeight,clipPath:snowContour(panel,rect,x,width,baseTop,baseHeight)} : null,
  }
}

export function SeasonalDockExterior({ lights, snow }: Readonly<{lights:boolean;snow:boolean}>) {
  const [frame,setFrame]=useState<Frame|null>(null)
  const [visible,setVisible]=useState(true)
  useEffect(()=>{
    let panel:Element|null=null,id=0,trackUntil=0
    const ready=(track=false)=>{
      if(track)trackUntil=performance.now()+300
      if(!id)id=requestAnimationFrame(update)
    }
    const motion=()=>ready(true)
    const resize=typeof ResizeObserver==='function'?new ResizeObserver(()=>ready()):null
    const attributes=new MutationObserver(()=>ready())
    const unbind=()=>{
      resize?.disconnect();attributes.disconnect()
      panel?.removeEventListener('animationstart',motion);panel?.removeEventListener('transitionrun',motion)
    }
    const update=()=>{
      id=0
      const host=document.body.querySelector(':scope > '+portalSelector)
      const nextPanel=host?.querySelector(':scope > .friend-dock-panel')??null
      if(nextPanel!==panel){
        unbind();panel=nextPanel
        if(panel){
          resize?.observe(panel);attributes.observe(panel,{attributes:true,attributeFilter:['style','class']})
          panel.addEventListener('animationstart',motion);panel.addEventListener('transitionrun',motion)
          trackUntil=performance.now()+300
        }
      }
      const accent=panel?topAccent(panel):null
      const next=host&&accent ? {host,accent} : null
      setFrame(old=>old?.host===next?.host&&JSON.stringify(old?.accent)===JSON.stringify(next?.accent)?old:next)
      if(host&&panel&&performance.now()<trackUntil)ready()
    }
    const children=new MutationObserver(records=>{if(records.some(record=>[...record.addedNodes,...record.removedNodes].some(node=>node instanceof Element&&node.matches(portalSelector))))ready(true)})
    children.observe(document.body,{childList:true})
    const onResize=()=>ready()
    window.addEventListener('resize',onResize,{passive:true})
    const viewport=window.visualViewport
    viewport?.addEventListener('resize',onResize);viewport?.addEventListener('scroll',onResize)
    const visibility=()=>setVisible(!document.hidden)
    document.addEventListener('visibilitychange',visibility)
    visibility();ready(true)
    return ()=>{
      if(id)cancelAnimationFrame(id)
      children.disconnect();unbind()
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('resize',onResize)
      viewport?.removeEventListener('resize',onResize);viewport?.removeEventListener('scroll',onResize)
    }
  },[])
  return frame?.host.isConnected ? createPortal(
    <span data-decoration-dock-exterior aria-hidden="true" data-decoration-currently-visible={visible?'true':'false'}>
      <span data-decoration-outer-edge="top" style={frame.accent.box}>
        {snow&&<span data-decoration-dock-snow/>}
      </span>
      <span data-decoration-dock-wing="left" style={frame.accent.left}/>
      <span data-decoration-dock-wing="right" style={frame.accent.right}/>
      {frame.accent.greeting&&<span data-decoration-dock-greeting style={frame.accent.greeting}><i data-decoration-dock-figure="gingerbread"/><b>Merry Christmas</b><i data-decoration-dock-figure="snowman"/></span>}
      {lights&&frame.accent.lights&&<span data-decoration-dock-strand style={frame.accent.lights}><i/><i/><i/><i/><i/><i/><i/><i/></span>}
      {frame.accent.base&&<span data-decoration-dock-base style={frame.accent.base}/>}
    </span>,frame.host) : null
}
