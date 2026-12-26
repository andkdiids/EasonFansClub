'use client'
import { usePopupBlocker } from '@/components/PopupPriority'
import { useEffect, useRef, useState } from 'react'
import styles from './packet.module.css'

type Reward = { type?: string; pointsAmount?: number; badgeName?: string; badgeAlreadyOwned?: boolean; badgeConverted?: boolean; frameAlreadyOwned?: boolean; code?: string; quantity?: number; avatarFrame?: { name: string } }
type Receipt = { id: string; packetId?: string; requestKey?: string; status?: string; state?: string; reward?: Reward; rewardSnapshot?: Reward; pointsAmount: number; createdAt: string; packet?: { name: string } }
type Packet = { id: string; ordinaryReceipt?: boolean; rewardMode?: string; claimPaused?: boolean; name: string; description?: string; coverUrl?: string; theme: string; blessing?: string; status: string; startsAt: string; endsAt: string | null; remaining: number | null; recipients: number; perUser: number; mine: Receipt[] }
type Claim = { slot: number; nickname: string; isLucky?: boolean; reward?: Reward; isSelf?: boolean; isFriend?: boolean; createdAt: string; pointsAmount: number; badgeName?: string | null; badgeConverted?: boolean }
type Details = Omit<Packet, 'mine'> & { showClaims: boolean; records: Claim[]; nextBefore: number | null; nextCursor?: string | null; luckySlot: number | null; luckyWinner: { nickname: string; pointsAmount: number; badgeName?: string | null; badgeConverted?: boolean } | null }
type CombinedBonus =
  | { kind: 'BADGE' | 'AVATAR_FRAME'; id: string; name: string; imageUrl: string | null; status: 'GRANTED' | 'ALREADY_OWNED' | 'ALREADY_REDEEMED' }
  | { kind: 'SHUN_ITEM'; code: string; name: string; quantity: number; status: 'GRANTED' }
type CombinedReward = { type: 'COMBINED_V1'; groupName: string; lucky: boolean; pointsAmount: number; bonuses: CombinedBonus[] }

const combinedMode = 'COMBINED_V1'
const ordinaryProtocol = 'ORDINARY_POINTS_RECEIPT_V1'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
function confirmedOrdinaryReceipt(row: Receipt|undefined, packetId:string, requestKey?:string) {
  const reward=row?.reward
  return row?.state==='CONFIRMED' && row.status==='GRANTED' && row.packetId===packetId && uuid.test(row.id)
    && typeof row.requestKey==='string' && uuid.test(row.requestKey) && (!requestKey || row.requestKey===requestKey)
    && typeof row.createdAt==='string' && Number.isFinite(Date.parse(row.createdAt))
    && Number.isSafeInteger(row.pointsAmount) && row.pointsAmount>0 && reward?.type==='POINTS'
    && reward.pointsAmount===row.pointsAmount
}

const confirmMessage = '正在确认领取结果，请稍后再试。'

function isCombinedBonus(value: unknown): value is CombinedBonus {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const b = value as Record<string, unknown>
  if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 200) return false
  if (b.kind === 'SHUN_ITEM') {
    return b.status === 'GRANTED' && typeof b.code === 'string' && Boolean(b.code)
      && typeof b.quantity === 'number' && Number.isSafeInteger(b.quantity) && b.quantity > 0 && b.quantity <= 20
  }
  return (b.kind === 'BADGE' || b.kind === 'AVATAR_FRAME') && typeof b.id === 'string' && Boolean(b.id)
    && (b.imageUrl === null || typeof b.imageUrl === 'string')
    && (b.status === 'GRANTED' || b.status === 'ALREADY_OWNED' || b.status === 'ALREADY_REDEEMED')
}

function combinedReward(value: unknown, amount: number): CombinedReward | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const reward = value as Record<string, unknown>
  if (reward.type !== combinedMode || !Number.isSafeInteger(amount) || amount < 0 || reward.pointsAmount !== amount
    || typeof reward.groupName !== 'string' || !reward.groupName.trim() || reward.groupName.length > 120
    || typeof reward.lucky !== 'boolean' || !Array.isArray(reward.bonuses) || !reward.bonuses.every(isCombinedBonus)
    || (!amount && !reward.bonuses.length)) return null
  return { type: combinedMode, groupName: reward.groupName, lucky: reward.lucky, pointsAmount: amount, bonuses: reward.bonuses }
}

function confirmedCombinedReceipt(row: Receipt | undefined) {
  return row?.status === 'GRANTED' && (row.state === undefined || row.state === 'CONFIRMED')
    && typeof row.id === 'string' && Boolean(row.id) && typeof row.createdAt === 'string' && Number.isFinite(Date.parse(row.createdAt))
    ? combinedReward(row.reward ?? row.rewardSnapshot, row.pointsAmount) : null
}

function confirmedCombinedReceiptForPacket(row: Receipt | undefined, packetId: string) {
  return row?.packetId === packetId ? confirmedCombinedReceipt(row) : null
}

function bonusText(bonus: CombinedBonus) {
  if (bonus.kind === 'SHUN_ITEM') return bonus.name + ' ×' + bonus.quantity
  const suffix = bonus.status === 'ALREADY_OWNED' ? '（已拥有，未重复发放）'
    : bonus.status === 'ALREADY_REDEEMED' ? '（已领取过，未重复发放）' : ''
  return bonus.name + suffix
}

function combinedRewardText(reward: CombinedReward) {
  return [reward.pointsAmount ? reward.pointsAmount + ' 挂号费' : '', ...reward.bonuses.map(bonusText)].filter(Boolean).join(' ＋ ')
}

function bonusImage(bonus: CombinedBonus) {
  if (bonus.kind === 'SHUN_ITEM' || bonus.status !== 'GRANTED' || !bonus.imageUrl) return null
  // Accept a same-site absolute path or HTTPS image, not blob/data/script URLs.
  return /^(?:\/(?![\\/])|https:\/\/)/i.test(bonus.imageUrl) ? bonus.imageUrl : null
}

function CombinedReceiptContent({ reward }: { reward: CombinedReward }) {
  return <>
    {reward.pointsAmount ? <div>{reward.pointsAmount} 挂号费</div> : null}
    {reward.bonuses.map(bonus => {
      const image = bonusImage(bonus)
      return <div key={bonus.kind === 'SHUN_ITEM' ? bonus.kind + bonus.code : bonus.kind + bonus.id}>
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" width={24} height={24} className="mr-1 inline-block align-middle object-contain" referrerPolicy="no-referrer" />
        ) : null}
        <span>{bonusText(bonus)}</span>
      </div>
    })}
  </>
}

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
  if (r.status==='CONFIRMING') return confirmMessage
  const w = r.reward || r.rewardSnapshot || {}
  if (w.type === combinedMode) {
    const verified = confirmedCombinedReceipt(r)
    return verified ? combinedRewardText(verified) : confirmMessage
  }
  if (w.badgeConverted && w.badgeName) return r.pointsAmount + ' 挂号费（已拥有「' + w.badgeName + '」）'
  return [r.pointsAmount > 0 ? r.pointsAmount + ' 挂号费' : null, w.badgeName ? (w.badgeAlreadyOwned ? '已拥有：' : '') + w.badgeName : null,
    w.avatarFrame ? (w.frameAlreadyOwned ? '已拥有：' : '') + w.avatarFrame.name : null,
    w.code ? (shun[w.code] || w.code) + ' ×' + w.quantity : null].filter(Boolean).join(' · ') || '领取成功'
}
function Crown() {
  return <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="currentColor"><path d="m2 4 3.2 2.4L8 2.6l2.8 3.8L14 4l-1.3 7.4H3.3L2 4Zm1.8 8.7h8.4v1.2H3.8v-1.2Z"/></svg>
}
function claimLabel(row: Pick<Claim, 'pointsAmount' | 'badgeName' | 'badgeConverted' | 'reward'>) {
  if (row.reward?.type === combinedMode) {
    const reward = combinedReward(row.reward, row.pointsAmount)
    return reward ? combinedRewardText(reward) : '奖励信息暂不可用'
  }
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
  if (!data || typeof data !== "object" || Array.isArray(data) || data.ok === false)throw new PacketBusyError()
  return data
}

export default function PacketClient({viewerScope,viewerId}: {viewerScope?:string;viewerId?:string} = {}) {
  const viewerProtocol:Record<string,string> = viewerScope ? {protocol:ordinaryProtocol,viewerScope} : {}
  async function lookup(password:string) {
    const result=await post({action:'LOOKUP',password,...viewerProtocol})
    if(viewerScope && result.pilotReader!==ordinaryProtocol) throw new PacketBusyError()
    return result as Packet
  }

  const [password, setPassword] = useState('')
  const [packet, setPacket] = useState<Packet | null>(null)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [nextAfter,setNextAfter]=useState<string|null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<Receipt[] | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyReceiptId, setHistoryReceiptId] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState('')
  const [historyBusy, setHistoryBusy] = useState(false)
  const historyPending = useRef(false)
  const historyTrigger = useRef<HTMLButtonElement>(null)
  const historyHeading = useRef<HTMLHeadingElement>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [details, setDetails] = useState<Details | null>(null)
  const [detailsBusy, setDetailsBusy] = useState(false)
  usePopupBlocker(busy || historyOpen || detailsOpen || Boolean(password.trim()) || Boolean(receipt))
  const [detailsError, setDetailsError] = useState('')
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const detailTrigger = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  const detailsPending = useRef(false)
  const detailsRequest = useRef<AbortController | null>(null)
  const pointerBeganInCard = useRef(false)
  const detailsGeneration = useRef(0)
  const unsent = useRef(new Map<string, string>())

  useEffect(() => {
    if (detailsOpen) detailHeading.current?.focus({ preventScroll: true })
  }, [detailsOpen])

  useEffect(() => { if (historyOpen && !detailsOpen) historyHeading.current?.focus({ preventScroll: true }) }, [historyOpen, detailsOpen])

  async function loadDetails(page: string | number | null = null, olderReceipt = historyReceiptId) {
    if (detailsPending.current) return
    const generation = ++detailsGeneration.current
    const request = new AbortController()
    detailsRequest.current = request
    detailsPending.current = true; setDetailsBusy(true); setDetailsError('')
    try {
      const next: Details = olderReceipt
        ? await fetch(endpoint + '?' + new URLSearchParams({ ...viewerProtocol, receiptId: olderReceipt, ...(typeof page === 'string' ? { cursor: page } : {}) }), { cache: 'no-store', signal: request.signal }).then(async response => {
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
    // Each opening starts a new ranking snapshot; an earlier active view may not have a winner yet.
    setDetails(null)
    if (packet) void loadDetails(null, null)
  }

  async function showHistory() {
    if (detailsOpen && !historyOpen) closeDetails()
    setHistoryOpen(true)
    if (history || historyPending.current) return
    historyPending.current = true
    setHistoryBusy(true)
    setHistoryError('')
    try {
      const response = await fetch(viewerScope?endpoint+'?'+new URLSearchParams(viewerProtocol):endpoint, { cache: 'no-store' })
      if (!response.ok) throw new Error('暂时无法读取领取记录')
      const result=await response.json()
      if(viewerScope && result.pilotReader!==ordinaryProtocol) throw new Error('暂时无法读取领取记录')
      setHistory(result.records || [])
    } catch {
      setHistoryError('暂时无法读取领取记录')
    } finally { historyPending.current = false; setHistoryBusy(false) }
  }

  function reopenReceipt(id: string) {
    if (detailsPending.current) return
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

  function closeHistory() {
    setHistoryOpen(false)
    requestAnimationFrame(() => historyTrigger.current?.focus({ preventScroll: true }))
  }

  async function openPacket() {
    if (pending.current) return
    pending.current = true
    setBusy(true); setError('')
    let currentPacket = packet
    let combinedAttempt: { packetId:string; requestKey:string; key:string } | null = null
    let ordinaryAttempt: { packetId:string; requestKey:string; key:string } | null = null
    function clearOrdinaryKey(key:string, requestKey?:string) {
      unsent.current.delete(key)
      try { if(!requestKey || localStorage.getItem(key)===requestKey) localStorage.removeItem(key) } catch {}
      try { if(!requestKey || sessionStorage.getItem(key)===requestKey) sessionStorage.removeItem(key) } catch {}
    }
    function acceptOrdinary(found:Packet, data:Receipt & {packetStatus?:string;remaining?:number|null;recipients?:number}, key:string, requestKey?:string) {
      clearOrdinaryKey(key,requestKey)
      setPacket({...found, status:data.packetStatus??found.status, remaining:data.remaining??found.remaining, recipients:data.recipients??found.recipients, mine:[data]})
      setReceipt(data); setDetails(null); setHistory(null); setError('')
    }
    try {
      if (!currentPacket) {
        currentPacket = await lookup(password)
        setPacket(currentPacket); setReceipt(null); setDetails(null)
      }
      const combined = currentPacket.rewardMode === combinedMode
      if (combined && currentPacket.mine.length > 0 && !nextAfter) {
        const latest = currentPacket.mine[0]
        if (confirmedCombinedReceipt(latest)) setReceipt(latest)
        else setError(confirmMessage)
        return
      }
      if (currentPacket.ordinaryReceipt && currentPacket.mine.length > 0) {
        const latest=currentPacket.mine[0]
        const key='redemption:ordinary-packet:' + viewerScope + ':' + currentPacket.id
        if(confirmedOrdinaryReceipt(latest,currentPacket.id)) acceptOrdinary(currentPacket,latest,key)
        else setError(confirmMessage)
        return
      }
      if (currentPacket.mine[0]?.status === 'CONFIRMING') return
      if (currentPacket.status !== 'ACTIVE' || (combined && currentPacket.claimPaused) || currentPacket.mine.length >= currentPacket.perUser) {
        if (combined && currentPacket.mine.length && !currentPacket.mine.some(confirmedCombinedReceipt)) setError(confirmMessage)
        return
      }
      if(currentPacket.ordinaryReceipt) {
        const packetId=currentPacket.id
        const key='redemption:ordinary-packet:' + viewerScope + ':' + packetId
        let requestKey=unsent.current.get(key)
        if(!requestKey) try { requestKey=localStorage.getItem(key) || undefined } catch {}
        if(!requestKey) try { requestKey=sessionStorage.getItem(key) || undefined } catch {}
        if(requestKey && uuid.test(requestKey)) {
          // On a retry check the previous result first; only an explicit click
          // with the same original key can repeat the idempotent request.
          const old=await post({action:'ORDINARY_STATUS',password,packetId,requestKey,...viewerProtocol})
          if(confirmedOrdinaryReceipt(old.receipt,packetId,requestKey)) {
            acceptOrdinary(currentPacket,old.receipt,key,requestKey)
            return
          }
        } else requestKey=newRequestKey()
        unsent.current.set(key,requestKey)
        try { localStorage.setItem(key,requestKey) } catch {}
        try { sessionStorage.setItem(key,requestKey) } catch {}
        ordinaryAttempt={packetId,requestKey,key}
        const data=await post({action:'CLAIM',password,packetId,requestKey,...viewerProtocol})
        if(!confirmedOrdinaryReceipt(data,packetId,requestKey)) throw new PacketBusyError()
        acceptOrdinary(currentPacket,data,key,requestKey)
        return
      }
      const key = 'redemption:packet:v2:' + (viewerId?encodeURIComponent(viewerId):'unverified')+':'+currentPacket.id + (combined && nextAfter ? ':'+nextAfter : '')
      let requestKey = unsent.current.get(key)
      if (!requestKey&&viewerId) try { requestKey = sessionStorage.getItem(key) || undefined } catch {}
      requestKey ??= newRequestKey()
      unsent.current.set(key, requestKey)
      try { if(viewerId)sessionStorage.setItem(key, requestKey) } catch {}
      if (combined) combinedAttempt = {packetId:currentPacket.id,requestKey,key}
      const data = await post({ action: 'CLAIM', password, requestKey, packetId: currentPacket.id,
        ...(combined ? { protocol: 'COMBINED_RECEIPT_V1', ...(nextAfter?{previousReceiptId:nextAfter}:{}) } : {}) })
      if (combined ? !confirmedCombinedReceiptForPacket(data,currentPacket.id) : (data.packetId !== currentPacket.id || data.status !== "GRANTED" || typeof data.id !== "string" || !data.id || !Number.isSafeInteger(data.pointsAmount) || data.pointsAmount < 0 || !data.reward)) {
        throw new Error(confirmMessage)
      }
      unsent.current.delete(key)
      try { sessionStorage.removeItem(key) } catch {}
      const found = currentPacket
      setPacket({ ...found, status: data.packetStatus ?? (data.remaining === 0 ? 'SOLD_OUT' : found.status), remaining: data.remaining ?? found.remaining, recipients: data.recipients ?? found.recipients,
        mine: [data, ...found.mine.filter(item => item.id !== data.id)] })
      setReceipt(data); setNextAfter(null); setDetails(null); setHistory(null)
    } catch (caught) {
      if (ordinaryAttempt && currentPacket) {
        setError(confirmMessage)
        try {
          const {packetId,requestKey,key}=ordinaryAttempt
          const exact=await post({action:'ORDINARY_STATUS',password,packetId,requestKey,...viewerProtocol})
          if(confirmedOrdinaryReceipt(exact.receipt,packetId,requestKey)) {
            acceptOrdinary(currentPacket,exact.receipt,key,requestKey)
          } else if(!(caught instanceof PacketBusyError)) {
            // A different device may have won the only share allowed to this
            // account. Recover its proven owner receipt without another draw.
            const latest=await lookup(password)
            if(latest.id===packetId && latest.ordinaryReceipt) {
              setPacket(latest)
              if(confirmedOrdinaryReceipt(latest.mine[0],packetId)) acceptOrdinary(latest,latest.mine[0],key,requestKey)
              else if (!latest.mine.length) setError(caught instanceof Error ? caught.message : confirmMessage)
            }
          }
        } catch { /* Keep the original key on timeout or unreadable proof. */ }
        return
      }
      if (combinedAttempt && currentPacket) {
        setError(confirmMessage)
        try {
          const {packetId,requestKey,key}=combinedAttempt
          const result=await post({action:'COMBINED_STATUS',packetId,requestKey,password,protocol:'COMBINED_RECEIPT_V1'})
          const actual=result.receipt
          if (confirmedCombinedReceiptForPacket(actual,packetId)) {
            unsent.current.delete(key)
            try { sessionStorage.removeItem(key) } catch {}
            setPacket({...currentPacket,status:actual.packetStatus??currentPacket.status,remaining:actual.remaining??currentPacket.remaining,
              recipients:actual.recipients??currentPacket.recipients,mine:[actual,...currentPacket.mine.filter(row=>row.id!==actual.id)]})
            setReceipt(actual);setNextAfter(null);setDetails(null);setHistory(null);setError('')
          }
        } catch { /* Leave the original request key intact until ownership is confirmed. */ }
        return
      }
      setError(caught instanceof Error ? caught.message : busyMessage)
      if (currentPacket) {
        try {
          const next = await lookup(password)
          if (next.id !== currentPacket.id) return
          setPacket(next)
          if (next.mine[0]?.status === 'CONFIRMING') setError(confirmMessage)
          else if ((next.perUser === 1 && next.mine[0]?.status === 'GRANTED') || next.status === 'SOLD_OUT') setError('')
        } catch { /* The original key stays available for reconciliation. */ }
      }
    } finally { pending.current = false; setBusy(false) }
  }

  const canClaim = !!packet && packet.status === 'ACTIVE' && !(packet.rewardMode === combinedMode && packet.claimPaused) && packet.mine[0]?.status !== 'CONFIRMING' && packet.mine.length < packet.perUser
  const combined = packet?.rewardMode === combinedMode
  const outcome = combined
    ? [receipt ?? undefined, ...(!nextAfter ? (packet?.mine ?? []).slice(0,1) : [])].find(row => Boolean(confirmedCombinedReceipt(row)))
    : packet?.ordinaryReceipt
      ? [receipt ?? undefined,packet.mine[0]].find(row => confirmedOrdinaryReceipt(row,packet.id))
      : receipt || (!canClaim && packet?.mine[0]?.status === 'GRANTED' ? packet.mine[0] : undefined)
  const awaitingProof = Boolean(packet && !outcome && (packet.mine[0]?.status === 'CONFIRMING' || (packet.ordinaryReceipt && packet.mine.length)))
  const combo = combined ? confirmedCombinedReceipt(outcome || undefined) : null
  const cardVisible = Boolean(outcome || detailsOpen || historyOpen)
  // History details are part of the same overlay, not a different packet scene.
  const currentTheme = packet?.theme ?? 'VERMILION'
  return <main className={styles.screen} data-theme={currentTheme}
    onPointerDownCapture={event => {
      pointerBeganInCard.current = event.target instanceof Element && Boolean(event.target.closest('[data-packet-card]'))
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || (!detailsOpen && !historyOpen)) return
      event.preventDefault()
      if (detailsOpen) closeDetails()
      else closeHistory()
    }}
    onClickCapture={event => {
      if ((!detailsOpen && !historyOpen) || (event.detail && pointerBeganInCard.current) ||
          !(event.target instanceof Element) || event.target.closest('[data-packet-card],[data-packet-nav]')) return
      event.preventDefault()
      event.stopPropagation()
      if (detailsOpen) closeDetails()
      else closeHistory()
    }}>
    <h1 className={styles.srOnly}>口令红包</h1>
    <button type="button" aria-label="返回上一页" className={styles.pageBack} data-packet-nav onClick={() => {
      // A fresh tab may count about:blank as history. A real referrer or
      // a client-side route change distinguishes in-site navigation.
      const documentEntry = window.performance.getEntriesByType('navigation')[0]
      const arrivedViaClientRoute = documentEntry && new URL(documentEntry.name).pathname !== window.location.pathname
      if (window.history.length > 1 && (document.referrer || arrivedViaClientRoute)) window.history.back()
      else window.location.assign('/material-redemptions/redeem')
    }}><svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d="m14.5 5.5-6.5 6.5 6.5 6.5"/></svg></button>
    {!historyOpen ? <button type="button" ref={historyTrigger} className={styles.historyLink} data-packet-nav onClick={() => void showHistory()}>领取记录</button> : null}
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
          {packet && !canClaim ? <p className={styles.result} role={awaitingProof ? 'status' : undefined}>{awaitingProof ? confirmMessage : packet.status==='ACTIVE'&&packet.claimPaused?'暂缓领取':(closedStatus[packet.status] ?? '暂时无法领取')}</p> : null}
          {!packet ? <form className={styles.form} onSubmit={event => { event.preventDefault(); void openPacket() }}>
            <label className={styles.srOnly} htmlFor="packet-password">红包口令</label>
            <input id="packet-password" placeholder="输入口令" value={password} maxLength={100} required onChange={event => setPassword(event.target.value)} autoComplete="off"/>
            <button className={styles.open} disabled={busy}>{busy ? '…' : '开'}</button>
          </form> : canClaim ? <button type="button" className={styles.open} onClick={() => void openPacket()} disabled={busy}>{busy ? '…' : '开'}</button> : null}
          {packet && canClaim && busy ? <span className={styles.queueStatus} role="status">排队中，请勿重复点击</span> : null}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          {packet && awaitingProof ? <button type="button" className={styles.detailsButton} disabled={busy} onClick={async()=>{
            if(pending.current)return
            pending.current=true;setBusy(true);setError('')
            try {
              const current=await lookup(password)
              if(current.id===packet.id && current.ordinaryReceipt && confirmedOrdinaryReceipt(current.mine[0],packet.id)) {
                const key='redemption:ordinary-packet:'+viewerScope+':'+packet.id
                unsent.current.delete(key)
                try{localStorage.removeItem(key)}catch{}
                try{sessionStorage.removeItem(key)}catch{}
                setPacket(current);setReceipt(current.mine[0]);setHistory(null)
              } else if (current.id===packet.id && current.rewardMode===combinedMode && confirmedCombinedReceipt(current.mine[0])) {
                setPacket(current);setReceipt(current.mine[0]);setHistory(null)
              } else if (current.id===packet.id && current.rewardMode!==combinedMode && !current.ordinaryReceipt && current.mine[0]?.status==='GRANTED') {
                setPacket(current);setReceipt(current.mine[0]);setHistory(null)
              } else setError(confirmMessage)
            } catch { setError(confirmMessage) }
            finally {pending.current=false;setBusy(false)}
          }}>重新确认到账</button> : null}
          {packet && !canClaim && !awaitingProof ? <div className={styles.actions}>
            <button type="button" ref={detailTrigger} className={styles.detailsButton} aria-expanded={false} onClick={showDetails}>查看详情</button>
          </div> : null}
        </div> : null}
      </section>
      {cardVisible ? <div className={styles.cardExit}>
          <div className={styles.withdrawnCard} data-packet-card>
            {historyOpen && !detailsOpen ? <section className={styles.note} aria-labelledby="packet-history-title">
              <div className={styles.noteHead}><button type="button" aria-label="返回红包" onClick={() => { setHistoryOpen(false); requestAnimationFrame(() => historyTrigger.current?.focus({ preventScroll: true })) }}>‹</button><h2 id="packet-history-title" ref={historyHeading} tabIndex={-1}>领取记录</h2></div>
              {historyBusy ? <p role="status">正在读取…</p> : historyError ? <p role="alert">{historyError} <button type="button" onClick={() => void showHistory()}>重试</button></p> : history?.length ? <ul className={styles.historyList}>{history.map(row => <li key={row.id}><button type="button" onClick={() => reopenReceipt(row.id)}><span><b>{row.packet?.name || '口令红包'}</b><time dateTime={row.createdAt}>{fmt(row.createdAt)}</time></span><span>{rewardText(row)} <span aria-hidden="true">›</span></span></button></li>)}</ul> : <p className={styles.meta}>还没有领取记录。</p>}
            </section> : !detailsOpen && outcome ? <div className={styles.receiptFace}>
              <p className={styles.receiptKicker}>{combo?.lucky ? '恭喜成为手气王！' : '红包已领取'}</p>
              {packet?.blessing ? <p className={styles.paperBlessing}>{packet.blessing}</p> : null}
              <div role="status" className={styles.result}>{combo ? <CombinedReceiptContent reward={combo} /> : rewardText(outcome)}</div>
              {error ? <p className={styles.error} role="alert">{error}</p> : null}
              <div className={styles.actions}>
                <button type="button" ref={detailTrigger} className={styles.detailsButton} aria-expanded={false} onClick={showDetails}>查看详情</button>
                {canClaim ? <button type="button" className={styles.openAgain} onClick={() => { if(combined && outcome) setNextAfter(outcome.id); setReceipt(null) }}>再开一个</button> : null}
              </div>
            </div> : <section id="packet-details" className={styles.note} aria-labelledby="packet-details-title">
      <div className={styles.noteHead}><button type="button" onClick={closeDetails} aria-label={historyReceiptId ? '返回领取记录' : '返回红包'}>‹</button><h2 id="packet-details-title" ref={detailHeading} tabIndex={-1}>领取详情</h2></div>
      {detailsError ? <p role="alert">{detailsError} <button type="button" onClick={() => void loadDetails(details?.nextCursor ?? details?.nextBefore ?? null)}>重试</button></p> : null}
      {details ? <>
        <p className={styles.meta}>{details.name} · 已领取 {details.recipients} 人{details.remaining === null ? '' : ' · 剩余 ' + details.remaining + ' 份'}</p>
        {details.endsAt ? <p className={styles.meta}>{fmt(details.startsAt)} 至 {fmt(details.endsAt)}</p> : null}
        {details.blessing ? <p className={styles.paperBlessing}>{details.blessing}</p> : null}
        {details.description ? <p>{details.description}</p> : null}
        {details.rewardMode !== combinedMode && details.luckyWinner && !details.records.some(row=>row.slot===details.luckySlot) && details.nextCursor===undefined ? <p className={styles.lucky}><span><Crown />手气王</span><span>{details.luckyWinner.nickname} · {claimLabel(details.luckyWinner)}</span></p> : null}
        {!details.showClaims ? <p>此红包未公开领取名单。</p> : <ol className={styles.claims}>
          {details.records.map(row => <li key={row.slot}>
            <span><b>{row.nickname}{row.isSelf ? '（我）' : ''}</b><time>{fmt(row.createdAt)}</time></span>
            <span><b>{claimLabel(row)}</b>{(details.rewardMode === combinedMode || row.reward?.type === combinedMode ? row.isLucky === true : details.luckySlot === row.slot) ? <small><Crown />手气王</small> : null}</span>
          </li>)}
        </ol>}
        {(details.nextCursor ?? details.nextBefore) != null ? <button type="button" disabled={detailsBusy} onClick={() => void loadDetails(details.nextCursor ?? details.nextBefore)}>加载更多</button> : null}
      </> : null}
      {detailsBusy ? <p role="status">正在读取…</p> : null}
            </section>}
          </div>
        </div> : null}
      {packet && !detailsOpen && !historyOpen && (!canClaim || outcome) ? <button type="button" className={styles.swap} disabled={detailsBusy} onClick={() => { setPacket(null); setReceipt(null); setNextAfter(null); setPassword(''); setError(''); setDetails(null) }}>换个口令</button> : null}
    </div>
  </main>
}
