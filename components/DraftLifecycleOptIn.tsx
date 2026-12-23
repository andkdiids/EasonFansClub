'use client'
import {useEffect,useState} from 'react'
import {lifecycleDraftHeaders} from '@/lib/post-draft-lifecycle-client'
export function DraftLifecycleOptIn(){
  const [mounted,setMounted]=useState(false)
  useEffect(()=>setMounted(true),[])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState(false)
  async function enroll(){
    if(busy||!window.confirm('啟用後，本帳號所有舊版或不支援新版草稿箱的 App／網頁將無法管理草稿及發布任何新帖。請先確認所有使用中的裝置均已更新至支援版本；如仍使用未確認支援的 iOS App 或其他舊版裝置，請暫勿啟用。原有草稿不會自動刪除，但啟用後不能切回舊版草稿箱，即使暫停新版功能亦不會解除限制。確定啟用？'))return
    setBusy(true);setError(false)
    try{const res=await fetch('/api/posts/draft',{method:'POST',headers:{...lifecycleDraftHeaders,'Content-Type':'application/json'},body:JSON.stringify({confirm:'ENABLE_V2'})});if(!res.ok||(await res.json()).enrolled!==true)throw Error('enroll');window.location.replace('/drafts')}catch{setError(true);setBusy(false)}
  }
  return <section className="border border-sky-100 p-4"><button type="button" disabled={!mounted||busy} onClick={()=>void enroll()} className="font-bold text-brand-700 disabled:opacity-50 disabled:cursor-not-allowed">啟用新版草稿箱</button>{error&&<p role="alert">啟用失敗，請稍後重試。</p>}</section>
}
