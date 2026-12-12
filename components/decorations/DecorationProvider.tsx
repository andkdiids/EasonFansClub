'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { defaultDecorationPreference, siteDecorationEndpoint, siteDecorationSyncKey, type DecorationPreference, type DecorationPreferenceInput, type DecorationSnapshot } from '@/lib/site-decoration'

const endpoint = '/api/profile/decoration'
const noDecoration: DecorationSnapshot = { preference:defaultDecorationPreference, activePack:null, availablePacks:[],assets:[],nextBoundaryAt:null }
type Context = { snapshot:DecorationSnapshot; viewerId:string|null; status:'idle'|'saving'|'error'; message:string; change:(input:DecorationPreferenceInput)=>void }
const DecorationContext = createContext<Context | null>(null)
const inputFor = (pref:DecorationSnapshot['preference']):DecorationPreferenceInput => {
  const controls = {snow:pref.snow,lights:pref.lights,nav:pref.nav,density:pref.density}
  return pref.mode === 'PACK' ? {mode:'PACK',packId:pref.packId,...controls} : {mode:pref.mode,...controls}
}

export const useDecoration = () => useContext(DecorationContext)

export function DecorationProvider({ initial, viewerId, children, preview=false, sitewide=false, personalPreference }: Readonly<{initial:DecorationSnapshot|null;viewerId:string|null;children:ReactNode;preview?:boolean;sitewide?:boolean;personalPreference?:DecorationPreference}>) {
  const [server,setServer] = useState(initial ?? noDecoration)
  const [expiredBoundary, setExpiredBoundary] = useState<string | null>(null)
  const [controls, setControls] = useState(personalPreference ?? defaultDecorationPreference)
  const [optimistic,setOptimistic] = useState<DecorationPreferenceInput|null>(null)
  const [status,setStatus] = useState<Context['status']>('idle')
  const [message,setMessage] = useState('')
  const current = useRef<DecorationPreferenceInput|null>(null)
  const recoverInitial = useRef(!initial)
  const lastAdminSignal = useRef<string | null>(null)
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
        if (sitewide) setControls(payload.preference)
        else setServer(payload)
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
  },[preview,sitewide,syncKey,viewerId])

  const change = useCallback((input:DecorationPreferenceInput) => {
    if (!viewerId || preview) return
    revision.current++
    current.current = input
    setOptimistic(input)
    update()
  },[preview,update,viewerId])

  useEffect(() => {
    if (preview || !viewerId || sitewide) return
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
  },[preview,server.nextBoundaryAt,sitewide,syncKey,viewerId])

  useEffect(() => {
    if (!sitewide || preview) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let activeRequest: AbortController | undefined
    let postAdminRecheck: ReturnType<typeof setTimeout> | undefined
    let queued = false
    let closed = false
    const boundary = server.nextBoundaryAt ? Date.parse(server.nextBoundaryAt) : null
    const schedule = () => {
      clearTimeout(timer)
      if (document.visibilityState !== 'visible') return
      const periodic = 120_000 + Math.round(Math.random() * 15_000)
      const boundaryDelay = boundary === null || boundary <= Date.now() ? periodic : boundary - Date.now() + 150
      timer = setTimeout(refresh, Math.min(periodic, boundaryDelay))
    }
    function refresh() {
      if (closed || document.visibilityState !== 'visible') return
      if (boundary !== null && boundary <= Date.now()) setExpiredBoundary(server.nextBoundaryAt)
      if (activeRequest) { queued = true; return }
      clearTimeout(timer)
      const request = new AbortController()
      activeRequest = request
      const requestBudget = setTimeout(() => request.abort(), 8_000)
      void fetch(siteDecorationEndpoint, { cache: 'no-store', credentials: 'omit', signal: request.signal }).then(async response => {
        if (!response.ok) return
        const data: DecorationSnapshot = await response.json()
        if (!closed && !request.signal.aborted && Array.isArray(data.assets) && data.preference) setServer(data)
      }).catch(() => {}).finally(() => {
        clearTimeout(requestBudget)
        activeRequest = undefined
        if (closed) return
        if (queued) { queued = false; refresh() }
        else schedule()
      })
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh()
      else clearTimeout(timer)
    }
    const onAdminChange = (signal: unknown) => {
      if (typeof signal !== 'string' || signal === lastAdminSignal.current) return
      lastAdminSignal.current = signal
      refresh()
      clearTimeout(postAdminRecheck)
      // A different server process may still hold the prior 1.5s public hot result.
      postAdminRecheck = setTimeout(refresh, 1_700)
    }
    const onStorage = (event: StorageEvent) => { if (event.key === siteDecorationSyncKey) onAdminChange(event.newValue) }
    const onLocalChange = (event: Event) => onAdminChange((event as CustomEvent<unknown>).detail)
    let channel: BroadcastChannel | undefined
    try {
      channel = new BroadcastChannel(siteDecorationSyncKey)
      channel.onmessage = event => onAdminChange(event.data)
    } catch { /* storage and foreground refresh remain available */ }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('storage', onStorage)
    window.addEventListener(siteDecorationSyncKey, onLocalChange)
    if (recoverInitial.current || (boundary !== null && boundary <= Date.now())) {
      recoverInitial.current = false
      refresh()
    } else schedule()
    return () => {
      closed = true
      clearTimeout(timer)
      clearTimeout(postAdminRecheck)
      activeRequest?.abort()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(siteDecorationSyncKey, onLocalChange)
      channel?.close()
    }
  }, [preview, server.nextBoundaryAt, sitewide])

  useEffect(() => {
    if (!sitewide || !syncKey || preview) return
    const controller = new AbortController()
    const onStorage = (event: StorageEvent) => {
      if (event.key !== syncKey) return
      const generation = revision.current
      void fetch(endpoint, { cache: 'no-store', signal: controller.signal }).then(async response => {
        if (!response.ok) return
        const data: DecorationSnapshot = await response.json()
        if (data.preference && !controller.signal.aborted && generation === revision.current && !current.current) setControls(data.preference)
      }).catch(() => {})
    }
    window.addEventListener('storage', onStorage)
    return () => { controller.abort(); window.removeEventListener('storage', onStorage) }
  }, [preview, sitewide, syncKey])

  const snapshot = useMemo(() => {
    if (sitewide && !preview) {
      const preference = !optimistic ? controls : optimistic.mode === 'PACK' ? controls : optimistic
      return { ...server, preference, activePack: preference.mode === 'CLASSIC' || (expiredBoundary && server.nextBoundaryAt === expiredBoundary) ? null : server.activePack }
    }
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
  },[controls,expiredBoundary,initial,optimistic,preview,server,sitewide])
  return <DecorationContext.Provider value={{snapshot,viewerId,status,message,change}}>{children}</DecorationContext.Provider>
}

export { inputFor as decorationInput }
