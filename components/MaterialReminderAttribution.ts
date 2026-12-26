'use client'

import { useCallback,useEffect,useRef } from 'react'
export function validReminderSource(value:unknown):value is string{
  return typeof value==='string'&&/^[A-Za-z0-9_-]{1,191}$/.test(value)
}
export function readReminderSource(){
  if(typeof window==='undefined')return null
  const value=new URLSearchParams(window.location.search).get('reminder')
  return validReminderSource(value)?value:null
}
export function useMaterialReminderAttribution(){
  const abort=useRef<AbortController|null>(null)
  useEffect(()=>{const controller=new AbortController();abort.current=controller;const retire=()=>controller.abort();window.addEventListener('ecfc:account-view-invalidated',retire);return ()=>{controller.abort();window.removeEventListener('ecfc:account-view-invalidated',retire)}},[])
  return useCallback((orderId:string,exposureId=readReminderSource())=>{
    const signal=abort.current?.signal
    if(!signal||signal.aborted||!validReminderSource(exposureId)||!validReminderSource(orderId))return
    const activeSignal:AbortSignal=signal
    // Separate from the actual exchange transaction and its success UI.
    void (async()=>{
      for(let attempt=0;attempt<3&&!activeSignal.aborted;attempt++){
        try{
          const response=await fetch('/api/material-redemptions/reminders',{method:'POST',credentials:'same-origin',signal:activeSignal,headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'attribute',exposureId,orderId})})
          if(response.ok||[400,401,403,404,409].includes(response.status))return
        }catch{if(activeSignal.aborted)return}
        await new Promise<void>(resolve=>{const timer=window.setTimeout(done,1000*(attempt+1));function done(){window.clearTimeout(timer);activeSignal.removeEventListener('abort',done);resolve()}activeSignal.addEventListener('abort',done,{once:true})})
      }
    })()
  },[])
}
