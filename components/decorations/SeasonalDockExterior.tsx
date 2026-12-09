'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

type Box = Readonly<{ left:number; top:number; width:number; height:number }>
type Frame = Readonly<{ host:Element; box:Box }>
const portalSelector = '.friend-dock-modal-root'

function topAccent(panel:Element): Box|null {
  const rect=panel.getBoundingClientRect(), vv=window.visualViewport
  const left=vv?.offsetLeft??0,top=vv?.offsetTop??0
  const right=left+(vv?.width??document.documentElement.clientWidth)
  const x=Math.max(left,rect.left), r=Math.min(right,rect.right)
  const h=Math.min(25,Math.max(0,rect.top-top))
  return r-x>=80&&h>=4 ? {left:x,top:rect.top-h,width:r-x,height:h} : null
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
      const box=panel?topAccent(panel):null
      const next=host&&box ? {host,box} : null
      setFrame(old=>old?.host===next?.host&&JSON.stringify(old?.box)===JSON.stringify(next?.box)?old:next)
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
      <span data-decoration-outer-edge="top" data-decoration-top-glints={lights?'true':undefined} style={frame.box}>
        {snow&&<span data-decoration-dock-snow/>}
      </span>
    </span>,frame.host) : null
}
