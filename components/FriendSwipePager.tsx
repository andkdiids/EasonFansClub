'use client'
import React, { forwardRef, useCallback, useId, useImperativeHandle, useLayoutEffect, useRef, type ReactNode } from 'react'
import { axis, indicator, preview, target, velocity } from './gesture'
type Pane={id:string; label:ReactNode; content:()=>ReactNode; ready:boolean; describedBy?:string}
type Props={panes:readonly Pane[]; active:number; onSelect:(index:number)=>void; label?:string; disabled?:boolean; warmReady?:boolean}
type Gesture={id:number; x:number; y:number; mode:'pending'|'horizontal'|'vertical'; samples:{x:number;t:number}[]}
const exclude='button,a,input,textarea,select,label,[contenteditable],[role=button],[data-swipe-exclude]'
function blocked(element:Element, root:Element) {
 if(element.closest(exclude)) return true
 for(let el:Element|null=element;el&&el!==root;el=el.parentElement) {
  const x=getComputedStyle(el).overflowX
  if((x==='auto'||x==='scroll')&&el.scrollWidth>el.clientWidth+1)return true
 }
 return false
}
export type FriendSwipePagerHandle={cancel:(smooth?:boolean)=>void;visualPosition:()=>number}
export const FriendSwipePager=forwardRef<FriendSwipePagerHandle,Props>(function FriendSwipePager({panes,active,onSelect,label='活跃症栏目',disabled=false,warmReady=false},ref) {
 const prefix=useId()
 const viewport=useRef<HTMLDivElement>(null), track=useRef<HTMLDivElement>(null), line=useRef<HTMLSpanElement>(null)
 const tablist=useRef<HTMLDivElement>(null), tabs=useRef<(HTMLButtonElement|null)[]>([])
 const geometry=useRef({width:0,tabs:[] as {x:number;width:number}[]})
 const visited=useRef(new Set<number>())
 const paneNodes=useRef<(HTMLElement|null)[]>([])
 const isReady=(n:number)=>Boolean(panes[n]?.ready && paneNodes.current[n]?.firstElementChild)
 const gesture=useRef<Gesture|null>(null), pos=useRef(active), frame=useRef(0), muteUntil=useRef(0), settle=useRef(false)
 const draw=useCallback((p:number, smooth=false)=>{
  const stage=track.current, v=viewport.current, t=tablist.current, l=line.current
  if(!stage||!v||!t||!l)return
  const duration=smooth&&!matchMedia('(prefers-reduced-motion: reduce)').matches?'220ms':'0ms'
  stage.style.transitionDuration=duration
  l.style.transitionDuration=duration
  stage.style.transform='translate3d('+(-p*geometry.current.width)+'px,0,0)'
  const b=indicator(geometry.current.tabs,p)
  if(b){l.style.transform='translate3d('+b.x+'px,0,0)';l.style.width=b.width+'px'}
  v.dataset.position=String(p)
  pos.current=p
 },[])
 const stop=useCallback((smooth=true)=>{
  const g=gesture.current;gesture.current=null
  if(g&&viewport.current?.hasPointerCapture(g.id))viewport.current.releasePointerCapture(g.id)
  cancelAnimationFrame(frame.current);draw(active,smooth)
 },[active, draw])
 const measure=useCallback(()=>{
  const a=tablist.current?.getBoundingClientRect()
  geometry.current={width:viewport.current?.clientWidth||0,tabs:tabs.current.slice(0,panes.length).map(n=>{const r=n?.getBoundingClientRect();return {x:r&&a?r.left-a.left:0,width:r?.width||0}})}
 },[panes.length])
 useImperativeHandle(ref,()=>({cancel:stop,visualPosition:()=>pos.current}),[stop])
 useLayoutEffect(()=>{
  // An external selection or pane change invalidates any uncommitted drag.
  const g=gesture.current;gesture.current=null; if(g&&viewport.current?.hasPointerCapture(g.id))viewport.current.releasePointerCapture(g.id)
  cancelAnimationFrame(frame.current);const alreadyMeasured=geometry.current.width>0
  if(alreadyMeasured){draw(active,settle.current);settle.current=false}
  const observer=new ResizeObserver(()=>{const old=geometry.current;measure();const next=geometry.current;if(old.width===next.width&&old.tabs.every((b,i)=>b.x===next.tabs[i]?.x&&b.width===next.tabs[i]?.width))return;if(gesture.current)stop(false);else draw(active,false)})
  const observe=()=>{if(viewport.current)observer.observe(viewport.current);if(tablist.current)observer.observe(tablist.current)}; let initial=0,later=0; if(alreadyMeasured)observe();else initial=requestAnimationFrame(()=>{later=requestAnimationFrame(()=>{measure();draw(active,false);settle.current=false;observe()})})
  return ()=>{observer.disconnect();cancelAnimationFrame(initial);cancelAnimationFrame(later);cancelAnimationFrame(frame.current)}
 },[active,disabled,draw,measure,stop])
 function select(index:number, focus=false) {
  if(index===active){stop();return}
  const focused=document.activeElement
  if(focus||(focused instanceof HTMLElement&&track.current?.contains(focused)))tabs.current[index]?.focus({preventScroll:true})
  if(gesture.current)stop(false)
  settle.current=Math.abs(index-active)===1
  onSelect(index)
 }
 return <>
  <div className="friend-dock-primary-tabs friend-swipe-tabs" ref={tablist} role="tablist" aria-label={label} onKeyDown={e=>{
    const i=e.key==='ArrowRight'?Math.min(panes.length-1,active+1):e.key==='ArrowLeft'?Math.max(0,active-1):e.key==='Home'?0:e.key==='End'?panes.length-1:-1
    if(i>=0){e.preventDefault();select(i,true)}
  }}>
   {panes.map((p,i)=><button key={p.id} type="button" ref={n=>{tabs.current[i]=n}} id={prefix+'tab'+i} aria-controls={prefix+'pane'+i} aria-describedby={p.describedBy} role="tab" aria-selected={i===active} className={i===active?"is-active":undefined} tabIndex={i===active?0:-1} onClick={()=>select(i)}>{p.label}</button>)}
   <span aria-hidden="true" className="friend-swipe-indicator" ref={line} />
  </div>
  <div className="friend-swipe-viewport" data-testid="friend-swipe-viewport" data-swipe-disabled={disabled||undefined} ref={viewport}
    onPointerDown={e=>{
      if(gesture.current){if(gesture.current.id!==e.pointerId)stop();return}
      if(disabled||!e.isPrimary||(e.pointerType!=='touch'&&e.pointerType!=='pen')||e.clientX<20||e.clientX>window.innerWidth-20||blocked(e.target as Element,e.currentTarget))return
      // Anchor to the committed pane; never grab a stale interpolation on rapid input.
      if(!geometry.current.width)measure();draw(active);gesture.current={id:e.pointerId,x:e.clientX,y:e.clientY,mode:'pending',samples:[{x:e.clientX,t:performance.now()}]}
    }}
    onPointerMove={e=>{
      const g=gesture.current;if(!g||g.id!==e.pointerId||g.mode==='vertical')return
      const dx=e.clientX-g.x,dy=e.clientY-g.y
      if(g.mode==='pending'){
        g.mode=axis(dx,dy)
        if(g.mode!=='horizontal')return
        e.currentTarget.setPointerCapture(e.pointerId)
      }
      const now=performance.now()
      g.samples.push({x:e.clientX,t:now});g.samples=g.samples.filter(x=>now-x.t<=98)
      const p=preview(active,dx,e.currentTarget.clientWidth,panes.length,isReady)
      cancelAnimationFrame(frame.current);frame.current=requestAnimationFrame(()=>draw(p))
    }}
    onPointerUp={e=>{
      const g=gesture.current;if(!g||g.id!==e.pointerId)return
      if(g.mode!=='horizontal'){stop(false);return}
      muteUntil.current=performance.now()+330
      const p=preview(active,e.clientX-g.x,e.currentTarget.clientWidth,panes.length,isReady)
      const to=target(active,p,e.currentTarget.clientWidth,velocity(g.samples,performance.now()))
      gesture.current=null;cancelAnimationFrame(frame.current);draw(p)
      if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId)
      if(to===active)draw(active,true)
      else select(to)
    }}
    onPointerCancel={()=>stop()}
    onLostPointerCapture={e=>{if(e.target===e.currentTarget&&gesture.current?.id===e.pointerId)stop()}}
    onClickCapture={e=>{if(e.detail>0&&performance.now()<muteUntil.current){e.stopPropagation();e.preventDefault()}}}
  ><div ref={track} className="friend-swipe-track" style={{ "--swipe-initial": `translate3d(${-100*active}%,0,0)` } as React.CSSProperties}>
    {panes.map((p,i)=><section key={p.id} ref={node=>{paneNodes.current[i]=node;if(node?.firstElementChild)visited.current.add(i)}} role="tabpanel" className="friend-swipe-pane" id={prefix+'pane'+i} aria-labelledby={prefix+'tab'+i} aria-hidden={i!==active?true:undefined} inert={i!==active?true:undefined}>{i===active || visited.current.has(i) || (warmReady && p.ready) ? p.content() : null}</section>)}
  </div></div>
 </>
})
