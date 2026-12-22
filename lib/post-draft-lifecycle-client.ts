import { parseStoredPostDraft, postDraftConflictStorageKey, postDraftLocalCopyPrefix, postDraftStorageKey, validPostDraftLocalCopyId, type ServerPostDraft } from './post-draft'

export const lifecycleDraftHeaders = { 'X-Post-Draft-Lifecycle': '2' }
export type LifecycleDraftState = 'ACTIVE' | 'SUBMITTING' | 'PUBLISHED' | 'DELETED'
export type LifecycleDraftEntry = { id: string; version: number; state: LifecycleDraftState; updatedAt: string; draft?: ServerPostDraft | null }
export type LifecycleDraftList = { drafts: LifecycleDraftEntry[]; legacyDraft: ServerPostDraft | null; nextCursor: string | null; writesEnabled: boolean }
export const isTerminalDraft = (row: LifecycleDraftEntry | undefined) => row?.state === 'PUBLISHED' || row?.state === 'DELETED'

export async function lifecycleFetch(url:string, init:RequestInit, signal?:AbortSignal) {
  const controller=new AbortController()
  const abort=()=>controller.abort()
  if(signal?.aborted) abort()
  else signal?.addEventListener('abort',abort,{once:true})
  const timeout=window.setTimeout(abort,8000)
  try { return await fetch(url,{...init,signal:controller.signal}) }
  finally { window.clearTimeout(timeout);signal?.removeEventListener('abort',abort) }
}
export async function readLifecycleDrafts(params = new URLSearchParams(), signal?: AbortSignal) {
  const response = await lifecycleFetch('/api/posts/draft?' + params, { headers: lifecycleDraftHeaders, cache:'no-store' }, signal)
  if (!response.ok) throw new Error('draft status unavailable')
  return await response.json() as LifecycleDraftList
}

export async function adoptLifecycleDraft(row: ServerPostDraft): Promise<LifecycleDraftEntry> {
  const response = await lifecycleFetch('/api/posts/draft', { method:'PUT', headers:{...lifecycleDraftHeaders,'Content-Type':'application/json'},
    body:JSON.stringify({...row,draftId:row.id,expectedVersion:row.version,adoptLegacy:true}) })
  if (!response.ok) throw new Error('draft version changed')
  const {draft}=await response.json() as { draft:LifecycleDraftEntry }
  if (draft.id !== row.id || draft.state !== 'ACTIVE') throw new Error('draft version changed')
  return draft
}

export type LocalDraftCopy = { id:string; key:string; title:string; date:string; serverDraftId?:string }
export function getLifecycleLocalCopies(storage: Storage, userId: string): LocalDraftCopy[] {
  const prefix=postDraftLocalCopyPrefix(userId)
  const keys = [
    ...Object.keys(storage).filter(key=>key.startsWith(prefix)&&validPostDraftLocalCopyId(key.slice(prefix.length)))
      .map(key=>[key.slice(prefix.length),key]),
    ['legacy-local-draft',postDraftStorageKey(userId)], ['legacy-conflict-draft',postDraftConflictStorageKey(userId)],
  ]
  return keys.flatMap(([id,key])=>{
    const row=parseStoredPostDraft(storage.getItem(key))
    return row ? [{id,key,title:row.title,date:row.localUpdatedAt,serverDraftId:row.serverDraftId}] : []
  }).sort((a,b)=>b.date.localeCompare(a.date))
}

export function clearReferencedLifecycleCache(storage: Storage, userId:string, ids: ReadonlySet<string>) {
  for (const copy of getLifecycleLocalCopies(storage,userId)) {
    if (copy.serverDraftId && ids.has(copy.serverDraftId)) storage.removeItem(copy.key)
  }
}
