'use client'
import { useEffect, useRef, useState } from 'react'
import styles from './packet.module.css'

type Reward = { pointsAmount?: number; badgeName?: string; badgeAlreadyOwned?: boolean; badgeConverted?: boolean; frameAlreadyOwned?: boolean; code?: string; quantity?: number; avatarFrame?: { name: string } }
type Receipt = { id: string; reward?: Reward; rewardSnapshot?: Reward; pointsAmount: number; createdAt: string; packet?: { name: string } }
type Packet = { id: string; name: string; description?: string; coverUrl?: string; theme: string; blessing?: string; status: string; startsAt: string; endsAt: string; remaining: number | null; recipients: number; perUser: number; mine: Receipt[] }
type Claim = { slot: number; nickname: string; isSelf?: boolean; isFriend?: boolean; createdAt: string; pointsAmount: number; badgeName?: string | null; badgeConverted?: boolean }
type Details = Omit<Packet, 'mine'> & { showClaims: boolean; records: Claim[]; nextBefore: number | null; nextCursor?: string | null; luckySlot: number | null; luckyWinner: { nickname: string; pointsAmount: number; badgeName?: string | null; badgeConverted?: boolean } | null }
const endpoint = '/api/redemption-codes/packets'
const closedStatus: Record<string, string> = { SCHEDULED: '尚未开始', SOLD_OUT: '已抢光', ENDED: '已结束', CANCELLED: '已取消' }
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
async function post(body: Record<string, unknown>) {
  let result:Response
  try {result=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})}
  catch {throw new PacketBusyError()}
  if(result.status===429||result.status>=500)throw new PacketBusyError()
  const data=await result.json().catch(()=>null)
  if(!result.ok)throw new Error(data?.message||'红包暂不可用')
  if(!data)throw new PacketBusyError()
  return data
}

export default function PacketClient() {
  const [password, setPassword] = useState('')
  const [packet, setPacket] = useState<Packet | null>(null)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<Receipt[] | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [details, setDetails] = useState<Details | null>(null)
  const [detailsBusy, setDetailsBusy] = useState(false)
  const [detailsError, setDetailsError] = useState('')
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const detailTrigger = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  const detailsPending = useRef(false)
  const unsent = useRef(new Map<string, string>())

  useEffect(() => {
    if (detailsOpen) detailHeading.current?.focus({ preventScroll: true })
  }, [detailsOpen])

  async function loadDetails(page: string | number | null = null) {
    if (detailsPending.current) return
    detailsPending.current = true; setDetailsBusy(true); setDetailsError('')
    try {
      const next: Details = await post(typeof page==='number' ? {action:'DETAILS',password,before:page} : {action:'DETAILS',password,order:'PERSONAL',cursor:page})
      setDetails(previous => page !== null && previous ? { ...next, luckySlot: next.luckySlot ?? previous.luckySlot, luckyWinner: next.luckyWinner ?? previous.luckyWinner, records: [...previous.records, ...next.records.filter(row=>!previous.records.some(item=>item.slot===row.slot))] } : next)
      setPacket(previous => previous ? { ...previous, status: next.status, recipients: next.recipients, remaining: next.remaining } : null)
    } catch (caught) {
      setDetailsError(caught instanceof Error ? caught.message : '领取详情暂不可用')
    } finally { detailsPending.current = false; setDetailsBusy(false) }
  }

  function showDetails() {
    setDetailsOpen(true)
    if (packet && !details) void loadDetails()
    if (history === null) void fetch(endpoint, { cache: 'no-store' })
      .then(async response => { if (response.ok) setHistory((await response.json()).records || []) }).catch(() => {})
  }

  function closeDetails() {
    setDetailsOpen(false)
    requestAnimationFrame(() => detailTrigger.current?.focus({ preventScroll: true }))
  }

  async function send(action: 'LOOKUP' | 'CLAIM') {
    if (pending.current) return
    const key = packet ? 'redemption:packet:' + packet.id : null
    let requestKey: string | undefined
    if (action === 'CLAIM' && key) {
      requestKey = unsent.current.get(key)
      if (!requestKey) try { requestKey = sessionStorage.getItem(key) || undefined } catch {}
      requestKey ??= newRequestKey()
      unsent.current.set(key, requestKey)
      try { sessionStorage.setItem(key, requestKey) } catch {}
    }
    pending.current = true; setBusy(true); setError('')
    try {
      const data = await post({ action, password, requestKey })
      if (action === 'LOOKUP') { setPacket(data); setReceipt(null); setDetails(null) }
      else {
        if (key) { unsent.current.delete(key); try { sessionStorage.removeItem(key) } catch {} }
        setPacket(previous => previous ? { ...previous, status: data.packetStatus ?? (data.remaining === 0 ? 'SOLD_OUT' : previous.status), remaining: data.remaining ?? previous.remaining, recipients: data.recipients ?? previous.recipients,
          mine: [data, ...previous.mine.filter(item => item.id !== data.id)] } : null)
        setReceipt(data); setDetails(null); setHistory(null)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : busyMessage)
      if (action === 'CLAIM' && !(caught instanceof PacketBusyError)) {
        try {
          const next: Packet = await post({ action: 'LOOKUP', password })
          setPacket(next)
          if (next.status === 'SOLD_OUT') setError('')
        } catch {}
      }
    } finally { pending.current = false; setBusy(false) }
  }

  const canClaim = !!packet && packet.status === 'ACTIVE' && packet.mine.length < packet.perUser
  const outcome = receipt || (!canClaim && packet?.mine[0])
  const cardVisible = Boolean(outcome || detailsOpen)
  return <main className={styles.screen}>
    <h1 className={styles.srOnly}>口令红包</h1>
    <div className={styles.stage} data-card-visible={cardVisible}>
      <div className={styles.fireworks} aria-hidden="true" />
      <section className={styles.envelope} data-theme={packet?.theme ?? 'RED'} data-open={cardVisible} data-pressing={busy && !outcome} data-details={detailsOpen}
        aria-label={packet?.name || '新年红包'}>
        <div className={styles.pocket} aria-hidden="true"/><div className={styles.lining} aria-hidden="true"/><div className={styles.flap} aria-hidden="true"><span /><span /></div>
        <div className={styles.foil} aria-hidden="true"/><div className={styles.confetti} aria-hidden="true"/>
        {!cardVisible ? <div className={styles.contents}>
          {packet?.coverUrl
            // eslint-disable-next-line @next/next/no-img-element
            ? <img className={styles.cover} src={packet.coverUrl} width={72} height={72} alt="" referrerPolicy="no-referrer" />
            : <div className={styles.fortune} aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.2"><path d="M12 2.5c2.3 5.6 4.1 7.4 9.5 9.5-5.4 2.1-7.2 3.9-9.5 9.5-2.3-5.6-4.1-7.4-9.5-9.5 5.4-2.1 7.2-3.9 9.5-9.5Z"/><circle cx="12" cy="12" r="1.8"/></svg></div>}
          {packet ? <p className={styles.blessing}>{packet.blessing || '新年快乐，好运相随'}</p> : null}
          {packet && !canClaim ? <p className={styles.result}>{closedStatus[packet.status] ?? '已领取'}</p> : null}
          {!packet ? <form className={styles.form} onSubmit={event => { event.preventDefault(); void send('LOOKUP') }}>
            <label className={styles.srOnly} htmlFor="packet-password">红包口令</label>
            <input id="packet-password" placeholder="输入口令" value={password} maxLength={100} required onChange={event => setPassword(event.target.value)} autoComplete="off"/>
            <button className={styles.open} disabled={busy}>{busy ? '…' : '开'}</button>
          </form> : canClaim ? <button type="button" className={styles.open} onClick={() => void send('CLAIM')} disabled={busy}>{busy ? '…' : '开'}</button> : null}
          {packet && canClaim && busy ? <span className={styles.queueStatus} role="status">排队中，请勿重复点击</span> : null}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          {packet && !canClaim ? <div className={styles.actions}>
            <button type="button" ref={detailTrigger} className={styles.detailsButton} aria-expanded={false} onClick={showDetails}>查看详情</button>
          </div> : null}
        </div> : null}
      </section>
      {cardVisible ? <div className={styles.cardExit}>
          <div className={styles.withdrawnCard}>
            {!detailsOpen && outcome ? <div className={styles.receiptFace}>
              <p className={styles.receiptKicker}>红包已领取</p>
              <div role="status" className={styles.result}>{rewardText(outcome)}</div>
              {error ? <p className={styles.error} role="alert">{error}</p> : null}
              <div className={styles.actions}>
                <button type="button" ref={detailTrigger} className={styles.detailsButton} aria-expanded={false} onClick={showDetails}>查看详情</button>
                {canClaim ? <button type="button" className={styles.openAgain} onClick={() => setReceipt(null)}>再开一个</button> : null}
              </div>
            </div> : <section id="packet-details" className={styles.note} aria-labelledby="packet-details-title">
      <div className={styles.noteHead}><button type="button" onClick={closeDetails} aria-label="返回红包">‹</button><h2 id="packet-details-title" ref={detailHeading} tabIndex={-1}>领取详情</h2></div>
      {detailsError ? <p role="alert">{detailsError} <button type="button" onClick={() => void loadDetails(details?.nextCursor ?? details?.nextBefore ?? null)}>重试</button></p> : null}
      {details ? <>
        <p className={styles.meta}>{details.name} · 已领取 {details.recipients} 人{details.remaining === null ? '' : ' · 剩余 ' + details.remaining + ' 份'}</p>
        <p className={styles.meta}>{fmt(details.startsAt)} 至 {fmt(details.endsAt)}</p>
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
      {!!history?.length ? <details className={styles.mine}><summary>我的红包记录</summary><ul>{history.map(row => <li key={row.id}>{row.packet?.name} · {rewardText(row)}</li>)}</ul></details> : null}
            </section>}
          </div>
        </div> : null}
      {packet && !detailsOpen && (!canClaim || outcome) ? <button type="button" className={styles.swap} disabled={detailsBusy} onClick={() => { setPacket(null); setReceipt(null); setPassword(''); setError(''); setDetails(null) }}>换个口令</button> : null}
    </div>
  </main>
}
