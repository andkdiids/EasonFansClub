'use client'

import { createUUID } from './utils/uuid'

import { useEffect,useRef,useState } from 'react'
import { webAccountDocumentDraftGuard,type AccountDraftStatus } from './web-account-draft-guard'

const DB='ecfc-private-editor-draft-v1'
const STORE='drafts'
type RecordValue<T>={ownerId:string;key:string;revision:string;fingerprint:string;data:T}
function scopedKey(ownerId:string,key:string){
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(ownerId)||!key||key.length>200)throw Error('Invalid private editor draft index')
  return ownerId+':'+encodeURIComponent(key)
}
async function open(){
  if(typeof indexedDB==='undefined')return null
  return new Promise<IDBDatabase|null>(resolve=>{
    const request=indexedDB.open(DB,1)
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE)}
    request.onsuccess=()=>resolve(request.result)
    request.onerror=request.onblocked=()=>resolve(null)
  })
}
async function transact<T>(mode:IDBTransactionMode,handle:(store:IDBObjectStore)=>IDBRequest<T>){
  const db=await open();if(!db)return {ok:false as const}
  return new Promise<{ok:true;value:T}|{ok:false}>(resolve=>{
    try{
      const tx=db.transaction(STORE,mode),request=handle(tx.objectStore(STORE))
      let value:T
      request.onsuccess=()=>{value=request.result}
      tx.oncomplete=()=>{db.close();resolve({ok:true,value})}
      tx.onerror=tx.onabort=()=>{db.close();resolve({ok:false})}
    }catch{db.close();resolve({ok:false})}
  })
}
export async function readPrivateEditorDraft<T>(ownerId:string,key:string){
  const id=scopedKey(ownerId,key)
  const result=await transact<unknown>('readonly',store=>store.get(id))
  if(!result.ok||!result.value||typeof result.value!=='object')return null
  const record=result.value as RecordValue<T>
  return record.ownerId===ownerId&&record.key===key&&typeof record.fingerprint==='string'&&typeof record.revision==='string'?record:null
}
/** Compare the observed draft revision in the same IDB transaction. Another
 * tab's draft is never overwritten or cleared merely because the UID agrees. */
async function mutateDraft<T>(ownerId:string,key:string,expectedRevision:string|null,value:RecordValue<T>|null){
  const id=scopedKey(ownerId,key),db=await open();if(!db)return false
  return new Promise<boolean>(resolve=>{
    try{
      const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE)
      const read=store.get(id)
      let accepted=false
      read.onsuccess=()=>{
        const previous=read.result as RecordValue<T>|undefined
        if((previous?.revision??null)!==expectedRevision)return
        if(!value&&!previous)return
        accepted=true
        if(value)store.put(value,id);else store.delete(id)
      }
      tx.oncomplete=()=>{db.close();resolve(accepted)}
      tx.onabort=tx.onerror=()=>{db.close();resolve(false)}
    }catch{db.close();resolve(false)}
  })
}
export async function writePrivateEditorDraft<T>(ownerId:string,key:string,fingerprint:string,data:T,expectedRevision:string|null=null){
  // Files are structured clones. Do not claim success via JSON fallback.
  let revision: string
  try { revision=createUUID() } catch { return null }
  return await mutateDraft(ownerId,key,expectedRevision,{ownerId,key,revision,fingerprint,data})?revision:null
}
export async function deletePrivateEditorDraft(ownerId:string,key:string,expectedRevision:string){
  return mutateDraft(ownerId,key,expectedRevision,null)
}
type Input<T>={ownerId:string;key:string;data:T;fingerprint:string;dirty:boolean;busy:boolean;restore:(data:T)=>boolean}
/** Local-only save for editors without a cloud draft API. A save never posts
 * the edit or uploads a reward-bearing submission. Account/key is fixed by SSR. */
export function usePrivateEditorAccountDraft<T>(input:Input<T>){
  const {ownerId,key}=input
  const current=useRef(input);current.current=input
  const previousSaved=useRef<string|null>(null)
  const savedRevision=useRef<string|null>(null)
  const completed=useRef(false)
  const inFlight=useRef<Promise<boolean>|null>(null)
  const readyRef=useRef(false)
  const [ready,setReady]=useState(false)
  const status=():AccountDraftStatus=>{
    if(completed.current)return 'clean'
    if(!readyRef.current||current.current.busy||inFlight.current)return 'busy'
    return !current.current.dirty||previousSaved.current===current.current.fingerprint?'clean':'unsaved'
  }
  async function persist(){
    if(completed.current||!readyRef.current||current.current.busy)return false
    if(inFlight.current)return inFlight.current
    const captured=current.current
    const work=writePrivateEditorDraft(ownerId,key,captured.fingerprint,captured.data,savedRevision.current)
      .then(revision=>{if(revision){previousSaved.current=captured.fingerprint;savedRevision.current=revision}return Boolean(revision)&&current.current.fingerprint===captured.fingerprint})
      .catch(()=>false)
    inFlight.current=work
    try{return await work}finally{if(inFlight.current===work)inFlight.current=null}
  }
  const callback=useRef({status,persist});callback.current={status,persist}
  useEffect(()=>{
    let active=true
    const restore=async()=>{
      try{
        const saved=await readPrivateEditorDraft<T>(ownerId,key)
        if(active&&saved&&!current.current.dirty&&current.current.restore(saved.data)){previousSaved.current=saved.fingerprint;savedRevision.current=saved.revision}
      }catch{/* keep current editor content */}
      finally{if(active){readyRef.current=true;setReady(true)}}
    }
    void restore()
    const remove=webAccountDocumentDraftGuard.add({ownerId,status:()=>callback.current.status(),save:()=>callback.current.persist(),recoverLocal:()=>callback.current.persist(),
      discard:()=>{if(callback.current.status()!=='unsaved')return false;completed.current=true;return true},
      fingerprint:()=>current.current.fingerprint})
    const flush=()=>{if(callback.current.status()==='unsaved')void callback.current.persist()}
    const hidden=()=>{if(document.visibilityState==='hidden')flush()}
    document.addEventListener('visibilitychange',hidden)
    window.addEventListener('pagehide',flush)
    // A sleeping old document can miss a preflight; local persistence is
    // still safe after server view retirement because it uses its fixed owner.
    window.addEventListener('ecfc:account-view-invalidated',flush)
    return ()=>{active=false;remove();document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',flush);window.removeEventListener('ecfc:account-view-invalidated',flush)}
  },[ownerId,key])
  async function finish(){
    completed.current=true
    await inFlight.current?.catch(()=>false)
    if(savedRevision.current)await deletePrivateEditorDraft(ownerId,key,savedRevision.current).catch(()=>false)
  }
  return {ready,finish}
}
