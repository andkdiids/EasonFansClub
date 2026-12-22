'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import {
  adoptLifecycleDraft, clearReferencedLifecycleCache, getLifecycleLocalCopies, isTerminalDraft, lifecycleDraftHeaders, lifecycleFetch,
  readLifecycleDrafts, type LifecycleDraftEntry, type LocalDraftCopy,
} from '@/lib/post-draft-lifecycle-client'
import type { ServerPostDraft } from '@/lib/post-draft'

const returnQuery = '/posts/new?returnTo=%2Fdrafts'
const button = 'inline-flex min-h-10 items-center justify-center rounded-sm border px-3 text-sm font-bold'
type Row = { key:string; title:string; date:string; draft:LifecycleDraftEntry } |
  {key:string; title:string; date:string; legacy:ServerPostDraft} | {key:string;title:string;date:string;local:LocalDraftCopy}
const canSelect = (row:Row) => !('draft' in row && row.draft.state === 'SUBMITTING')

export function DraftLifecycleBox({userId}:{userId:string}) {
  const router=useRouter()
  const [rows,setRows]=useState<Row[]>([])
  const [manage,setManage]=useState(false)
  const [selected,setSelected]=useState<Set<string>>(new Set())
  const [confirm,setConfirm]=useState<Row[]|null>(null)
  const [busy,setBusy]=useState(false)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [writes,setWrites]=useState(false)
  const [writesKnown,setWritesKnown]=useState(false)
  const [opening,setOpening]=useState(false)
  const read=useRef<AbortController|null>(null)
  const touch=useRef<{timer:number; x:number; y:number}|null>(null)
  const suppress=useRef<string|null>(null)
  const busyRef=useRef(false)
  const refresh=useCallback(async () => {
    read.current?.abort()
    const request=new AbortController()
    read.current=request
    let local:LocalDraftCopy[]=[]
    try {
      try { local=getLifecycleLocalCopies(window.localStorage,userId) } catch { /* storage not required */ }
      const first=await readLifecycleDrafts(undefined,request.signal)
      const cloud=[...first.drafts]
      let cursor=first.nextCursor
      while(cursor){
        const page=await readLifecycleDrafts(new URLSearchParams({after:cursor}),request.signal)
        cloud.push(...page.drafts)
        cursor=page.nextCursor
      }
      const available=new Set(cloud.map(row=>row.id))
      if(first.legacyDraft) available.add(first.legacyDraft.id)
      const mapped=[...new Set(local.flatMap(row=>row.serverDraftId && !available.has(row.serverDraftId)?[row.serverDraftId]:[]))]
      const terminal=new Set<string>()
      for(let start=0;start<mapped.length;start+=50){
        const params=new URLSearchParams(mapped.slice(start,start+50).map(id=>['id',id]))
        const status=await readLifecycleDrafts(params,request.signal)
        for(const row of status.drafts) if(isTerminalDraft(row)) terminal.add(row.id)
      }
      if(request.signal.aborted || read.current!==request) return
      setWrites(first.writesEnabled)
      setWritesKnown(true)
      try { clearReferencedLifecycleCache(window.localStorage,userId,terminal) } catch { /* storage denied */ }
      const next:Row[]=cloud.map(draft=>({key:'cloud:'+draft.id,title:draft.draft?.title||'',date:draft.updatedAt,draft}))
      if(first.legacyDraft) next.push({key:'legacy:'+first.legacyDraft.id,title:first.legacyDraft.title,date:first.legacyDraft.updatedAt,legacy:first.legacyDraft})
      for(const copy of local) if(!copy.serverDraftId || (!available.has(copy.serverDraftId) && !terminal.has(copy.serverDraftId))) {
        next.push({key:'local:'+copy.id,title:copy.title,date:copy.date,local:copy})
      }
      setRows(next.sort((a,b)=>b.date.localeCompare(a.date)))
      const selectable=new Set(next.filter(canSelect).map(row=>row.key))
      setSelected(previous=>new Set([...previous].filter(id=>selectable.has(id))))
      setError('')
    } catch {
      if(!request.signal.aborted) {
        setRows(previous=>previous.length ? previous : local.filter(copy=>!copy.serverDraftId)
          .map(copy=>({key:'local:'+copy.id,title:copy.title,date:copy.date,local:copy})))
        setError('暫時無法同步草稿，請連線後再試。')
      }
    } finally {
      if(!request.signal.aborted) setLoading(false)
    }
  },[userId])

  useEffect(() => {
    const wake=()=>{ if(!busyRef.current) void refresh() }
    const visible=()=>{ if(document.visibilityState==='visible') wake() }
    wake()
    window.addEventListener('focus',wake)
    window.addEventListener('online',wake)
    window.addEventListener('storage',wake)
    document.addEventListener('visibilitychange',visible)
    return ()=>{
      read.current?.abort()
      window.removeEventListener('focus',wake)
      window.removeEventListener('online',wake)
      window.removeEventListener('storage',wake)
      document.removeEventListener('visibilitychange',visible)
    }
  },[refresh])
  const pending=rows.some(row=>'draft' in row && row.draft.state==='SUBMITTING')
  useEffect(()=>{
    if(!pending) return
    const id=window.setInterval(()=>{if(!busyRef.current && document.visibilityState==='visible') void refresh()},15000)
    return ()=>window.clearInterval(id)
  },[pending,refresh])
  useEffect(()=>()=>{if(touch.current) window.clearTimeout(touch.current.timer)},[])

  const available=rows.filter(canSelect)
  const all=available.length>0 && available.every(row=>selected.has(row.key))
  function toggle(key:string) {
    setSelected(previous=>{
      const next=new Set(previous)
      if(next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  function clearTouch() {
    if(touch.current) window.clearTimeout(touch.current.timer)
    touch.current=null
  }
  async function open(row:Row) {
    if(!canSelect(row) || opening) return
    if('local' in row) { router.push(returnQuery+'&localDraft='+encodeURIComponent(row.local.id)); return }
    if('draft' in row) { router.push(returnQuery+'&draft='+encodeURIComponent(row.draft.id)); return }
    if(!writes) return
    setOpening(true)
    try {
      const adopted=await adoptLifecycleDraft(row.legacy)
      router.push(returnQuery+'&draft='+encodeURIComponent(adopted.id))
    } catch {
      await refresh()
      setError('草稿已更新，請重新開啟。')
    } finally { setOpening(false) }
  }
  async function remove() {
    if(!confirm || busyRef.current) return
    const targets=confirm
    if(targets.some(row=>!('local' in row)) && !writes) return
    setBusy(true);busyRef.current=true;read.current?.abort();setError('')
    const removed=new Set<string>()
    try {
      const cloud:Array<{id:string;version:number;key:string}>=[]
      for(const row of targets){
        if('draft' in row) cloud.push({id:row.draft.id,version:row.draft.version,key:row.key})
        if('legacy' in row) {
          const installed=await adoptLifecycleDraft(row.legacy)
          cloud.push({id:installed.id,version:installed.version,key:row.key})
        }
      }
      for(let start=0;start<cloud.length;start+=50){
        const batch=cloud.slice(start,start+50)
        const response=await lifecycleFetch('/api/posts/draft',{method:'DELETE',headers:{...lifecycleDraftHeaders,'Content-Type':'application/json'},
          body:JSON.stringify({drafts:batch.map(({id,version})=>({id,version}))})})
        if(!response.ok) throw new Error('draft changed')
        const receipt = await response.json() as {ok?: boolean; deleted?: unknown}
        const exactIds = new Set(batch.map(row=>row.id))
        if (receipt.ok !== true || !Array.isArray(receipt.deleted) || receipt.deleted.length !== exactIds.size ||
          new Set(receipt.deleted).size !== exactIds.size || receipt.deleted.some(id=>typeof id !== 'string' || !exactIds.has(id))) {
          throw new Error('exact deletion receipt unavailable')
        }
        for(const row of batch) removed.add(row.key)
        try{clearReferencedLifecycleCache(window.localStorage,userId,new Set(batch.map(row=>row.id)))}catch{ /* server deletion is authoritative */ }
      }
      for(const row of targets) if('local' in row){
        const current=getLifecycleLocalCopies(window.localStorage,userId).find(copy=>copy.key===row.local.key)
        if(current && (current.date!==row.local.date || current.serverDraftId!==row.local.serverDraftId)) throw new Error('local draft changed')
        window.localStorage.removeItem(row.local.key)
        removed.add(row.key)
      }
      setConfirm(null)
      setSelected(new Set())
      setRows(previous=>previous.filter(row=>!removed.has(row.key)))
    } catch {
      setConfirm(null)
      if(removed.size) setRows(previous=>previous.filter(row=>!removed.has(row.key)))
      await refresh()
      setError(removed.size?'部分草稿已刪除，其餘有更新，請重新選擇。':'草稿可能已更新或暫時無法同步，請重新選擇。')
    } finally {busyRef.current=false;setBusy(false)}
  }

  return <section aria-label="草稿箱管理" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} onClick={()=>{setManage(value=>!value);setSelected(new Set())}}>{manage?'完成':'管理'}</button>
        {manage && <>
          <button type="button" className={button} disabled={!available.length} onClick={()=>setSelected(all?new Set():new Set(available.map(row=>row.key)))}>{all?'取消全選':'全選'}</button>
          <button type="button" className={button+' text-red-700 dark:text-red-300'} disabled={!selected.size || busy || !writes && available.some(row=>selected.has(row.key)&&!('local' in row))}
            onClick={()=>setConfirm(available.filter(row=>selected.has(row.key)))}>刪除所選（{selected.size}）</button>
        </>}
      </div>
      <button type="button" className={button} disabled={busy} onClick={()=>void refresh()}>重新整理</button>
    </div>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {writesKnown && !writes && <p role="status" className="text-sm text-slate-500">雲端草稿暫時只供查看，內容已保留。</p>}
    {loading && <p role="status" className="text-sm text-slate-500">正在同步草稿…</p>}
    {!loading && !rows.length && !error && <div className="border p-8 text-center"><p>還沒有未發佈的草稿。</p><Link className="mt-3 inline-block underline" href={returnQuery}>開始寫帖</Link></div>}
    {rows.map(row=><article key={row.key} className="flex flex-wrap items-start justify-between gap-3 rounded-sm border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900"
      onPointerDown={event=>{suppress.current=null;if(event.pointerType!=='touch' || manage || !canSelect(row))return
        clearTouch();touch.current={x:event.clientX,y:event.clientY,timer:window.setTimeout(()=>{
          suppress.current=row.key; setManage(true);setSelected(new Set([row.key]));clearTouch()
        },450)}}}
      onPointerMove={event=>{if(touch.current&&(Math.abs(event.clientX-touch.current.x)>10||Math.abs(event.clientY-touch.current.y)>10))clearTouch()}}
      onPointerCancel={clearTouch} onPointerUp={clearTouch} onPointerLeave={clearTouch}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {manage && canSelect(row) && <input type="checkbox" className="mt-1 size-5" aria-label={'選取 '+(row.title||'未命名草稿')} checked={selected.has(row.key)} onChange={()=>toggle(row.key)}/>}
        <div className="min-w-0">
          <h2 className="break-words font-bold">{row.title||'未命名草稿'}</h2>
          {'draft' in row && row.draft.draft?.content && <p className="mt-1 line-clamp-2 break-words text-sm text-slate-500">{row.draft.draft.content}</p>}
          <time dateTime={row.date} className="text-xs text-slate-500">{row.date.slice(0,10)}</time>
          {'local' in row && <span className="ml-2 text-xs text-slate-500">僅此瀏覽器</span>}
          {'draft' in row && row.draft.state==='SUBMITTING' && <span className="ml-2 text-xs text-slate-500">影片處理中，草稿已保留</span>}
        </div>
      </div>
      {!manage && canSelect(row) && <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={opening || !writes && !('local' in row)}
          onClick={()=>{if(suppress.current!==row.key) void open(row)}}>繼續編輯</button>
        <button type="button" className={button+' text-red-700 dark:text-red-300'} disabled={busy||!writes&&!('local' in row)} onClick={()=>setConfirm([row])}>刪除</button>
      </div>}
    </article>)}
    <ConfirmDialog open={!!confirm} title={confirm && confirm.length>1?'確定刪除 '+confirm.length+' 份草稿？':'確定刪除此草稿？'} description="刪除後將無法復原。" confirmLabel="確認刪除" loading={busy}
      onConfirm={()=>void remove()} onCancel={()=>{if(!busyRef.current)setConfirm(null)}}/>
  </section>
}
