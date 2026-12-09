'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

type Box = Readonly<{ left:number; top:number; width:number; height:number }>
type Accent = Readonly<{ box:Box; left:Box; right:Box; greeting:Box|null; lights:Box|null; drifts:ReadonlyArray<Readonly<{side:'left'|'right';box:Box}>> }>
type Frame = Readonly<{ host:Element; accent:Accent }>
const portalSelector = '.friend-dock-modal-root'
const snowShapes = {
  left: { main:'M0 8Q10 7 19 6.2Q26 5 34 3.6Q41 1.2 48 .9Q52 .5 56 1.6Q64 3.8 72 3.6Q81 3.9 90 6.2Q97 7.2 100 8Z', shade:'M0 8Q13 7.1 23 6.8Q39 6.2 51 5.4Q66 4.9 76 6Q91 6.5 100 8Z', light:'M17 6Q29 4.8 37 2.9Q46 .6 52 .9Q58 1.5 63 2.8Q54 2.4 48 2.9Q35 4.8 17 6Z' },
  right: { main:'M0 8Q9 6.9 18 6Q26 4 34 3Q41 2.8 47 4.1Q53 4.9 60 3.8Q69 .3 77 .8Q83 1.8 88 4Q94 6.3 100 8Z', shade:'M0 8Q18 6.9 31 6.1Q46 6.3 56 5.9Q68 5.1 78 5.5Q90 6.7 100 8Z', light:'M12 6.6Q27 3.7 35 3.2Q39 3 45 3.8Q37 3.9 33 4.3Q23 5.8 12 6.6Z M56 4.6Q68 1.1 74 .9Q81 1 86 3.3Q78 2 70 2.8Q61 4.3 56 4.6Z' },
} as const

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
  const body=panel.querySelector('.friend-dock-body')
  const bodyBox=body?.getBoundingClientRect()
  const end=Math.min(rect.bottom-.02,bottom)
  const compact=(vv?.width??document.documentElement.clientWidth)<768
  const drifts=(['left','right'] as const).flatMap(side=>{
    const [start,fraction,depth]=side==='left'?[.142,.151,compact?5.9:7.6]:[.657,.205,compact?6.9:9]
    const startX=x+width*start,patchWidth=width*fraction
    let paintTop=end-depth
    if(body&&bodyBox&&paintTop<bodyBox.bottom){
      const candidates=body.querySelectorAll('a,button,input,textarea,select,[role="button"],p,time')
      for(const node of candidates){
        const bounds=node.getBoundingClientRect()
        if(bounds.width>0&&bounds.height>0&&bounds.left<startX+patchWidth&&bounds.right>startX
          &&bounds.top<bodyBox.bottom&&bounds.bottom>paintTop)paintTop=Math.max(paintTop,Math.min(bounds.bottom,bodyBox.bottom)+.2)
      }
    }
    return end-paintTop>=1 ? [{side,box:{left:startX,top:paintTop,width:patchWidth,height:end-paintTop}}] : []
  })
  return {
    box:{left:x,top:rect.top-overhead,width,height:overhead},
    left:wing('left'),right:wing('right'),
    greeting:greetingTop>=top ? {left:greetingLeft,top:greetingTop,width:greetingWidth,height:20} : null,
    lights:strandWidth>=8 ? {left:x-strandWidth,top:rect.top+1,width:strandWidth,height:Math.min(rect.height*.70,bottom-rect.top-2)} : null,
    drifts,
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
    const onScroll=()=>ready()
    const resize=typeof ResizeObserver==='function'?new ResizeObserver(()=>ready()):null
    const attributes=new MutationObserver(()=>ready())
    const unbind=()=>{
      resize?.disconnect();attributes.disconnect()
      panel?.removeEventListener('animationstart',motion);panel?.removeEventListener('transitionrun',motion);panel?.removeEventListener('scroll',onScroll,true)
    }
    const update=()=>{
      id=0
      const host=document.body.querySelector(':scope > '+portalSelector)
      const nextPanel=host?.querySelector(':scope > .friend-dock-panel')??null
      if(nextPanel!==panel){
        unbind();panel=nextPanel
        if(panel){
          resize?.observe(panel);attributes.observe(panel,{attributes:true,attributeFilter:['style','class']})
          const body=panel.querySelector('.friend-dock-body')
          if(body)attributes.observe(body,{childList:true,subtree:true})
          panel.addEventListener('animationstart',motion);panel.addEventListener('transitionrun',motion);panel.addEventListener('scroll',onScroll,{capture:true,passive:true})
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
      {frame.accent.drifts.map(({side,box})=><svg key={side} data-decoration-dock-drift={side} style={box} viewBox="0 0 100 8" preserveAspectRatio="none"><path d={snowShapes[side].main}/><path data-decoration-dock-drift-shadow d={snowShapes[side].shade}/><path data-decoration-dock-drift-highlight d={snowShapes[side].light}/></svg>)}
    </span>,frame.host) : null
}
