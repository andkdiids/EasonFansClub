'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { defaultDecorationPreference, type DecorationPreferenceInput, type DecorationSnapshot } from '@/lib/site-decoration'

const endpoint = '/api/profile/decoration'
const noDecoration: DecorationSnapshot = { preference:defaultDecorationPreference, activePack:null, availablePacks:[],assets:[],nextBoundaryAt:null }
type Context = { snapshot:DecorationSnapshot; viewerId:string|null; status:'idle'|'saving'|'error'; message:string; change:(input:DecorationPreferenceInput)=>void }
const DecorationContext = createContext<Context | null>(null)
const inputFor = (pref:DecorationSnapshot['preference']):DecorationPreferenceInput => {
  const controls = {snow:pref.snow,lights:pref.lights,nav:pref.nav,density:pref.density}
  return pref.mode === 'PACK' ? {mode:'PACK',packId:pref.packId,...controls} : {mode:pref.mode,...controls}
}

export const useDecoration = () => useContext(DecorationContext)

export function DecorationProvider({ initial, viewerId, children, preview=false }: Readonly<{initial:DecorationSnapshot|null;viewerId:string|null;children:ReactNode;preview?:boolean}>) {
  const [server,setServer] = useState(initial ?? noDecoration)
  const [optimistic,setOptimistic] = useState<DecorationPreferenceInput|null>(null)
  const [status,setStatus] = useState<Context['status']>('idle')
  const [message,setMessage] = useState('')
  const current = useRef<DecorationPreferenceInput|null>(null)
  const inFlight = useRef(false)
  const revision = useRef(0)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const syncKey = viewerId && !preview ? 'ecfc:decoration-sync:' + viewerId : null

  const update = useCallback(function write() {
    if (!viewerId || preview || inFlight.current || !current.current) return
    inFlight.current = true
    const input = current.current
    setStatus('saving')
    setMessage('')
    void fetch(endpoint,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),keepalive:true})
      .then(async (response) => {
        const payload = await response.json().catch(() => null)
        if (!response.ok || !payload?.preference) throw new Error(payload?.message || '暂时无法保存主题装扮')
        if (!alive.current) return
        setServer(payload)
        if (syncKey) { try { localStorage.setItem(syncKey, String(Date.now())) } catch {} }
        if (current.current === input) {
          current.current = null
          setOptimistic(null)
          setStatus('idle')
        }
      }).catch((error:unknown) => {
        if (!alive.current || current.current !== input) return
        current.current = null
        setOptimistic(null)
        setStatus('error')
        setMessage(error instanceof Error ? error.message : '暂时无法保存主题装扮')
      }).finally(() => {
        inFlight.current = false
        if (alive.current && current.current) write()
      })
  },[preview,syncKey,viewerId])

  const change = useCallback((input:DecorationPreferenceInput) => {
    if (!viewerId || preview) return
    revision.current++
    current.current = input
    setOptimistic(input)
    update()
  },[preview,update,viewerId])

  useEffect(() => {
    if (preview || !viewerId) return
    const abort = new AbortController()
    const refresh = () => {
      const generation = revision.current
      void fetch(endpoint,{cache:'no-store',signal:abort.signal}).then(async (response) => {
        if (!response.ok) return
        const result:DecorationSnapshot = await response.json()
        if (!abort.signal.aborted && generation === revision.current && !current.current) setServer(result)
      }).catch(() => {})
    }
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh() }
    const onStorage = (event:StorageEvent) => { if (event.key === syncKey) refresh() }
    const delay = server.nextBoundaryAt ? Date.parse(server.nextBoundaryAt) - Date.now() : null
    const timer = delay === null ? undefined : setTimeout(refresh,Math.max(150,Math.min(2147483647,delay+200)))
    document.addEventListener('visibilitychange',onVisibility)
    window.addEventListener('storage',onStorage)
    return () => {
      abort.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',onVisibility)
      window.removeEventListener('storage',onStorage)
    }
  },[preview,server.nextBoundaryAt,syncKey,viewerId])

  const snapshot = useMemo(() => {
    if (preview) return initial ?? noDecoration
    if (!optimistic) return server
    let activePack = server.activePack
    if (optimistic.mode === 'CLASSIC') activePack = null
    if (optimistic.mode === 'PACK') {
      const packId = optimistic.packId
      activePack = server.availablePacks.find((pack) => pack.id === packId) ?? (activePack?.id === packId ? activePack : null)
    }
    const pref = optimistic.mode === 'PACK'
      ? {...optimistic,selectedAt:new Date().toISOString()}
      : optimistic
    return {...server,activePack,preference:pref}
  },[initial,optimistic,preview,server])
  return <DecorationContext.Provider value={{snapshot,viewerId,status,message,change}}>{children}</DecorationContext.Provider>
}

export { inputFor as decorationInput }
