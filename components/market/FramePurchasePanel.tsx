'use client'
import { useEffect, useRef, useState } from 'react'
import type { PublicFrameProduct } from '@/lib/frame-market-catalog'
import { applyConfirmedAvatarFrame } from '@/lib/avatar-frame-client'

type Intent={requestKey:string;durationDays:30|60;ruleVersion:number}
type Receipt={id:string;amount:number;expiresAt:string;ownershipId:string;productId:string}
const ownershipLabels = { UNOWNED:'未拥有',OWNED:'已拥有',EXPIRING:'即将过期，可续期',EXPIRED:'已过期',PERMANENT:'永久拥有' } as const

function ownershipLabel(state: string) {
 return Object.prototype.hasOwnProperty.call(ownershipLabels, state)
  ? ownershipLabels[state as keyof typeof ownershipLabels]
  : '状态暂不可用'
}
const button = 'min-h-9 rounded-md border border-current/20 px-3 text-sm font-semibold disabled:opacity-50'
const primary = button + ' bg-[var(--foreground)] text-[var(--background)]'

export function FramePurchasePanel({product,viewerUid,refresh,unavailable,balance}:{
 product:PublicFrameProduct;viewerUid:number;refresh:()=>Promise<void>;unavailable:boolean;balance?:number
}){
 const storageKey=`frame-purchase:${viewerUid}:${product.id}`
 const [duration,setDuration]=useState<30|60>(30),[pending,setPending]=useState<Intent|null>(null)
 const [busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[message,setMessage]=useState(''),[receipt,setReceipt]=useState<Receipt|null>(null)
 const activeRequest=useRef(false)
 useEffect(()=>{
  let live=true
  try{
   const savedKey=Object.keys(localStorage).find(k=>k.startsWith(storageKey+':'))
   const raw=savedKey?localStorage.getItem(savedKey):null
   if(raw){
    const stored=JSON.parse(raw) as Intent
    if(typeof stored.requestKey==='string'&&[30,60].includes(stored.durationDays)&&Number.isSafeInteger(stored.ruleVersion)){
     setPending(stored)
     void fetch('/api/market/avatar-frames/purchases/'+encodeURIComponent(stored.requestKey),{cache:'no-store'}).then(async response=>{
      if(!live||!response.ok||activeRequest.current)return
      const data=await response.json()
      if(!live||activeRequest.current||data.exchange.productId!==product.id)return
      localStorage.removeItem(storageKey+':'+stored.requestKey)
      setPending(null);setReceipt(data.exchange);setMessage('已恢复上次兑换结果。')
      await refresh()
     }).catch(()=>{})
    }
   }
  }catch{setMessage('当前浏览器无法恢复上次请求，请勿连续重复操作。')}
  return()=>{live=false}
 },[storageKey,product.id,refresh])
 useEffect(()=>{ if(unavailable) setConfirm(false) },[unavailable])
 async function purchase(){
  if(activeRequest.current||(!pending&&(unavailable||!product.ownership.canPurchase)))return
  if(!pending && typeof globalThis.crypto?.randomUUID !== 'function'){
   setMessage('请在安全的浏览器连接中兑换。');return
  }
  const intent=pending??{requestKey:globalThis.crypto.randomUUID(),durationDays:duration,ruleVersion:product.ruleVersion}
  try{localStorage.setItem(storageKey+':'+intent.requestKey,JSON.stringify(intent))}catch{setMessage('浏览器无法可靠保存请求标识，请开启本地存储后再兑换。');return}
  activeRequest.current=true;setPending(intent);setBusy(true);setConfirm(false);setMessage('正在确认兑换，请勿重复提交。')
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),30000)
  try{
   const response=await fetch('/api/market/avatar-frames/'+encodeURIComponent(product.id)+'/purchase',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':intent.requestKey},body:JSON.stringify(intent),signal:controller.signal})
   const data=await response.json()
   if(!response.ok){if([400,402,403,404,409].includes(response.status)){localStorage.removeItem(storageKey+':'+intent.requestKey);setPending(null)}throw Error(data.message||data.code||'兑换暂未完成')}
   localStorage.removeItem(storageKey+':'+intent.requestKey);setPending(null);setReceipt(data.exchange);setMessage(`兑换成功，实际扣除${data.exchange.amount}挂号费。未自动佩戴。`)
  }catch(error){setMessage(error instanceof Error?error.name==='AbortError'?'响应超时，可恢复同一请求，不会重复扣费。':error.message:'网络异常，可恢复同一请求')}
  finally{clearTimeout(timeout);await refresh();activeRequest.current=false;setBusy(false)}
 }
 async function equip(equipped:boolean){
  const id=equipped?product.ownership.equippedRecordId:(receipt?.ownershipId??product.ownership.recordId)
  if(!id||activeRequest.current||unavailable)return
  activeRequest.current=true;setBusy(true)
  try{
   const response=await fetch(equipped?'/api/avatar-frames/equip?expectedId='+encodeURIComponent(id):'/api/avatar-frames/equip',equipped?{method:'DELETE'}:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userAvatarFrameId:id}),
   })
   const data=await response.json()
   if(!response.ok)throw Error(data.message||(equipped?'取消佩戴失败':'佩戴失败'))
   applyConfirmedAvatarFrame(data.uid,data.frame)
   setMessage(equipped?'已取消佩戴':'已佩戴')
  }catch(error){setMessage(error instanceof Error?error.message:'操作失败')}
  finally {await refresh();activeRequest.current=false;setBusy(false)}
 }
 const owned=['OWNED','EXPIRING','PERMANENT'].includes(product.ownership.state)
 const equipped=product.ownership.equipped
 const verb=product.ownership.renewal?'续期':product.ownership.state==='EXPIRED'?'重新兑换':'兑换'
 const disabled=busy||unavailable
 return <section className="space-y-2" aria-label="使用权与兑换">
  <p className="text-xs">{ownershipLabel(product.ownership.state)}{equipped?' · 佩戴中':''}{balance!==undefined?' · 余额 '+balance+' 挂号费':''}
   {product.ownership.expiresAt?' · 到期 '+new Date(product.ownership.expiresAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):''}</p>
  {confirm?<section className="space-y-2" aria-label="确认头像框兑换">
   <p className="text-sm">确认使用 {product.prices[duration]} 挂号费{verb} {duration} 天使用权？{product.ownership.renewal?'续期从原到期日延长。':''}</p>
   <div className="flex justify-end gap-2"><button type="button" className={button} onClick={()=>setConfirm(false)}>取消</button><button type="button" className={primary} disabled={disabled} onClick={()=>void purchase()}>确认扣费{verb}</button></div>
  </section>:pending?<button type="button" disabled={busy} className={button} onClick={()=>void purchase()}>恢复上次{pending.durationDays}天兑换请求</button>:product.ownership.canPurchase?<>
   <div className="grid grid-cols-2 gap-2" role="group" aria-label="使用期限">
    {([30,60] as const).map(days=><button type="button" key={days} disabled={disabled} aria-pressed={duration===days}
     className={button+(duration===days?' border-2 bg-[var(--surface-subtle)]':'')} onClick={()=>setDuration(days)}>
     <span className="block">{days}天</span><span className="block text-xs">{product.prices[days]}挂号费</span>
    </button>)}
   </div>
   <button type="button" disabled={disabled} className={primary+' w-full'} onClick={()=>setConfirm(true)}>{product.prices[duration]}挂号费 · {verb}</button>
  </>:null}
  {!confirm&&owned&&<button type="button" disabled={disabled||!product.frame} className={button+' w-full'} onClick={()=>void equip(equipped)}>{equipped?'取消佩戴':'立即佩戴'}</button>}
  {!product.available&&!owned&&<p className="text-xs">商品暂不可兑换。</p>}
  {message&&<p className="break-words text-xs" role="status">{message}</p>}
 </section>
}
