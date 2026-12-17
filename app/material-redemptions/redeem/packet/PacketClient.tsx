'use client'
import { useEffect, useRef, useState } from 'react'
import styles from './packet.module.css'

type Reward = { pointsAmount?: number; badgeName?: string; badgeAlreadyOwned?: boolean; badgeConverted?: boolean; frameAlreadyOwned?: boolean; code?: string; quantity?: number; avatarFrame?: { name: string } }
type Receipt = { id: string; reward?: Reward; rewardSnapshot?: Reward; pointsAmount: number; createdAt: string; packet?: { name: string }; packetStatus?: string; remaining?: number | null; recipients?: number }
const unconfirmedMessage = '领取结果暂未确认，请点击开再次核对。'
function isConfirmedReceipt(value: unknown, packetId: string, identity: { requestKey: string } | { id: string }): value is Receipt {
  if (!value || typeof value !== 'object') return false
  const data = value as Record<string, unknown>
  return data.state === 'CONFIRMED' && data.status === 'GRANTED' && data.packetId === packetId &&
    ('id' in identity ? data.id === identity.id : data.requestKey === identity.requestKey) &&
    typeof data.id === 'string' && /^[a-z0-9-]{10,64}$/i.test(data.id) &&
    typeof data.createdAt === 'string' && Number.isFinite(Date.parse(data.createdAt)) &&
    typeof data.pointsAmount === 'number' && Number.isSafeInteger(data.pointsAmount) && data.pointsAmount >= 0 &&
    Boolean(data.reward && typeof data.reward === 'object' && !Array.isArray(data.reward)) &&
    (data.remaining === undefined || data.remaining === null || typeof data.remaining === 'number' && Number.isSafeInteger(data.remaining) && data.remaining >= 0) &&
    (data.recipients === undefined || typeof data.recipients === 'number' && Number.isSafeInteger(data.recipients) && data.recipients >= 0) &&
    (data.packetStatus === undefined || typeof data.packetStatus === 'string' && ['ACTIVE','SCHEDULED','SOLD_OUT','ENDED','CANCELLED'].includes(data.packetStatus))
}
type Packet = { id: string; name: string; description?: string; coverUrl?: string; theme: string; blessing?: string; status: string; startsAt: string; endsAt: string | null; remaining: number | null; recipients: number; perUser: number; mine: Receipt[]; attemptProtocol?: 1 }
type Claim = { slot: number; nickname: string; isSelf?: boolean; isFriend?: boolean; createdAt: string; pointsAmount: number; badgeName?: string | null; badgeConverted?: boolean }
type Details = Omit<Packet, 'mine'> & { showClaims: boolean; records: Claim[]; nextBefore: number | null; nextCursor?: string | null; luckySlot: number | null; luckyWinner: { nickname: string; pointsAmount: number; badgeName?: string | null; badgeConverted?: boolean } | null }
const endpoint = '/api/redemption-codes/packets'
const closedStatus: Record<string, string> = { SCHEDULED: '尚未开始', SOLD_OUT: '已抢光', ENDED: '红包已结束', CANCELLED: '已取消' }
const shun: Record<string, string> = { EXTRA_ATTEMPT: '顺手牵羊', FRIEND_GIFT: '天使的礼物', EXTRA_SUSPECT: '十面埋伏', REVENGE: '最佳损友', TARGET_FRIEND: '任我顺', DOUBLE_AMOUNT: '碌卡', RETRY_CAPTURE: '时光倒流' }
function newRequestKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128
  const h = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-')
}
function rewardText(r: Receipt) {
  const w = r.reward || r.rewardSnapshot || {}
  if (w.badgeConverted && w.badgeName) return r.pointsAmount + ' 挂号费（已拥有「' + w.badgeName + '」）'
  return [r.pointsAmount > 0 ? r.pointsAmount + ' 挂号费' : null, w.badgeName ? (w.badgeAlreadyOwned ? '已拥有：' : '') + w.badgeName : null,
    w.avatarFrame ? (w.frameAlreadyOwned ? '已拥有：' : '') + w.avatarFrame.name : null,
    w.code ? (shun[w.code] || w.code) + ' ×' + w.quantity : null].filter(Boolean).join(' · ') || '领取成功'
}
function Crown() {
  return <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="currentColor"><path d="m2 4 3.2 2.4L8 2.6l2.8 3.8L14 4l-1.3 7.4H3.3L2 4Zm1.8 8.7h8.4v1.2H3.8v-1.2Z"/></svg>
}
function claimLabel(row: Pick<Claim, 'pointsAmount' | 'badgeName' | 'badgeConverted'>) {
  if (row.badgeConverted && row.badgeName) return row.pointsAmount + ' 挂号费（勋章折算）'
  return row.badgeName || (row.pointsAmount > 0 ? row.pointsAmount + ' 挂号费' : '已领取奖品')
}
const fmt = (v: string) => new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' }).format(new Date(v))
const busyMessage='活动火爆，请稍后再试'
class PacketBusyError extends Error { constructor(){super(busyMessage);this.name='PacketBusyError'} }
async function post(body: Record<string, unknown>, signal?: AbortSignal) {
  let result:Response
  try {result=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal})}
  catch {throw new PacketBusyError()}
  if(result.status===429||result.status>=500)throw new PacketBusyError()
  const data=await result.json().catch(()=>null)
  if(!result.ok)throw new Error(data?.message||'红包暂不可用')
  if(!data)throw new PacketBusyError()
  return data
}

export default function PacketClient({ viewerScope = '' }: { viewerScope?: string }) {
  const [password, setPassword] = useState('')
  const [packet, setPacket] = useState<Packet | null>(null)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<Receipt[] | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyReceiptId, setHistoryReceiptId] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState('')
  const [historyBusy, setHistoryBusy] = useState(false)
  const historyPending = useRef(false)
  const historyTrigger = useRef<HTMLButtonElement>(null)
  const historyHeading = useRef<HTMLHeadingElement>(null)
  const historyNote = useRef<HTMLElement>(null)
  const historyScroll = useRef(0)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [details, setDetails] = useState<Details | null>(null)
  const [detailsBusy, setDetailsBusy] = useState(false)
  const [detailsError, setDetailsError] = useState('')
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const detailTrigger = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  const detailsPending = useRef(false)
  const detailsRequest = useRef<AbortController | null>(null)
  const [closingLayer, setClosingLayer] = useState(false)
  const closingLayerPending = useRef(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const backdropPress = useRef<{ id: number; x: number; y: number } | null>(null)
  const backdropReleased = useRef(false)
  const layerOpen = detailsOpen || historyOpen
  const detailsGeneration = useRef(0)
  const unsent = useRef(new Map<string, string>())
  const nextReceipt = useRef<string | null>(null)

  useEffect(() => {
    if (detailsOpen) detailHeading.current?.focus({ preventScroll: true })
  }, [detailsOpen])

  useEffect(() => {
    if (historyOpen && !detailsOpen) {
      if (historyNote.current) historyNote.current.scrollTop = historyScroll.current
      historyHeading.current?.focus({ preventScroll: true })
    }
  }, [historyOpen, detailsOpen])

  useEffect(() => {
    if (!layerOpen) return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      dismissLayer()
    }
    document.addEventListener('keydown', onEscape, true)
    return () => document.removeEventListener('keydown', onEscape, true)
  })

  useEffect(() => () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current)
  }, [])

  function dismissLayer() {
    if (!layerOpen || closingLayerPending.current) return
    closingLayerPending.current = true
    const finish = () => {
      if (detailsOpen) closeDetails()
      else {
        if (historyNote.current) historyScroll.current = historyNote.current.scrollTop
        setHistoryOpen(false)
        requestAnimationFrame(() => historyTrigger.current?.focus({ preventScroll: true }))
      }
      setClosingLayer(false)
      closingLayerPending.current = false
      closeTimer.current = null
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) finish()
    else {
      setClosingLayer(true)
      closeTimer.current = setTimeout(finish, 180)
    }
  }

  async function loadDetails(page: string | number | null = null, olderReceipt = historyReceiptId) {
    if (detailsPending.current) return
    const generation = ++detailsGeneration.current
    const request = new AbortController()
    detailsRequest.current = request
    detailsPending.current = true; setDetailsBusy(true); setDetailsError('')
    try {
      const next: Details = olderReceipt
        ? await fetch(endpoint + '?' + new URLSearchParams({ receiptId: olderReceipt, ...(typeof page === 'string' ? { cursor: page } : {}) }), { cache: 'no-store', signal: request.signal }).then(async response => {
          const result = await response.json()
          if (!response.ok) throw new Error(result.message || '领取详情暂不可用')
          return result
        })
        : await post(typeof page==='number' ? {action:'DETAILS',password,packetId:packet?.id,before:page} : {action:'DETAILS',password,packetId:packet?.id,order:'PERSONAL',cursor:page}, request.signal)
      if (generation !== detailsGeneration.current) return
      setDetails(previous => page !== null && previous ? { ...next, luckySlot: next.luckySlot ?? previous.luckySlot, luckyWinner: next.luckyWinner ?? previous.luckyWinner, records: [...previous.records, ...next.records.filter(row=>!previous.records.some(item=>item.slot===row.slot))] } : next)
      if (!olderReceipt) setPacket(previous => previous ? { ...previous, status: next.status, recipients: next.recipients, remaining: next.remaining } : null)
    } catch (caught) {
      if (generation === detailsGeneration.current) setDetailsError(caught instanceof Error ? caught.message : '领取详情暂不可用')
    } finally {
      if (generation === detailsGeneration.current) {
        detailsRequest.current = null
        detailsPending.current = false
        setDetailsBusy(false)
      }
    }
  }

  function showDetails() {
    setDetailsOpen(true)
    setHistoryReceiptId(null)
    if (packet && !details) void loadDetails(null, null)
  }

  async function showHistory() {
    if (detailsOpen && !historyOpen) closeDetails()
    setHistoryOpen(true)
    if (history || historyPending.current) return
    historyPending.current = true
    setHistoryBusy(true)
    setHistoryError('')
    try {
      const response = await fetch(endpoint, { cache: 'no-store' })
      if (!response.ok) throw new Error('暂时无法读取领取记录')
      setHistory((await response.json()).records || [])
    } catch {
      setHistoryError('暂时无法读取领取记录')
    } finally { historyPending.current = false; setHistoryBusy(false) }
  }

  function reopenReceipt(id: string) {
    if (detailsPending.current) return
    if (historyNote.current) historyScroll.current = historyNote.current.scrollTop
    setHistoryReceiptId(id)
    setDetails(null)
    setDetailsOpen(true)
    void loadDetails(null, id)
  }

  function closeDetails() {
    detailsGeneration.current++
    detailsRequest.current?.abort()
    detailsRequest.current = null
    detailsPending.current = false
    setDetailsBusy(false)
    setDetailsOpen(false)
    if (historyReceiptId) {
      setDetails(null)
      setHistoryReceiptId(null)
      return
    }
    requestAnimationFrame(() => detailTrigger.current?.focus({ preventScroll: true }))
  }

  async function checkReceipt(currentPacket: Packet, identity: { requestKey: string } | { id: string }) {
    const params = new URLSearchParams('id' in identity ? { proofId: identity.id } : { packetId: currentPacket.id, requestKey: identity.requestKey })
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6000)
    try {
      const response = await fetch(endpoint + '?' + params, {cache:'no-store',signal:controller.signal})
      if (!response.ok) throw new PacketBusyError()
      const data: unknown = await response.json()
      if (isConfirmedReceipt(data, currentPacket.id, identity)) return data
      if (data && typeof data === 'object' && 'state' in data && data.state === 'UNKNOWN') return null
      throw new PacketBusyError()
    } finally { clearTimeout(timer) }
  }

  async function checkDurableReceipt(packetId: string, previousReceiptId?: string) {
    const params = new URLSearchParams({attemptPacketId:packetId,viewerScope})
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6000)
    try {
      const response = await fetch(endpoint+'?'+params,{cache:'no-store',signal:controller.signal})
      if (!response.ok) throw new PacketBusyError()
      const data=await response.json()
      if (data?.packetId !== packetId) throw new PacketBusyError()
      if (data.state === 'PENDING' || data.state === 'NONE') return null
      if (typeof data.requestKey !== 'string' || !isConfirmedReceipt(data,packetId,{requestKey:data.requestKey})) throw new PacketBusyError()
      return previousReceiptId === data.id ? null : data
    } finally { clearTimeout(timer) }
  }

  async function openPacket() {
    if (pending.current) return
    pending.current = true
    setBusy(true); setChecking(false); setError('')
    let currentPacket = packet
    try {
      if (!currentPacket) {
        currentPacket = await post({ action: 'LOOKUP', password }) as Packet
        if (typeof currentPacket.id !== 'string' || typeof currentPacket.status !== 'string' ||
            !Number.isSafeInteger(currentPacket.perUser) || !Array.isArray(currentPacket.mine)) throw new PacketBusyError()
        setPacket(currentPacket); setReceipt(null); setDetails(null)
      }
      const found = currentPacket
      const key = 'redemption:packet:v1:' + viewerScope + ':' + found.id
      const nextKey = key + ':next'
      const durable = found.attemptProtocol === 1
      let previousReceiptId = nextReceipt.current ?? undefined
      if (durable && !previousReceiptId) try { previousReceiptId = localStorage.getItem(nextKey) ?? undefined } catch {}
      if (durable && !previousReceiptId) try { previousReceiptId = sessionStorage.getItem(nextKey) ?? undefined } catch {}
      let requestKey = unsent.current.get(key)
      if (!requestKey) try { requestKey = localStorage.getItem(key) || undefined } catch {}
      if (!requestKey) try { requestKey = sessionStorage.getItem(key) || undefined } catch {}
      if (requestKey && !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestKey)) requestKey = undefined
      const show = (data: Receipt, clearPending = false) => {
        if (clearPending) {
          unsent.current.delete(key)
          try { if (localStorage.getItem(key) === requestKey) localStorage.removeItem(key) } catch {}
          try { if (sessionStorage.getItem(key) === requestKey) sessionStorage.removeItem(key) } catch {}
          if (durable) {
            nextReceipt.current = null
            try { if (localStorage.getItem(nextKey) === previousReceiptId) localStorage.removeItem(nextKey) } catch {}
            try { if (sessionStorage.getItem(nextKey) === previousReceiptId) sessionStorage.removeItem(nextKey) } catch {}
          }
        }
        setPacket({ ...found, status: data.packetStatus ?? (data.remaining === 0 ? 'SOLD_OUT' : found.status), remaining: data.remaining ?? found.remaining,
          recipients: data.recipients ?? found.recipients, mine: [data, ...found.mine.filter(item => item.id !== data.id)] })
        setReceipt(data); setDetails(null); setHistory(null)
      }
      if (durable || requestKey) {
        setChecking(true)
        const existing = durable ? await checkDurableReceipt(found.id,previousReceiptId) : await checkReceipt(found, { requestKey:requestKey! })
        if (existing) { show(existing,true); return }
        // This is an explicit repeat click. An unknown read never authorizes a
        // different key; the first POST might still be committing.
      }
      if (found.status !== 'ACTIVE' || found.mine.length >= found.perUser) {
        if (requestKey) { setError(unconfirmedMessage); return }
        const previous = found.mine[0]
        if (previous && typeof previous.id === 'string') {
          setChecking(true)
          const verified = await checkReceipt(found, { id:previous.id })
          if (verified) show(verified)
          else setError(unconfirmedMessage)
        }
        return
      }
      requestKey ??= newRequestKey()
      unsent.current.set(key, requestKey)
      let stored = false
      try { localStorage.setItem(key, requestKey); stored = true } catch {}
      try { sessionStorage.setItem(key, requestKey); stored = true } catch {}
      if (durable && previousReceiptId) {
        try { localStorage.setItem(nextKey,previousReceiptId) } catch {}
        try { sessionStorage.setItem(nextKey,previousReceiptId) } catch {}
      }
      if (!stored && !durable) {
        setError('当前浏览器无法保存领取进度，请允许网页存储后重试。')
        return
      }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 11000)
      try {
        const data: unknown = await post({ action:'CLAIM',password,requestKey,packetId:found.id,
          receiptProtocol:durable ? 2 : 1,viewerScope,...(durable && previousReceiptId ? {previousReceiptId} : {}) }, controller.signal)
        const result = data as {intentKey?: unknown; requestKey?: unknown} | null
        const replyKey = durable && result?.intentKey === requestKey && typeof result.requestKey === 'string' ? result.requestKey : requestKey
        if (isConfirmedReceipt(data,found.id,{requestKey:replyKey}) && (!durable || (result?.intentKey === requestKey && data.id !== previousReceiptId))) {
          show(data,true)
          return
        }
        setError(unconfirmedMessage)
      } catch (caught) {
        setError(caught instanceof Error && !(caught instanceof PacketBusyError) ? caught.message : unconfirmedMessage)
      } finally { clearTimeout(timer) }
      setChecking(true)
      try {
        const recovered = durable ? await checkDurableReceipt(found.id,previousReceiptId) : await checkReceipt(found,{requestKey})
        if (recovered) { setError(''); show(recovered,true) }
      } catch { /* Keep the original request key and neutral status for the next click. */ }
    } catch (caught) {
      setError(caught instanceof Error && !(caught instanceof PacketBusyError) ? caught.message : currentPacket ? unconfirmedMessage : busyMessage)
    } finally { pending.current = false; setChecking(false); setBusy(false) }
  }

  const canClaim = !!packet && packet.status === 'ACTIVE' && packet.mine.length < packet.perUser
  const outcome = receipt
  const cardVisible = Boolean(outcome || detailsOpen || historyOpen)
  // History details are part of the same overlay, not a different packet scene.
  const currentTheme = packet?.theme ?? 'VERMILION'
  return <main className={styles.screen} data-theme={currentTheme}>
    {layerOpen ? <button type="button" tabIndex={-1} aria-hidden="true" className={styles.layerBackdrop}
      onPointerDown={event => {
        backdropReleased.current = false
        backdropPress.current = event.isPrimary && event.button === 0 ? {id:event.pointerId,x:event.clientX,y:event.clientY} : null
      }}
      onPointerMove={event => {
        const press = backdropPress.current
        if (press && Math.hypot(press.x-event.clientX,press.y-event.clientY) > 8) backdropPress.current = null
      }}
      onPointerCancel={() => { backdropPress.current = null; backdropReleased.current = false }}
      onPointerLeave={() => { backdropPress.current = null }}
      onPointerUp={event => {
        const press = backdropPress.current
        backdropReleased.current = Boolean(press && press.id === event.pointerId &&
          Math.hypot(press.x-event.clientX,press.y-event.clientY) <= 8)
        backdropPress.current = null
      }}
      onClick={event => {
        event.stopPropagation()
        if (backdropReleased.current && event.detail !== 0) dismissLayer()
        backdropReleased.current = false
      }}
    /> : null}
    <h1 className={styles.srOnly}>口令红包</h1>
    <button type="button" aria-label="返回上一页" className={styles.pageBack} data-packet-nav disabled={layerOpen} onClick={() => {
      // A fresh tab may count about:blank as history. A real referrer or
      // a client-side route change distinguishes in-site navigation.
      const documentEntry = window.performance.getEntriesByType('navigation')[0]
      const arrivedViaClientRoute = documentEntry && new URL(documentEntry.name).pathname !== window.location.pathname
      if (window.history.length > 1 && (document.referrer || arrivedViaClientRoute)) window.history.back()
      else window.location.assign('/material-redemptions/redeem')
    }}><svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d="m14.5 5.5-6.5 6.5 6.5 6.5"/></svg></button>
    {!historyOpen ? <button type="button" ref={historyTrigger} className={styles.historyLink} data-packet-nav disabled={layerOpen} onClick={() => void showHistory()}>领取记录</button> : null}
    <div className={styles.stage} data-card-visible={cardVisible}>
      <div className={styles.fireworks} aria-hidden="true" />
      <section className={styles.envelope} data-theme={currentTheme} data-open={cardVisible} data-pressing={busy && !outcome} data-details={detailsOpen}
        aria-label={packet?.name || '新年红包'}>
        <div className={styles.pocket} aria-hidden="true"/><div className={styles.lining} aria-hidden="true"/><div className={styles.flap} aria-hidden="true"><span /><span /></div>
        <div className={styles.foil} aria-hidden="true"/><div className={styles.confetti} aria-hidden="true"/>
        {!cardVisible ? <div className={styles.contents}>
          {packet?.coverUrl
            // eslint-disable-next-line @next/next/no-img-element
            ? <img className={styles.cover} src={packet.coverUrl} width={72} height={72} alt="" referrerPolicy="no-referrer" />
            : <div className={styles.fortune} aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.2"><path d="M12 2.5c2.3 5.6 4.1 7.4 9.5 9.5-5.4 2.1-7.2 3.9-9.5 9.5-2.3-5.6-4.1-7.4-9.5-9.5 5.4-2.1 7.2-3.9 9.5-9.5Z"/><circle cx="12" cy="12" r="1.8"/></svg></div>}
          {packet ? <p className={styles.blessing}>{packet.blessing || '新年快乐，好运相随'}</p> : null}
          {packet && !canClaim ? <p className={styles.result}>{closedStatus[packet.status] ?? '领取结果待确认'}</p> : null}
          {!packet ? <form className={styles.form} onSubmit={event => { event.preventDefault(); void openPacket() }}>
            <label className={styles.srOnly} htmlFor="packet-password">红包口令</label>
            <input id="packet-password" placeholder="输入口令" value={password} maxLength={100} required onChange={event => setPassword(event.target.value)} autoComplete="off"/>
            <button className={styles.open} disabled={busy}>{busy ? '…' : '开'}</button>
          </form> : canClaim ? <button type="button" className={styles.open} onClick={() => void openPacket()} disabled={busy}>{busy ? '…' : '开'}</button> : null}
          {checking ? <span className={styles.queueStatus} role="status">正在确认领取结果…</span> : packet && canClaim && busy ? <span className={styles.queueStatus} role="status">排队中，请勿重复点击</span> : null}
          {packet && !canClaim && error === unconfirmedMessage ? <button type="button" disabled={busy} onClick={() => void openPacket()}>核对领取结果</button> : null}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          {packet && !canClaim ? <div className={styles.actions}>
            <button type="button" ref={detailTrigger} className={styles.detailsButton} aria-expanded={false} onClick={showDetails}>查看详情</button>
          </div> : null}
        </div> : null}
      </section>
      {cardVisible ? <div className={styles.cardExit} data-modal={layerOpen} data-closing={closingLayer} inert={closingLayer}>
          <div className={styles.withdrawnCard} data-packet-card>
            {historyOpen && !detailsOpen ? <section className={styles.note} ref={historyNote} role="dialog" aria-modal="true" aria-labelledby="packet-history-title">
              <div className={styles.noteHead}><button type="button" aria-label="返回红包" onClick={dismissLayer}>‹</button><h2 id="packet-history-title" ref={historyHeading} tabIndex={-1}>领取记录</h2></div>
              {historyBusy ? <p role="status">正在读取…</p> : historyError ? <p role="alert">{historyError} <button type="button" onClick={() => void showHistory()}>重试</button></p> : history?.length ? <ul className={styles.historyList}>{history.map(row => <li key={row.id}><button type="button" onClick={() => reopenReceipt(row.id)}><span><b>{row.packet?.name || '口令红包'}</b><time dateTime={row.createdAt}>{fmt(row.createdAt)}</time></span><span>查看详情 <span aria-hidden="true">›</span></span></button></li>)}</ul> : <p className={styles.meta}>还没有领取记录。</p>}
            </section> : !detailsOpen && outcome ? <div className={styles.receiptFace}>
              <p className={styles.receiptKicker}>红包已领取</p>
              {packet?.blessing ? <p className={styles.paperBlessing}>{packet.blessing}</p> : null}
              <div role="status" className={styles.result}>{rewardText(outcome)}</div>
              {error ? <p className={styles.error} role="alert">{error}</p> : null}
              <div className={styles.actions}>
                <button type="button" ref={detailTrigger} className={styles.detailsButton} aria-expanded={false} onClick={showDetails}>查看详情</button>
                {canClaim ? <button type="button" className={styles.openAgain} onClick={() => { if(packet?.attemptProtocol === 1) nextReceipt.current = outcome.id; setReceipt(null) }}>再开一个</button> : null}
              </div>
            </div> : <section id="packet-details" className={styles.note} role="dialog" aria-modal="true" aria-labelledby="packet-details-title">
      <div className={styles.noteHead}><button type="button" onClick={dismissLayer} aria-label={historyReceiptId ? '返回领取记录' : '返回红包'}>‹</button><h2 id="packet-details-title" ref={detailHeading} tabIndex={-1}>领取详情</h2></div>
      {detailsError ? <p role="alert">{detailsError} <button type="button" onClick={() => void loadDetails(details?.nextCursor ?? details?.nextBefore ?? null)}>重试</button></p> : null}
      {details ? <>
        <p className={styles.meta}>{details.name} · 已领取 {details.recipients} 人{details.remaining === null ? '' : ' · 剩余 ' + details.remaining + ' 份'}</p>
        {details.endsAt ? <p className={styles.meta}>{fmt(details.startsAt)} 至 {fmt(details.endsAt)}</p> : null}
        {details.blessing ? <p className={styles.paperBlessing}>{details.blessing}</p> : null}
        {details.description ? <p>{details.description}</p> : null}
        {details.luckyWinner && !details.records.some(row=>row.slot===details.luckySlot) && details.nextCursor===undefined ? <p className={styles.lucky}><span><Crown />手气王</span><span>{details.luckyWinner.nickname} · {claimLabel(details.luckyWinner)}</span></p> : null}
        {!details.showClaims ? <p>此红包未公开领取名单。</p> : <ol className={styles.claims}>
          {details.records.map(row => <li key={row.slot}>
            <span><b>{row.nickname}{row.isSelf ? '（我）' : ''}</b><time>{fmt(row.createdAt)}</time></span>
            <span><b>{claimLabel(row)}</b>{details.luckySlot === row.slot ? <small><Crown />手气王</small> : null}</span>
          </li>)}
        </ol>}
        {(details.nextCursor ?? details.nextBefore) != null ? <button type="button" disabled={detailsBusy} onClick={() => void loadDetails(details.nextCursor ?? details.nextBefore)}>加载更多</button> : null}
      </> : null}
      {detailsBusy ? <p role="status">正在读取…</p> : null}
            </section>}
          </div>
        </div> : null}
      {packet && !detailsOpen && !historyOpen && (!canClaim || outcome) ? <button type="button" className={styles.swap} disabled={detailsBusy} onClick={() => { nextReceipt.current = null; setPacket(null); setReceipt(null); setPassword(''); setError(''); setDetails(null) }}>换个口令</button> : null}
    </div>
  </main>
}
