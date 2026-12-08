'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { PublicFrameProduct } from '@/lib/frame-market-catalog'
import { applyConfirmedAvatarFrame } from '@/lib/avatar-frame-client'
type Intent={requestKey:string;durationDays:30|60;ruleVersion:number}
type Receipt={id:string;amount:number;expiresAt:string;ownershipId:string;productId:string}
export function FramePurchasePanel({product,viewerUid}:{product:PublicFrameProduct;viewerUid:number}){
 const router=useRouter(),storageKey=`frame-purchase:${viewerUid}:${product.id}`
 const [duration,setDuration]=useState<30|60>(30),[pending,setPending]=useState<Intent|null>(null),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[message,setMessage]=useState(''),[receipt,setReceipt]=useState<Receipt|null>(null)
 const [equippedHere,setEquippedHere]=useState<string|null>(null)
 useEffect(()=>{
  let live=true
  try{const savedKey=Object.keys(localStorage).find(k=>k.startsWith(storageKey+':'));const raw=savedKey?localStorage.getItem(savedKey):null;if(raw){const stored=JSON.parse(raw);if(typeof stored.requestKey==='string'&&[30,60].includes(stored.durationDays)){setPending(stored);void fetch(`/api/market/avatar-frames/purchases/${encodeURIComponent(stored.requestKey)}`,{cache:'no-store'}).then(async response=>{if(!live||!response.ok)return;const data=await response.json();if(data.exchange.productId!==product.id)return;localStorage.removeItem(storageKey+':'+stored.requestKey);setPending(null);setReceipt(data.exchange);setMessage('上次兑换已完成，已恢复原交易结果。');router.refresh()}).catch(()=>{})}}}catch{setMessage('当前浏览器无法恢复上次请求，请勿连续重复操作。')}
  return()=>{live=false}
 },[storageKey,product.id,router])
 async function purchase(){
  if(busy)return
  const intent=pending??{requestKey:crypto.randomUUID(),durationDays:duration,ruleVersion:product.ruleVersion}
  try{localStorage.setItem(storageKey+':'+intent.requestKey,JSON.stringify(intent))}catch{setMessage('浏览器无法可靠保存请求标识，请开启本地存储后再兑换。');return}
  setPending(intent);setBusy(true);setConfirm(false);setMessage('正在确认兑换，请勿重复提交。')
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),30000)
  try{
   const response=await fetch(`/api/market/avatar-frames/${product.id}/purchase`,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':intent.requestKey},body:JSON.stringify(intent),signal:controller.signal})
   const data=await response.json()
   if(!response.ok){if([400,402,403,404,409].includes(response.status)){localStorage.removeItem(storageKey+':'+intent.requestKey);setPending(null)}throw Error(data.message||data.code||'兑换暂未完成')}
   localStorage.removeItem(storageKey+':'+intent.requestKey);setPending(null);setReceipt(data.exchange);setMessage(`兑换成功，实际扣除${data.exchange.amount}挂号费。未自动佩戴。`);router.refresh()
  }catch(error){setMessage(error instanceof Error?error.name==='AbortError'?'响应超时，可恢复同一请求，不会重复扣费。':error.message:'网络异常，可恢复同一请求');router.refresh()}
  finally{clearTimeout(timeout);setBusy(false)}
 }
 async function equip(){
  const id=receipt?.ownershipId??product.ownership.recordId;if(!id||busy)return
  setBusy(true)
  try{const response=await fetch('/api/avatar-frames/equip',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userAvatarFrameId:id})});const data=await response.json();if(!response.ok)throw Error(data.message||'佩戴失败');applyConfirmedAvatarFrame(data.uid, data.frame);setEquippedHere(storageKey);setMessage('已佩戴')}catch(error){setMessage(error instanceof Error?error.message:'佩戴失败')}finally{setBusy(false)}
 }
 return <section className="space-y-4 border border-current/20 p-4">
  <h2 className="font-bold">使用权与兑换</h2><p>状态：{({UNOWNED:'未拥有',OWNED:'已拥有',EXPIRING:'即将过期，可续期',EXPIRED:'已过期',PERMANENT:'永久拥有'} as Record<string,string>)[product.ownership.state]}{(equippedHere===storageKey||product.ownership.equipped)?' · 佩戴中':''}</p>
  {product.ownership.expiresAt&&<p>到期时间：{new Date(product.ownership.expiresAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}（北京时间）</p>}
  {pending?<button disabled={busy} className="min-h-11 border px-4" onClick={()=>void purchase()}>恢复上次{pending.durationDays}天兑换请求</button>:product.ownership.canPurchase?<><label>使用期限 <select disabled={busy} value={duration} onChange={e=>setDuration(Number(e.target.value) as 30|60)}><option value={30}>30天 · {product.prices[30]}挂号费</option><option value={60}>60天 · {product.prices[60]}挂号费</option></select></label><button disabled={busy} className="min-h-11 border px-4" onClick={()=>setConfirm(true)}>{product.ownership.renewal?'续期 / 再次兑换':'兑换'}</button></>:<p>{product.available?'当前有效期超过续期窗口或为永久使用权，无需重复付费。':'商品暂不可兑换，已有合法使用权仍按原规则保留。'}</p>}
  {(receipt||['OWNED','EXPIRING','PERMANENT'].includes(product.ownership.state))&&<button disabled={busy||!product.frame} className="min-h-11 border px-4" onClick={()=>void equip()}>立即佩戴</button>}
  <button className="min-h-11 border px-4" disabled={busy} onClick={()=>router.refresh()}>刷新服务端状态</button><p role="status">{message}</p>
  {receipt&&<p>交易：{receipt.id} · 实际扣费{receipt.amount} · 到期{new Date(receipt.expiresAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p>}
  {confirm&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="确认头像框兑换"><div className="max-h-[90dvh] w-full max-w-md space-y-4 overflow-y-auto border bg-white p-6 text-slate-950 dark:bg-slate-950 dark:text-slate-100"><h3 className="text-xl font-bold">确认兑换</h3><p>使用{product.prices[duration]}挂号费兑换{duration}×24小时使用权。提前续期从原到期时间延长，过期后从服务端成交时间计算。</p><div className="flex flex-wrap gap-3"><button className="min-h-11 border px-4" onClick={()=>setConfirm(false)}>取消</button><button className="min-h-11 border px-4" onClick={()=>void purchase()}>确认扣费兑换</button></div></div></div>}
 </section>
}
