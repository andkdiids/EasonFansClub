'use client'

import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react'

type DeckDragOptions<Disc> = {
  target: RefObject<HTMLElement | null>
  enabled?: boolean
  onDrop: (disc: Disc, point: {x:number;y:number}, trusted: boolean) => void
  onArm: () => void
  onCancel?: () => void
}
type DragState<Disc> = { disc: Disc; over: boolean } | null
type Pending<Disc> = {
  disc: Disc
  pointer: number
  source: HTMLElement
  startX: number
  startY: number
  x: number
  y: number
  hold: boolean
  active: boolean
  over: boolean
  timer: number
  onLift?: () => void
  onRollback?: () => void
}

/** Owns only pointer intent. Player, reward and audio state remain with the caller. */
export function useAngelGiftCdDrag<Disc>(options: DeckDragOptions<Disc>) {
  const latest=useRef(options)
  latest.current=options
  const pending=useRef<Pending<Disc> | null>(null)
  const suppress=useRef<{ element:HTMLElement; deadline:number } | null>(null)
  const ghost=useRef<HTMLDivElement>(null)
  const frame=useRef(0)
  const [drag,setDrag]=useState<DragState<Disc>>(null)

  function moveGhost(id: number) {
    if(frame.current) return
    frame.current=window.requestAnimationFrame(()=>{
      frame.current=0
      const item=pending.current
      if(ghost.current && item?.pointer===id && item.active) ghost.current.style.transform = 'translate3d('+item.x+'px,'+item.y+'px,0) translate(-50%,-56%)'
    })
  }
  function activate(item: Pending<Disc>) {
    if(pending.current!==item || !item.source.isConnected) return
    item.active=true
    suppress.current=null
    try {item.source.setPointerCapture(item.pointer)} catch { /* pointer already gone */ }
    setDrag({disc:item.disc,over:false})
    latest.current.onArm()
    item.onLift?.()
    moveGhost(item.pointer)
  }
  function inside(item:Pending<Disc>) {
    const target=latest.current.target.current
    const rect=target?.getBoundingClientRect()
    return Boolean(rect && rect.width && rect.height && item.x>=rect.left && item.x<=rect.right && item.y>=rect.top && item.y<=rect.bottom)
  }
  function finish(drop: boolean, trusted = false) {
    const item=pending.current
    if(!item) return
    pending.current=null
    window.clearTimeout(item.timer)
    window.cancelAnimationFrame(frame.current)
    frame.current=0
    if(!item.active) return
    suppress.current={element:item.source,deadline:performance.now()+500}
    try {if(item.source.hasPointerCapture(item.pointer)) item.source.releasePointerCapture(item.pointer)} catch { /* capture gone */ }
    setDrag(null)
    if(drop && inside(item)) latest.current.onDrop(item.disc,{x:item.x,y:item.y},trusted)
    else {latest.current.onCancel?.();item.onRollback?.()}
  }
  const api=useRef({ finish, activate, inside, moveGhost })
  api.current={ finish, activate, inside, moveGhost }

  useEffect(()=>{
    if(options.enabled===false){setDrag(null);suppress.current=null;return}
    function move(event:globalThis.PointerEvent) {
      const item=pending.current
      if(!item||item.pointer!==event.pointerId) return
      if(!item.source.isConnected){api.current.finish(false);return}
      item.x=event.clientX;item.y=event.clientY
      if(!item.active){
        const slipped=Math.hypot(item.x-item.startX,item.y-item.startY)>8
        if(!slipped)return
        if(item.hold){api.current.finish(false);return} // scroll/swipe started before the hold
        api.current.activate(item)
      }
      const over=api.current.inside(item)
      if(over!==item.over){item.over=over;setDrag({disc:item.disc,over})}
      api.current.moveGhost(item.pointer)
    }
    function release(event:globalThis.PointerEvent) {
      const item=pending.current
      if(item?.pointer!==event.pointerId) return
      item.x=event.clientX;item.y=event.clientY
      api.current.finish(event.type==='pointerup',event.isTrusted)
    }
    function escape(event:KeyboardEvent) {
      if(event.key!=='Escape'||!pending.current?.active)return
      event.preventDefault();event.stopPropagation()
      api.current.finish(false)
    }
    function avoidScroll(event:TouchEvent) {if(pending.current?.active && event.cancelable) event.preventDefault()}
    function blur() {api.current.finish(false)}
    function hidden() {if(document.hidden)api.current.finish(false)}
    window.addEventListener('pointermove',move)
    window.addEventListener('pointerup',release)
    window.addEventListener('pointercancel',release)
    window.addEventListener('blur',blur)
    document.addEventListener('visibilitychange',hidden)
    window.addEventListener('keydown',escape,true)
    window.addEventListener('touchmove',avoidScroll,{passive:false})
    return ()=>{
      window.removeEventListener('pointermove',move)
      window.removeEventListener('pointerup',release)
      window.removeEventListener('pointercancel',release)
      window.removeEventListener('blur',blur)
      document.removeEventListener('visibilitychange',hidden)
      window.removeEventListener('keydown',escape,true)
      window.removeEventListener('touchmove',avoidScroll)
      window.clearTimeout(pending.current?.timer)
      window.cancelAnimationFrame(frame.current)
      pending.current=null
    }
  },[options.enabled])

  function begin(event:PointerEvent<HTMLElement>, disc:Disc, onLift?:()=>void, onRollback?:()=>void) {
    if(latest.current.enabled===false || !event.isPrimary || event.button!==0 || pending.current) return
    suppress.current=null
    const item:Pending<Disc>={disc,pointer:event.pointerId,source:event.currentTarget,startX:event.clientX,startY:event.clientY,
      x:event.clientX,y:event.clientY,hold:event.pointerType!=='mouse',active:false,timer:0,over:false,onLift,onRollback}
    pending.current=item
    if(item.hold)item.timer=window.setTimeout(()=>api.current.activate(item),285)
  }

  function preventDragClick(event:MouseEvent<HTMLElement>) {
    const recent=suppress.current
    if(event.detail===0 || !recent || performance.now()>recent.deadline || !recent.element.contains(event.target as Node)) return
    suppress.current=null
    event.preventDefault();event.stopPropagation()
  }

  const cancel = useCallback(() => api.current.finish(false), [])
  return { drag, ghost, begin, preventDragClick, cancel }
}
