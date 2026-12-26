'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import type { ClaimedMaterialReminder, MaterialReminderCard, ReminderIdentity } from '@/lib/material-reminder-domain'
import { createUUID } from '@/lib/utils/uuid'
import { otherPopupVisible, popupBlocked, useLegacyPopupBlocked, usePopupBlocked } from './PopupPriority'
import styles from './MaterialReminderPopup.module.css'

const endpoint='/api/material-redemptions/reminders'
type Batch={nonce:string;cards:ClaimedMaterialReminder[]}
type Reply={enabled?:boolean;serverNow?:string;nextCheckAt?:string|null;candidates?:MaterialReminderCard[];cards?:ClaimedMaterialReminder[];items?:{exposureId:string;card:ClaimedMaterialReminder|null}[];href?:string}
async function request(body?:Record<string,unknown>,ids?:string[],signal?:AbortSignal):Promise<Reply>{
  const abort=new AbortController()
  const cancel=()=>abort.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  if(signal?.aborted)cancel()
  const timeout=window.setTimeout(cancel,12000)
  try{
    const query=ids?'?'+ids.map(id=>'exposure='+encodeURIComponent(id)).join('&'):''
    const response=await fetch(endpoint+query,{cache:'no-store',credentials:'same-origin',signal:abort.signal,...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})})
    if(!response.ok)throw new Error('REMINDER_HTTP_'+response.status)
    return await response.json() as Reply
  }finally{window.clearTimeout(timeout);signal?.removeEventListener('abort',cancel)}
}
const eligible=(card:ClaimedMaterialReminder)=>card.state==='UPCOMING'||card.state==='ACTIVE'
const beijing=(value:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value))
const safe=()=>document.visibilityState==='visible'&&navigator.onLine&&!popupBlocked()&&!otherPopupVisible()

export function MaterialReminderPopup(){
  const router=useRouter()
  const priorityBlocked=usePopupBlocked(),legacyBlocked=useLegacyPopupBlocked()
  const [batch,setBatch]=useState<Batch|null>(null)
  const latest=useRef<Batch|null>(null)
  const closeInFlight=useRef(false)
  const clickInFlight=useRef(false)
  const [active,setActive]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(false)
  const visible=Boolean(batch?.cards.length)&&!priorityBlocked&&!legacyBlocked
  const presented=useRef(new Set<string>())
  const displayedBatch=useRef<string|null>(null)
  const timeOffset=useRef(0)
  const acked=useRef(new Set<string>())
  const acking=useRef(new Map<string,Promise<unknown>>())
  const lastShownAttempt=useRef(new Map<string,number>())
  const wake=useRef<()=>void>(()=>undefined)
  const track=useRef<HTMLDivElement>(null),dialog=useRef<HTMLElement>(null)
  const lifecycle=useRef<AbortController|null>(null)
  const update=useCallback((next:Batch|null)=>{
    latest.current=next;setBatch(next)
  },[])
  useEffect(()=>{
    const abort=new AbortController();lifecycle.current=abort
    let timer=0,running=false,disabled=false
    let attempt:{nonce:string;candidates:ReminderIdentity[]}|null=null
    const schedule=(delay:number)=>{window.clearTimeout(timer);if(!abort.signal.aborted&&!disabled)timer=window.setTimeout(()=>void tick(),delay)}
    const tick=async()=>{
      if(abort.signal.aborted||running||disabled)return
      if(document.visibilityState!=='visible'||!navigator.onLine){schedule(30000);return}
      running=true;let delay=30000
      try{
        const current=latest.current
        if(closeInFlight.current){delay=5000;return}
        if(current){
          const status=await request(undefined,current.cards.map(x=>x.exposureId),abort.signal)
          if(abort.signal.aborted||latest.current!==current)return
          if(status.serverNow)timeOffset.current=Date.parse(status.serverNow)-Date.now()
          const items=(status.items||[]).flatMap(x=>x.card && (eligible(x.card)||displayedBatch.current===current.nonce||presented.current.has(x.exposureId))?[x.card]:[])
          if(!status.enabled||!items.length){update(null);setActive(0);delay=10000}
          else {update({...current,cards:current.cards.flatMap(card=>items.find(x=>x.exposureId===card.exposureId)||[])});delay=5000}
        }else if(safe()){
          if(!attempt){
            const list=await request(undefined,undefined,abort.signal)
            if(!list.enabled){disabled=true;return}
            const server=Date.parse(list.serverNow||'')
            if(Number.isFinite(server))timeOffset.current=server-Date.now()
            if(list.nextCheckAt&&Number.isFinite(server))delay=Math.min(30000,Math.max(4000,Date.parse(list.nextCheckAt)-server))
            if(!list.candidates?.length||!safe()||abort.signal.aborted)return
            attempt={nonce:createUUID(),candidates:list.candidates.map(({materialId,activityKey,redemptionDate})=>({materialId,activityKey,redemptionDate}))}
          }
          const claim=await request({action:'claim',...attempt},undefined,abort.signal)
          if(abort.signal.aborted)return
          const cards=claim.cards||[]
          if(cards.length){
            // Revalidate authoritative state before first paint. Keep same nonce
            // across a lost response; never request another claim for this group.
            const status=await request(undefined,cards.map(x=>x.exposureId),abort.signal)
            if(abort.signal.aborted)return
            if(status.serverNow)timeOffset.current=Date.parse(status.serverNow)-Date.now()
            const valid=(status.items||[]).flatMap(item=>item.card&&eligible(item.card)?[item.card]:[])
            if(valid.length){setActive(0);setError(false);update({nonce:attempt.nonce,cards:valid});delay=5000}
          }
          attempt=null
        }else delay=10000
      }catch{delay=15000}
      finally{running=false;schedule(delay)}
    }
    const resume=()=>{if(!running)schedule(200)}
    // The multi-account boundary can preserve an old document (including a draft)
    // without unmounting it. A portal must retire immediately, not remain visible.
    const retire=()=>{disabled=true;abort.abort();window.clearTimeout(timer);update(null);setActive(0)}
    window.addEventListener('ecfc:account-view-invalidated',retire)
    wake.current=resume
    window.addEventListener('online',resume);document.addEventListener('visibilitychange',resume)
    schedule(1000)
    return ()=>{abort.abort();window.clearTimeout(timer);window.removeEventListener('online',resume);window.removeEventListener('ecfc:account-view-invalidated',retire);document.removeEventListener('visibilitychange',resume);wake.current=()=>undefined}
  },[update])
  useEffect(()=>{if(!priorityBlocked&&!legacyBlocked)wake.current()},[priorityBlocked,legacyBlocked])
  useEffect(()=>{if(batch&&active>=batch.cards.length)setActive(Math.max(0,batch.cards.length-1))},[active,batch])

  const markShown=useCallback((card:ClaimedMaterialReminder,nonce:string)=>{
    if(acked.current.has(card.exposureId)||acking.current.has(card.exposureId))return
    const id=card.exposureId
    const now=Date.now()
    if(now-(lastShownAttempt.current.get(id)||0)<1500)return
    lastShownAttempt.current.set(id,now)
    presented.current.add(id)
    displayedBatch.current=nonce
    const promise=request({action:'shown',nonce,exposureId:id},undefined,lifecycle.current?.signal)
      .then(()=>{acked.current.add(id)}).catch(()=>undefined).finally(()=>{acking.current.delete(id)})
    acking.current.set(id,promise)
  },[])
  useEffect(()=>{
    const carousel=track.current
    if(!visible||!batch||!carousel)return
    let frame=0
    const measure=()=>{
      frame=0
      if(!safe()||!carousel.isConnected)return
      // Active index changes at the midpoint for navigation; impression
      // requires the actual slide to reach the stronger visibility threshold.
      // Keep measuring real scroll frames after that midpoint.
      const index=Math.max(0,Math.min(batch.cards.length-1,Math.round(carousel.scrollLeft/Math.max(1,carousel.clientWidth))))
      const node=carousel.children[index] as HTMLElement|undefined
      const card=batch.cards[index],modal=dialog.current
      if(!node||!card||!modal)return
      const rect=node.getBoundingClientRect(),viewport=carousel.getBoundingClientRect(),panel=modal.getBoundingClientRect()
      const width=Math.min(rect.right,viewport.right,panel.right,window.innerWidth)-Math.max(rect.left,viewport.left,panel.left,0)
      const height=Math.min(rect.bottom,viewport.bottom,panel.bottom,window.innerHeight)-Math.max(rect.top,viewport.top,panel.top,0)
      if(rect.width>0&&height>0&&width>=rect.width*.75)markShown(card,batch.nonce)
    }
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(measure)}
    carousel.addEventListener('scroll',schedule,{passive:true})
    window.addEventListener('resize',schedule)
    document.addEventListener('visibilitychange',schedule)
    schedule()
    return ()=>{cancelAnimationFrame(frame);carousel.removeEventListener('scroll',schedule);window.removeEventListener('resize',schedule);document.removeEventListener('visibilitychange',schedule)}
  },[visible,batch,markShown])
  const dismiss=useCallback(async()=>{
    const current=latest.current
    if(!current||closeInFlight.current||clickInFlight.current)return
    closeInFlight.current=true;update(null);setActive(0);setError(false)
    try{
      await Promise.all(current.cards.map(c=>acking.current.get(c.exposureId)))
      await request({action:'dismiss',nonce:current.nonce,exposureIds:current.cards.map(c=>c.exposureId)},undefined,lifecycle.current?.signal).catch(()=>undefined)
    }finally{closeInFlight.current=false;wake.current()}
  },[update])
  async function activate(card:ClaimedMaterialReminder){
    const current=latest.current
    if(!current||clickInFlight.current||closeInFlight.current||!eligible(card)||!safe())return
    clickInFlight.current=true;setBusy(true);setError(false)
    try{
      const result=await request({action:'click',nonce:current.nonce,exposureId:card.exposureId},undefined,lifecycle.current?.signal)
      const href='/material-redemptions/'+encodeURIComponent(card.materialId)
      if(result.href!==href||lifecycle.current?.signal.aborted)return
      clickInFlight.current=false
      void dismiss()
      router.push(href+'?reminder='+encodeURIComponent(card.exposureId))
    }catch{setError(true);wake.current()}
    finally{clickInFlight.current=false;setBusy(false)}
  }
  useEffect(()=>{
    if(!visible)return
    const previous=document.activeElement as HTMLElement|null
    const root=dialog.current
    root?.focus({preventScroll:true})
    const key=(event:KeyboardEvent)=>{
      if(!root||!safe())return
      if(event.key==='Escape'){event.preventDefault();void dismiss()}
      if(event.key==='Tab'){
        const controls=[...root.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"])')]
        if(!controls.length){event.preventDefault();return}
        if(event.shiftKey&&(document.activeElement===controls[0]||document.activeElement===root)){event.preventDefault();controls.at(-1)?.focus()}
        else if(!event.shiftKey&&document.activeElement===controls.at(-1)){event.preventDefault();controls[0].focus()}
      }
    }
    document.addEventListener('keydown',key)
    return ()=>{document.removeEventListener('keydown',key);if(!lifecycle.current?.signal.aborted&&!popupBlocked()&&!otherPopupVisible()&&previous?.isConnected)previous.focus({preventScroll:true})}
  },[visible,dismiss])
  if(!visible||!batch)return null
  const move=(index:number)=>{const item=track.current?.children[index] as HTMLElement|undefined;if(item&&track.current){track.current.scrollTo({left:index*track.current.clientWidth,behavior:'smooth'})}}
  return createPortal(<div data-material-reminder-popup className={styles.backdrop}>
    <section ref={dialog} tabIndex={-1} className={styles.dialog} role="dialog" aria-modal="true" aria-label="物料兑换提醒">
      <header className={styles.header}><div><small>私家E院 · 物料</small><h2>兑换提醒</h2></div><button type="button" aria-label="关闭兑换提醒" disabled={busy} onClick={()=>void dismiss()}>×</button></header>
      <div ref={track} className={styles.track} onScroll={()=>{const node=track.current;if(node)setActive(Math.max(0,Math.min(batch.cards.length-1,Math.round(node.scrollLeft/Math.max(1,node.clientWidth)))) )}}>
        {batch.cards.map((card,index)=><article key={card.exposureId} className={styles.card} aria-hidden={index!==active}>
          {card.imageUrl?<img className={styles.cover} src={card.imageUrl} alt={card.title} loading={index===active?'eager':'lazy'} onError={event=>{event.currentTarget.style.visibility='hidden'}}/>:null}
          <div className={styles.info}><p className={styles.state}>{card.state==='SOLD_OUT'?'已兑完':card.state==='ACTIVE'?'现已开放兑换':card.redemptionDate===new Date(Date.now()+timeOffset.current+8*3600000).toISOString().slice(0,10)?'今日开放兑换':'即将开放兑换'}</p><h3>{card.title}</h3>{card.description?<p className={styles.description}>{card.description}</p>:null}<p className={styles.time}>北京时间 {beijing(card.exchangeStartAt)} — {beijing(card.exchangeEndAt)}</p>
          <button tabIndex={index===active?0:-1} type="button" className={styles.primary} disabled={!eligible(card)||busy} onClick={()=>void activate(card)}>{card.state==='SOLD_OUT'?'已兑完':card.state==='ACTIVE'?'立即兑换':'查看兑换详情'}</button></div>
        </article>)}
      </div>
      {batch.cards.length>1?<nav className={styles.pagination} aria-label="切换物料"><button type="button" disabled={active===0} onClick={()=>move(active-1)} aria-label="上一项">‹</button><span>{active+1} / {batch.cards.length}</span><button type="button" disabled={active===batch.cards.length-1} onClick={()=>move(active+1)} aria-label="下一项">›</button></nav>:null}
      {error?<p className={styles.error} role="alert">网络或物料状态有变化，请稍后重试。</p>:null}
      <button type="button" className={styles.dismiss} disabled={busy} onClick={()=>void dismiss()}>今日不再提醒</button>
    </section>
  </div>,document.body)
}
