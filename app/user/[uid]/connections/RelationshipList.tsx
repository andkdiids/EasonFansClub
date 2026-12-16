'use client'

import Link from 'next/link'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type TouchEvent } from 'react'
import { QuickConnectionAction } from '@/components/QuickConnectionAction'
import { SafeAvatar } from '@/components/SafeAvatar'
import { observeQuickRelationshipChanges } from '@/lib/quick-relationship'
import { formatUid } from '@/lib/uid'
import styles from './connections.module.css'

type Kind = 'following' | 'followers'
type Counts = { following: number; followers: number }
type Row = { id: string; uid: number; name: string; avatarUrl: string | null; relation: 'SELF' | 'NONE' | 'FOLLOWING' | 'FOLLOW_BACK' | 'MUTUAL' }
type Page = { users: Row[]; page: number; totalPages: number }
type Props = { ownerId: string; ownerUid: number; ownerName: string; viewerId?: string; kind: Kind; initialQuery: string; initialCounts: Counts; initialList: Page }
type Memo = { entries: Record<string, Page>; positions: Record<string, number>; queries: Record<Kind, string>; expires: number }
const kinds = ['following', 'followers'] as const
const names = { following: '关注', followers: '粉丝' }
const scopeCache = new Map<string, Memo>()
const cacheMs = 90_000
const keyFor = (kind: Kind, query: string) => kind + ':' + query.trim()
const indexOfKind = (kind: Kind) => kind === 'following' ? 0 : 1

export default function RelationshipList(props: Props) {
  const { ownerId, ownerUid, ownerName, viewerId, initialList, initialCounts } = props
  const scope = ownerId + ':' + (viewerId ?? 'guest')
  const initialKey = keyFor(props.kind, props.initialQuery)
  const [kind, setKind] = useState(props.kind)
  const [inputs, setInputs] = useState<Record<Kind, string>>({ following: '', followers: '', [props.kind]: props.initialQuery })
  const [queries, setQueries] = useState(inputs)
  const [entries, setEntries] = useState<Record<string, Page>>({ [initialKey]: initialList })
  const [busy, setBusy] = useState<Partial<Record<Kind, boolean>>>({})
  const [errors, setErrors] = useState<Partial<Record<Kind, 'first' | 'next' | 'refresh'>>>({})
  const [counts, setCounts] = useState(initialCounts)
  const [ready, setReady] = useState(false)
  const [denied, setDenied] = useState(false)
  const [armed, setArmed] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const root = useRef<HTMLElement>(null)
  const deck = useRef<HTMLDivElement>(null)
  const panels = useRef<Partial<Record<Kind, HTMLDivElement | null>>>({})
  const entriesRef = useRef(entries)
  const currentQueries = useRef(queries)
  const positions = useRef<Record<string, number>>({})
  const calls = useRef<Partial<Record<Kind, AbortController>>>({})
  const errorRef = useRef(errors)
  const requestKeys = useRef<Partial<Record<Kind, string>>>({})
  const requestModes = useRef<Partial<Record<Kind, 'first' | 'next' | 'refresh'>>>({})
  const gesture = useRef<{ x: number; y: number; started: number; top: boolean; width: number; axis: 'x' | 'y' | null; delta: number } | null>(null)
  const baseId = useId()
  const initialPage = initialList.page

  useLayoutEffect(() => {
    const memo = scopeCache.get(scope)
    if (memo && memo.expires >= Date.now()) {
      positions.current = { ...memo.positions }
      const next = { ...memo.entries, [initialKey]: memo.entries[initialKey] ?? initialList }
      const remembered = { ...memo.queries, [props.kind]: props.initialQuery }
      entriesRef.current = next; currentQueries.current = remembered
      setEntries(next); setInputs(remembered); setQueries(remembered)
    }
    setReady(true)
  }, [scope, initialKey, initialList, props.kind, props.initialQuery])

  useEffect(() => {
    if (!ready || denied) return
    const write = () => {
      scopeCache.delete(scope)
      scopeCache.set(scope, { entries: entriesRef.current, positions: { ...positions.current }, queries: { ...currentQueries.current }, expires: Date.now() + cacheMs })
      if (scopeCache.size > 6) scopeCache.delete(scopeCache.keys().next().value!)
    }
    window.addEventListener('pagehide', write)
    const activity = () => write()
    window.addEventListener('relationship-list-save', activity)
    const requests = calls.current
    return () => {
      write()
      window.removeEventListener('pagehide', write)
      window.removeEventListener('relationship-list-save', activity)
      Object.values(requests).forEach(request => request?.abort())
    }
  }, [scope, ready, denied])

  const load = useCallback(async (side: Kind, query: string, mode: 'first' | 'next' | 'refresh') => {
    query = query.trim()
    const key = keyFor(side, query)
    const current = entriesRef.current[key]
    if (mode === 'first' && (current || (requestKeys.current[side] === key && calls.current[side] && !calls.current[side]?.signal.aborted))) return
    if (mode === 'next' && (!current || current.page >= current.totalPages)) return
    if (mode === 'next' && calls.current[side]) return
    calls.current[side]?.abort()
    const controller = new AbortController()
    calls.current[side] = controller
    requestModes.current[side] = mode
    requestKeys.current[side] = key
    setBusy(state => ({ ...state, [side]: true }))
    errorRef.current = { ...errorRef.current, [side]: undefined }
    setErrors(errorRef.current)
    try {
      const parameters = new URLSearchParams({ tab: side, q: query, format: 'compact', page: String(mode === 'next' && current ? current.page + 1 : 1) })
      const result = await fetch('/api/users/' + encodeURIComponent(ownerId) + '/connections?' + parameters, { cache: 'no-store', signal: controller.signal })
      if (controller.signal.aborted || calls.current[side] !== controller || keyFor(side, currentQueries.current[side]) !== key) return
      if (result.status === 404) {
        scopeCache.delete(scope); entriesRef.current = {}; setEntries({}); setDenied(true); return
      }
      if (!result.ok) throw new Error()
      const data: Page & { counts: Counts } = await result.json()
      if (controller.signal.aborted || calls.current[side] !== controller || keyFor(side, currentQueries.current[side]) !== key) return
      const users = mode === 'next' && current ? [...new Map([...current.users, ...data.users].map(row => [row.id, row])).values()] : data.users
      // Keep both normal lists and only a few recent searches in memory.
      const next = { ...entriesRef.current, [key]: { page: data.page, totalPages: data.totalPages, users } }
      const protectedKeys = new Set(kinds.flatMap(tab => [keyFor(tab, ''), keyFor(tab, currentQueries.current[tab])]))
      while (Object.keys(next).length > 6) {
        const oldest = Object.keys(next).find(candidate => !protectedKeys.has(candidate))
        if (!oldest) break
        delete next[oldest]; delete positions.current[oldest]
      }
      entriesRef.current = next; setEntries(next); setCounts(data.counts)
    } catch {
      if (!controller.signal.aborted) {
        errorRef.current = { ...errorRef.current, [side]: requestModes.current[side] ?? mode }
        setErrors(errorRef.current)
      }
    } finally {
      if (calls.current[side] === controller) {
        delete calls.current[side]
        delete requestModes.current[side]
        delete requestKeys.current[side]
        setBusy(state => ({ ...state, [side]: false }))
      }
    }
  }, [ownerId, scope])

  useEffect(() => {
    if (!ready || denied) return
    const input = inputs[kind].trim()
    if (input === queries[kind]) return
    calls.current[kind]?.abort()
    const timer = setTimeout(() => {
      const next = { ...currentQueries.current, [kind]: input }
      currentQueries.current = next; setQueries(next)
    }, input ? 240 : 0)
    return () => clearTimeout(timer)
  }, [inputs, kind, queries, ready, denied])

  useEffect(() => {
    if (!ready || denied) return
    void load(kind, queries[kind], 'first')
    const other = kind === 'following' ? 'followers' : 'following'
    const timer = setTimeout(() => { void load(other, currentQueries.current[other], 'first') }, 440)
    return () => clearTimeout(timer)
  }, [ready, denied, kind, queries, load])

  useEffect(() => {
    if (!ready) return
    const next = new URL(window.location.href)
    next.searchParams.set('tab', kind)
    if (queries[kind]) next.searchParams.set('q', queries[kind]); else next.searchParams.delete('q')
    if (kind !== props.kind || queries[kind] !== props.initialQuery || initialPage === 1) next.searchParams.delete('page')
    if (next.href !== window.location.href) window.history.replaceState(window.history.state, '', next)
  }, [ready, kind, queries, initialPage, props.kind, props.initialQuery])

  useEffect(() => {
    if (!viewerId) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let request: AbortController | undefined
    const unsubscribe = observeQuickRelationshipChanges(({ viewerId: changed, targetId, relation }) => {
      if (changed !== viewerId) return
      const updated = Object.fromEntries(Object.entries(entriesRef.current).map(([key, page]) => [key, {
        ...page, users: page.users.map(row => row.id === targetId ? { ...row, relation } : row),
      }]))
      entriesRef.current = updated; setEntries(updated)
      if (viewerId !== ownerId) return
      clearTimeout(timer); request?.abort()
      timer = setTimeout(() => {
        const controller = new AbortController(); request = controller
        void fetch('/api/friends/connection-counts', { cache: 'no-store', signal: controller.signal }).then(async response => {
          if (!response.ok) return
          const data = await response.json()
          if (!controller.signal.aborted && data.viewerId === viewerId && Number.isSafeInteger(data.following) && Number.isSafeInteger(data.followers)) setCounts(data)
        }).catch(() => {})
      }, 100)
    })
    return () => { unsubscribe(); clearTimeout(timer); request?.abort() }
  }, [ownerId, viewerId])

  useLayoutEffect(() => {
    for (const side of kinds) {
      const el = panels.current[side]
      if (el) el.scrollTop = positions.current[keyFor(side, queries[side])] ?? 0
    }
  }, [queries, ready])

  function switchTab(next: Kind) {
    if (next === kind) return
    const otherQuery = inputs[next].trim()
    if (otherQuery !== queries[next]) {
      const nextQuery = { ...currentQueries.current, [next]: otherQuery }
      currentQueries.current = nextQuery; setQueries(nextQuery)
    }
    setKind(next)
  }

  async function refresh() {
    if (refreshing) return
    setRefreshing(true)
    try { await load(kind, queries[kind], 'refresh') } finally { setRefreshing(false) }
  }

  useEffect(() => {
    const viewport = deck.current
    if (!viewport) return
    const allowPull = (event: globalThis.TouchEvent) => {
      const state = gesture.current
      if (!state?.top || event.touches.length !== 1 || !event.cancelable) return
      const dy = event.touches[0].clientY - state.y
      const dx = event.touches[0].clientX - state.x
      if (state.axis !== 'x' && dy > 8 && dy > Math.abs(dx) * 1.2) event.preventDefault()
    }
    viewport.addEventListener('touchmove', allowPull, { passive: false })
    return () => viewport.removeEventListener('touchmove', allowPull)
  }, [denied])

  function start(event: TouchEvent<HTMLDivElement>) {
    if (event.touches.length !== 1 || (event.target as Element).closest('button,input')) return
    const touch = event.touches[0]
    if (touch.clientX < 22 || touch.clientX > window.innerWidth - 22) return
    gesture.current = { x: touch.clientX, y: touch.clientY, started: performance.now(), width: event.currentTarget.clientWidth, axis: null, delta: 0, top: (panels.current[kind]?.scrollTop ?? 0) <= 1 }
  }

  function move(event: TouchEvent<HTMLDivElement>) {
    const state = gesture.current
    if (!state || event.touches.length !== 1) return
    const dx = event.touches[0].clientX - state.x
    const dy = event.touches[0].clientY - state.y
    if (!state.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= 8) state.axis = Math.abs(dx) > Math.abs(dy) * 1.14 ? 'x' : 'y'
    if (state.axis === 'x') {
      const index = indexOfKind(kind)
      const blocked = (index === 0 && dx > 0) || (index === 1 && dx < 0)
      const drag = blocked ? Math.max(-12, Math.min(12, dx * .12)) : Math.max(-state.width, Math.min(state.width, dx))
      state.delta = blocked ? 0 : dx
      if (root.current) {
        root.current.dataset.dragging = 'true'
        root.current.style.setProperty('--drag', drag + 'px')
        root.current.style.setProperty('--indicator', (index + (blocked ? 0 : -drag / Math.max(1, state.width))) * 100 + '%')
      }
    } else if (state.axis === 'y' && state.top && dy > 0) {
      state.delta = dy
      setArmed(dy >= 64)
    }
  }

  function end(cancelled: boolean) {
    const state = gesture.current
    gesture.current = null
    const index = indexOfKind(kind)
    let chosen = index
    if (!cancelled && state?.axis === 'x') {
      const distance = Math.abs(state.delta)
      const velocity = distance / Math.max(1, performance.now() - state.started)
      if (distance >= state.width * .24 || (distance >= 28 && velocity > .42)) chosen = Math.max(0, Math.min(1, index + (state.delta < 0 ? 1 : -1)))
    }
    if (root.current) {
      delete root.current.dataset.dragging
      root.current.style.setProperty('--drag', '0px')
      root.current.style.setProperty('--indicator', chosen * 100 + '%')
    }
    if (chosen !== index) switchTab(kinds[chosen])
    if (!cancelled && state?.axis === 'y' && state.top && state.delta >= 64) void refresh()
    setArmed(false)
  }

  useLayoutEffect(() => {
    root.current?.style.setProperty('--indicator', indexOfKind(kind) * 100 + '%')
  }, [kind])

  if (denied) return <main className={styles.root}><Link className={styles.return} href={'/user/' + formatUid(ownerUid)} aria-label="返回个人主页">‹</Link><p className={styles.empty}>该用户未公开关注与粉丝列表。</p></main>

  return <main className={styles.root} ref={root} data-relationship-list data-tab={kind}>
    <header className={styles.heading}>
      <Link href={'/user/' + formatUid(ownerUid)} aria-label="返回个人主页" className={styles.return}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden="true"><path d="m14.5 5.5-6.5 6.5 6.5 6.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </Link>
      <h1>{ownerName}</h1>
    </header>
    <div className={styles.tabs} role="tablist" aria-label="关注与粉丝">
      {kinds.map(tab => <button key={tab} id={baseId+'-'+tab} type="button" role="tab" aria-selected={kind === tab} aria-controls={baseId+'-panel-'+tab} onClick={() => switchTab(tab)}>{names[tab]} <span>{counts[tab]}</span></button>)}
      <span className={styles.indicator} aria-hidden="true" />
    </div>
    <div className={styles.search}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6" stroke="currentColor" strokeWidth="1.8"/><path d="m15 15 4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
      <input type="search" value={inputs[kind]} maxLength={64} placeholder="搜索昵称或 UID" aria-label="搜索昵称或 UID" onChange={event => setInputs(value => ({ ...value, [kind]: event.target.value }))}/>
      {inputs[kind] ? <button type="button" aria-label="清空搜索" onClick={() => setInputs(value => ({ ...value, [kind]: '' }))}>×</button> : null}
    </div>
    <div ref={deck} className={styles.deck} onTouchStart={start} onTouchMove={move} onTouchEnd={() => end(false)} onTouchCancel={() => end(true)}>
      {armed || refreshing ? <div className={styles.pull} role="status">{refreshing ? <span className={styles.spin} aria-label="正在刷新" /> : '松开刷新'}</div> : null}
      <div className={styles.track}>
        {kinds.map(side => {
          const query = queries[side]
          const key = keyFor(side, query)
          const value = entries[key]
          const active = side === kind
          const error = errors[side]
          const typing = active && inputs[side].trim() !== query
          return <div key={side} ref={node => { panels.current[side] = node }} className={styles.panel} role="tabpanel"
            id={baseId+'-panel-'+side} aria-labelledby={baseId+'-'+side} aria-hidden={!active} inert={!active}
            onScroll={event => {
              const el = event.currentTarget
              positions.current[key] = el.scrollTop
              if (active && !typing && !error && el.scrollHeight - el.scrollTop - el.clientHeight < 480) void load(side, query, 'next')
            }}>
            {value?.users.length ? <ul className={styles.rows}>
              {value.users.map(row => <li key={row.id} className={styles.row}>
                <Link href={'/user/' + formatUid(row.uid)} className={styles.person} onClick={() => window.dispatchEvent(new Event('relationship-list-save'))}>
                  <SafeAvatar src={row.avatarUrl} name={row.name} uid={row.uid} className={styles.avatar+' rounded-full'} variant="avatar-sm" frameOutset={8} scene="list"/>
                  <span className={styles.label}><strong>{row.name}</strong><small>UID {formatUid(row.uid)}</small></span>
                </Link>
                {viewerId && row.relation !== 'SELF' ? <QuickConnectionAction viewerId={viewerId} targetId={row.id} targetName={row.name} initialRelation={row.relation} compact/> : null}
              </li>)}
            </ul> : !value && !error ? <div className={styles.skeleton} aria-label="正在加载名单">{Array.from({ length: 8 }, (_, i) => <span key={i}><i/><b/><em/></span>)}</div>
              : !error ? <p className={styles.empty}>{query ? '没有找到匹配的院友' : side === 'following' ? '还没有关注任何人' : '还没有粉丝'}</p> : null}
            {error ? <button className={styles.more} type="button" onClick={() => void load(side, query, error)}>列表暂时无法加载，点此重试。</button> : null}
            {busy[side] && value ? <div className={styles.loading} role="status" aria-label="正在加载"><span className={styles.spin}/></div> : null}
            {!busy[side] && !error && value && value.page < value.totalPages ? <button className={styles.more} type="button" onClick={() => void load(side, query, 'next')}>加载更多</button> : null}
          </div>
        })}
      </div>
    </div>
  </main>
}
