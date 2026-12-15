'use client'

import { SafeAvatar } from '@/components/SafeAvatar'

import { useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from 'react'
import { publicImageUrl } from '@/lib/images'
import { formatUid } from '@/lib/uid'
import { closeDialogSafely, isDialogOpen, openDialogSafely } from '@/lib/utils/dialog'
import { ShunPackCard, type PackOffer, type PackReceipt } from './ShunPackCard'
import { ShunChallengeStart } from './ShunChallengeLetter'
import { ShunPackHistory } from './ShunPackHistory'
import styles from './shun.module.css'

const icons: Record<string, string> = {
  EXTRA_ATTEMPT: 'M4 12h16m-6-6 6 6-6 6M4 7v10',
  FRIEND_GIFT: 'M3 9h18v4H3zM5 13v8h14v-8M12 9v12m0-12C3 9 6 2 9 5l3 4c9 0 6-7 3-4z',
  EXTRA_SUSPECT: 'M12 3v18M3 12h18M6 6l12 12M6 18 18 6m-6 1a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z',
  REVENGE: 'M20 5v7h-7m7 0-4-4a7 7 0 1 0 2 8',
  TARGET_FRIEND: 'M12 2v4m0 12v4M2 12h4m12 0h4M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 5v4m-2-2h4',
  DOUBLE_AMOUNT: 'M3 6h18v12H3zM3 10h18m-13 5h3m3 0h2',
  RETRY_CAPTURE: 'M5 9a8 8 0 1 1 1 9M4 4v6h6m2-3v5l4 2',
  GUESS_AFFECTION: 'M7 12V5a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6l1-2a1.5 1.5 0 0 1 3 1l-2 7a6 6 0 0 1-6 4c-2 0-4-1-5-3l-3-5a1.5 1.5 0 0 1 3-1z',
  TRUST: 'M2 10l5-5 4 2 3-1 8 5-4 6-5 3-7-4zM8 14l4-4 5 4m-6 3 2 2',
  SORRY_THANK_YOU: 'M12 2l8 3v7c0 4-3 7-8 10-5-3-8-6-8-10V5zM16 13a4 4 0 1 1-2-4m-3 1 3-2v3',
}

const rarityClass: Record<string, string> = {
  普通: styles.rarityCommon, 稀有: styles.rarityRare, 珍藏: styles.rarityPrecious, 隐藏: styles.rarityHidden, 专属: styles.rarityExclusive,
}

/** 用户可见文案：内部枚举不变，历史数据不重写。 */
const sourceLabels: Record<string, string> = {
  DAILY_MAIN: '今天只做一件事',
  COMMUNITY_DROP: '社区互动',
  WEEKLY_REWARD: '每周活跃奖励',
  GIFT_RECEIVED: '收到好友赠礼',
  GIFT_REWARD: '赠礼回礼',
  ADMIN_GRANT: 'E院赠礼',
  PACK_AWARD: '道具包获得道具',
  GIFT_SENT: '赠送好友礼物',
  USED: '使用道具',
  RESERVED: '设为待生效',
  RELEASED: '恢复可用',
}

const dropLabels: Record<string, string> = {
  CHECK_IN: '每日挂号', PRESCRIPTION: '领取处方', COMMENT: '有效评论', SHARE: '分享帖子', LIKE: '点赞帖子',
}

export type GiftDelivery = {
  id: string
  name: string
  rewardName?: string | null
  receiver: { uid?: number; nickname: string; avatarUrl: string | null } | null
}

export type ShunItem = {
  code: string; name: string; description: string; icon: string; rarity: string
  enabled: boolean; available: number; pending: number
}

export type ShunGuide = {
  dailyMain: boolean
  weekly: Record<string, boolean>
  community: boolean
  dailyMax: number
  drops: Record<string, { chance: number; dailyChecks: number }>
  giftsReceived: number
  extraAttempts: number
  commentMinChars: number
  giftEnabled: boolean
  giftPool: { code: string; name: string; weight: number }[]
}

export type ShunBoxData = { enabled: false } | {
  enabled: true
  total: number
  items: ShunItem[]
  history: { id: string; code: string; type: string; createdAt: string }[]
  guide: ShunGuide
  packOffer?: PackOffer | null
}

type HistoryGift = {
  direction: 'sent' | 'received'
  counterpart: { uid: number; nickname: string; avatarUrl: string | null } | null
  sentCode: string; sentName: string
  receivedCode: string; receivedName: string
  rewardCode: string | null; rewardName: string | null
  legacy: boolean
}

type HistoryRecord = {
  id: string; type: string; code: string; name: string; sourceLabel: string | null
  grantReason?: string | null
  amount: number; pendingDelta: number; createdAt: string
  gift: HistoryGift | null
}

type Friend = {
  id: string; uid: number; nickname: string; displayName: string
  remark: string | null; avatarUrl: string | null
}
type Filter = 'all' | 'acquired' | 'used' | 'gift'

/**
 * V4.2.6：百宝箱内部子页面改用互斥状态机。
 * 此前的 detail / giftConfirm 是两个独立布尔值，渲染优先级把 detail 排在
 * giftConfirm 前面：点「随机赠送」只设置 giftConfirm，detail 仍占据视图，
 * 二次确认被详情页遮挡（点「返回」才露出）。任何时刻只有一个 kind 生效。
 */
type BoxView =
  | { kind: 'list' }
  | { kind: 'detail'; code: string }
  | { kind: 'confirm'; code: string }
  | { kind: 'friends' }
  | { kind: 'challenge'; challenge: 'GUESS_AFFECTION' | 'TRUST' }

const filters: { key: Filter; label: string }[] = [
  { key: 'all', label: '全部' }, { key: 'acquired', label: '获取' },
  { key: 'used', label: '使用' }, { key: 'gift', label: '赠送' },
]

function formatTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

export function ShunInventoryGrid({ items, onSelect }: Readonly<{ items: ShunItem[]; onSelect: (code: string) => void }>) {
  return <ul className={styles.inventoryGrid} aria-label="七种顺大师道具">
    {items.map(item => {
      const count = item.available + item.pending
      return <li key={item.code}>
        <button type="button" className={styles.inventoryTile} data-stock={count ? 'available' : 'empty'} data-active={item.pending > 0} onClick={() => onSelect(item.code)} aria-label={item.name + '，持有 ' + count + (item.pending > 0 ? '，待生效' : '')}>
          <span className={styles.inventoryIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d={icons[item.icon] ?? icons[item.code]} /></svg></span>
          <strong>{item.name}</strong><span className={styles.inventoryCount}>×{count}</span>
          {item.pending > 0 ? <small>{item.code === 'DOUBLE_AMOUNT' ? '×2 待生效' : '待生效'}</small> : null}
        </button>
      </li>
    })}
  </ul>
}

export function ShunItemBox({ box, open, initialItemCode, onClose, busy, errorMessage, delivery, onUse, onTarget, onCombine, onDeliveryDone, onPackReceipt, onChallengeStarted }: {
  box: Extract<ShunBoxData, { enabled: true }>
  open: boolean
  initialItemCode?: string
  onClose: () => void
  busy: boolean
  errorMessage: string
  delivery?: GiftDelivery
  onUse: (action: string, fields?: Record<string, unknown>) => Promise<void>
  onTarget: (friendId: string) => void
  /** 清除已完成的赠礼展示状态并回到「我的道具」；不触发任何赠礼请求。 */
  onDeliveryDone: () => void
  onCombine?: (code: string) => void
  onPackReceipt?: (receipt: PackReceipt) => void
  onChallengeStarted?: (id: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [fallbackBackdrop, setFallbackBackdrop] = useState(false)
  const outsidePress = useRef(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const savedBodyScroll = useRef(0)
  const friendRequest = useRef(0)
  const friendLoadingRef = useRef(false)
  const [tab, setTab] = useState<'items' | 'guide' | 'history'>('items')
  const [view, setView] = useState<BoxView>({ kind: 'list' })
  const selecting = view.kind === 'friends'
  const [friends, setFriends] = useState<Friend[]>()
  const [friendQuery, setFriendQuery] = useState('')
  const [friendCursor, setFriendCursor] = useState<string | null>(null)
  const [friendTotal, setFriendTotal] = useState(0)
  const [friendLoading, setFriendLoading] = useState(false)
  const [friendSelected, setFriendSelected] = useState<string>()
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [history, setHistory] = useState<HistoryRecord[]>([])
  const [historyCursor, setHistoryCursor] = useState<string | null>(null)
  const [historyMore, setHistoryMore] = useState(false)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [historyLoaded, setHistoryLoaded] = useState(false)
  const receiverAvatar = publicImageUrl(delivery?.receiver?.avatarUrl)

  useEffect(() => {
    // 旧版 iOS WebKit 没有 showModal/close，直接调用会把百宝箱打开动作
    // 变成未捕获异常；统一走特性检测与 CSS 降级路径。
    if (open && !isDialogOpen(dialog.current)) openDialogSafely(dialog.current)
    if (!open && isDialogOpen(dialog.current)) closeDialogSafely(dialog.current)
    setFallbackBackdrop(open && dialog.current?.dataset.dialogFallback === 'true')
    outsidePress.current = false
  }, [open])

  // 重新打开百宝箱时默认回到「我的道具」：已完成赠礼展示状态由父组件在关闭
  // 时清空（delivery → undefined），这里再把子页面状态复位，避免上一次的
  // 详情/确认页残留。
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open && !wasOpen.current) {
      setView({ kind: 'list' })
      setTab('items')
      if (initialItemCode) setView({ kind: 'detail', code: initialItemCode })
      setError('')
    }
    wasOpen.current = open
  }, [open, initialItemCode])

  // 弹窗打开时冻结背景滚动：H5 与微信内置浏览器都不会跟着滚。
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [open])

  const detailCode = view.kind === 'detail' ? view.code : undefined
  const detailItem = useMemo(
    () => (detailCode ? box.items.find((item) => item.code === detailCode) : undefined),
    [box.items, detailCode],
  )

  const loadHistory = useCallback(async (next: Filter, cursor?: string) => {
    setHistoryBusy(true)
    setHistoryError('')
    try {
      const query = new URLSearchParams({ filter: next, limit: '20' })
      if (cursor) query.set('cursor', cursor)
      const response = await fetch('/api/shun-master/item-history?' + query, { cache: 'no-store' })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.message || '记录加载失败。')
      setHistory((previous) => cursor ? [...previous, ...(data.records || [])] : (data.records || []))
      setHistoryCursor(data.nextCursor || null)
      setHistoryMore(!!data.hasMore)
      setHistoryLoaded(true)
    } catch (loadError) {
      setHistoryError(loadError instanceof Error ? loadError.message : '记录加载失败。')
    } finally {
      setHistoryBusy(false)
    }
  }, [])

  useEffect(() => {
    if (!open || tab !== 'history') return
    void loadHistory(filter)
  }, [open, tab, filter, loadHistory])

  // 赠礼成功后刷新当前分类，关闭重开仍能看到这次记录。
  useEffect(() => {
    if (!delivery || !open || tab !== 'history') return
    void loadHistory(filter)
  }, [delivery, open, tab, filter, loadHistory])

  /**
   * 任我顺好友选择：独立的百宝箱子页面，不再往道具详情下面追加列表。
   * 列表完全来自服务端的 target-friends（互关 + 当日额度 + 账号资格），
   * 前端不再拿通讯录全量清单再用 eligibleIds 本地标记“暂不可顺取”。
   */
  function openFriendSelector() {
    savedBodyScroll.current = bodyRef.current?.scrollTop ?? 0
    setView({ kind: 'friends' })
    setFriendQuery('')
    setFriendCursor(null)
    setFriendTotal(0)
    setFriendSelected(undefined)
    setFriends(undefined)
    setError('')
  }

  function leaveFriendSelector(restoreScroll = true) {
    setView({ kind: 'list' })
    setFriendQuery('')
    setFriendCursor(null)
    setFriendSelected(undefined)
    setFriends(undefined)
    setError('')
    if (restoreScroll) {
      // 等单视图重新挂载后再把百宝箱原来的滚动位置放回去。
      window.requestAnimationFrame(() => {
        if (bodyRef.current) bodyRef.current.scrollTop = savedBodyScroll.current
      })
    }
  }

  async function loadFriends(sequence: number, append: boolean) {
    friendRequest.current = sequence
    friendLoadingRef.current = true
    setFriendLoading(true)
    setError('')
    const query = new URLSearchParams({ q: friendQuery.trim() })
    if (append && friendCursor) query.set('cursor', friendCursor)
    try {
      const response = await fetch('/api/shun-master/target-friends?' + query, { cache: 'no-store' })
      const data = await response.json().catch(() => null) as {
        friends?: Friend[]; total?: number; nextCursor?: string | null; message?: string
      } | null
      if (!response.ok) throw new Error(data?.message || '好友加载失败，请重试。')
      if (sequence !== friendRequest.current) return
      setFriends((previous) => append ? [...(previous || []), ...(data?.friends || [])] : (data?.friends || []))
      setFriendTotal(data?.total ?? 0)
      setFriendCursor(data?.nextCursor ?? null)
    } catch (loadError) {
      if (sequence === friendRequest.current) {
        setError(loadError instanceof Error ? loadError.message : '好友加载失败，请重试。')
      }
    } finally {
      if (sequence === friendRequest.current) {
        friendLoadingRef.current = false
        setFriendLoading(false)
      }
    }
  }

  // 防抖 + 序号：快速输入时旧请求不会覆盖新结果。
  useEffect(() => {
    if (!open || !selecting) return
    const sequence = ++friendRequest.current
    friendLoadingRef.current = true
    setFriendLoading(true)
    const timer = window.setTimeout(() => { void loadFriends(sequence, false) }, 250)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selecting, friendQuery])

  function onFriendListScroll(event: UIEvent<HTMLUListElement>) {
    if (!friendCursor || friendLoadingRef.current || error) return
    const node = event.currentTarget
    if (node.scrollTop + node.clientHeight >= node.scrollHeight - 120) {
      void loadFriends(friendRequest.current, true)
    }
  }

  function itemAction(item: ShunItem) {
    if (item.code === 'EXTRA_ATTEMPT') {
      return <button type="button" disabled={busy || !item.available || !item.enabled} onClick={() => setView({ kind: 'confirm', code: item.code })}>使用</button>
    }
    if (item.code === 'FRIEND_GIFT') {
      return <button type="button" disabled={busy || !item.available || !item.enabled} onClick={() => setView({ kind: 'confirm', code: item.code })}>随机赠送</button>
    }
    const code = item.code
    if ((code === 'GUESS_AFFECTION' || code === 'TRUST') && onChallengeStarted) {
      return <button type="button" disabled={busy || !item.available || !item.enabled}
        onClick={() => setView({ kind: 'challenge', challenge: code })}>发起挑战</button>
    }
    if (item.code === 'TARGET_FRIEND') {
      return <button type="button" disabled={busy || !item.available || !item.enabled} onClick={() => openFriendSelector()}>选择好友</button>
    }
    if (['DOUBLE_AMOUNT', 'EXTRA_SUSPECT'].includes(item.code)) {
      const otherCode = item.code === 'DOUBLE_AMOUNT' ? 'EXTRA_SUSPECT' : 'DOUBLE_AMOUNT'
      const other = box.items.find(candidate => candidate.code === otherCode)
      if (!item.pending && other && (other.pending > 0 || other.enabled && other.available > 0) && onCombine) {
        return <button type="button" disabled={busy || !item.available || !item.enabled} onClick={() => onCombine(item.code)}>选择道具组合</button>
      }
      return <button type="button" disabled={busy || (!item.pending && (!item.available || !item.enabled))}
        onClick={() => void onUse('pending-item', { code: item.code, cancel: item.pending > 0 })}>
        {item.pending ? '取消待生效' : '设为待生效'}
      </button>
    }
    return <small className={styles.itemHint}>在符合条件的历史记录中使用</small>
  }

  const guide = box.guide
  const guideRows: { key: string; text: string; note: string }[] = [
    ...(guide.dailyMain ? [{ key: 'main', text: '今天只做一件事', note: '完成全部每日任务，必得 1 个道具' }] : []),
    ...(['CHECK_IN', 'PRESCRIPTION', 'COMMENT', 'SHARE', 'LIKE'] as const)
      .filter((code) => guide.community && guide.drops[code])
      .map((code) => ({
        key: code as string,
        text: dropLabels[code],
        note: `${guide.drops[code].chance}% 概率，每日 ${guide.drops[code].dailyChecks} 次有效判定`,
      })),
    ...([3, 5, 7] as const).filter((milestone) => guide.weekly[String(milestone)])
      .map((milestone) => ({ key: `w${milestone}`, text: `每周累计完成 ${milestone} 天`, note: '必得 1 个道具' })),
    ...(guide.giftEnabled ? [{ key: 'gift-in', text: '好友赠礼', note: `每日最多收到 ${guide.giftsReceived} 次` }] : []),
    ...(guide.giftEnabled ? [{
      key: 'gift-out',
      text: '使用天使的礼物',
      note: `成功赠送好友后，自己也获得 1 个随机道具${
        guide.giftPool.length ? '（' + guide.giftPool.map((entry) => `${entry.name} ${entry.weight}%`).join(' / ') + '）' : ''}`,
    }] : []),
  ]

  const selectedFriend = friends?.find((friend) => friend.id === friendSelected)

  // 关闭态只保留 <dialog> 骨架，内容整体不挂载：既保证不可见、不可交互，
  // 也不会出现第二个实例或上一次的残留结果。
  function isOutside(node: HTMLDialogElement, x: number, y: number) {
    const { left, right, top, bottom } = node.getBoundingClientRect()
    return x < left || x > right || y < top || y > bottom
  }
  return <>
    {open && fallbackBackdrop && <button type="button" tabIndex={-1} aria-hidden="true" className={styles.itemBoxFallbackBackdrop} onClick={onClose} />}
    <dialog ref={dialog} className={styles.itemBox} data-view={selecting ? 'friends' : undefined} aria-labelledby="shun-item-title"
      onPointerDown={event => { outsidePress.current = event.target === event.currentTarget && isOutside(event.currentTarget, event.clientX, event.clientY) }}
      onPointerCancel={() => { outsidePress.current = false }}
      onClick={event => {
        const dismiss = outsidePress.current && event.target === event.currentTarget && isOutside(event.currentTarget, event.clientX, event.clientY)
        outsidePress.current = false
        if (dismiss) onClose()
      }} onCancel={(event) => {
    event.preventDefault()
    if (selecting) leaveFriendSelector()
    else onClose()
  }}>
    {!open ? null : <>{selecting ? <div className={styles.friendView}>
      {/* 独立的任我顺好友选择子页：同一 dialog 内切换视图，不嵌套第二个 dialog。 */}
      <header className={styles.friendHeader}>
        <button type="button" className={styles.friendBack} aria-label="返回百宝箱" onClick={() => leaveFriendSelector()}>←</button>
        <h2 id="shun-item-title">选择好友</h2>
        <button type="button" className={styles.friendClose} aria-label="关闭百宝箱" onClick={onClose}>×</button>
      </header>
      <div className={styles.friendSearchRow}>
        <input className={styles.friendSearch} aria-label="搜索好友" value={friendQuery}
          placeholder="搜索好友昵称、UID或备注" onChange={(event) => setFriendQuery(event.target.value)} />
        {friendQuery && <button type="button" className={styles.friendSearchClear} aria-label="清空搜索"
          onClick={() => setFriendQuery('')}>×</button>}
      </div>
      {error && <p className={styles.friendError} role="alert">{error} <button type="button" onClick={() => void loadFriends(friendRequest.current, false)}>重试</button></p>}
      <ul className={styles.friendGrid} onScroll={onFriendListScroll}>
        {friends?.map((friend) => {
          const avatar = publicImageUrl(friend.avatarUrl)
          const active = friendSelected === friend.id
          return <li key={friend.id}>
            <button type="button" aria-pressed={active} className={active ? styles.friendActive : undefined}
              disabled={busy} onClick={() => setFriendSelected(friend.id)}>
              <SafeAvatar src={avatar} name={friend.displayName || friend.nickname} uid={friend.uid} className={styles.friendAvatar} />
              <span className={styles.friendMeta}>
                <strong>{friend.displayName || friend.nickname}</strong>
                <small>UID {formatUid(friend.uid)}{friend.remark ? ` · ${friend.remark}` : ''}</small>
              </span>
              <span className={styles.friendCheck} aria-hidden="true">{active ? '✓' : ''}</span>
            </button>
          </li>
        })}
      </ul>
      {friendLoading && <p className={styles.friendStatus} role="status">好友加载中…</p>}
      {!friendLoading && !error && friends && !friends.length && <p className={styles.friendStatus} role="status">
        {friendQuery ? '没有找到符合条件的好友' : '暂无可顺取的好友'}
      </p>}
      {friendCursor && !friendLoading && <button type="button" className={styles.friendMore}
        onClick={() => void loadFriends(friendRequest.current, true)}>加载更多（共 {friendTotal} 位）</button>}
      <footer className={styles.friendFooter}>
        <span>{selectedFriend ? `已选：${selectedFriend.displayName || selectedFriend.nickname}` : '尚未选择好友'}</span>
        <div className={styles.pickFooter}>
          <button type="button" disabled={busy} onClick={() => leaveFriendSelector()}>返回</button>
          <button type="button" className={styles.primary} disabled={busy || !friendSelected}
            onClick={() => {
              if (!selectedFriend) return
              leaveFriendSelector(false)
              onTarget(selectedFriend.id)
            }}>确认选择</button>
        </div>
      </footer>
    </div> : <>
      <div className={styles.itemBoxHeader}>
        <h2 id="shun-item-title">百宝箱 · {box.total}</h2>
        <div className={styles.itemHeaderActions}>
          <button type="button" className={styles.itemHeaderClose} aria-label="关闭百宝箱" onClick={onClose}>×</button>
        </div>
      </div>
      {view.kind === 'list' && !delivery && <div className={styles.itemTabs} role="tablist" aria-label="百宝箱分页">
        {([['items', '我的道具'], ['guide', '获取方式'], ['history', '历史记录']] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key}
            className={tab === key ? styles.itemTabActive : undefined}
            onClick={() => { setTab(key); setView({ kind: 'list' }) }}>
            {label}
          </button>
        ))}
      </div>}
      <div className={styles.itemBody} ref={bodyRef}>
        {view.kind === 'challenge' && onChallengeStarted ? <ShunChallengeStart
          kind={view.challenge}
          onBack={() => setView({ kind: 'detail', code: view.challenge })} onStarted={onChallengeStarted} />
        : detailItem ? <section className={styles.itemDetail} aria-label={detailItem.name}>
          <div className={styles.itemDetailHead}>
            <span className={`${styles.itemIcon} ${rarityClass[detailItem.rarity] ?? ''}`} aria-hidden="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                <path d={icons[detailItem.icon] ?? icons[detailItem.code]} />
              </svg>
            </span>
            <h3>{detailItem.name} <em className={rarityClass[detailItem.rarity]}>{detailItem.rarity}</em></h3>
            <span className={styles.itemCount}>×{detailItem.available + detailItem.pending}</span>
          </div>
          <p>{detailItem.description}</p>
          {detailItem.code === 'FRIEND_GIFT' && <p className={styles.itemFootnote}>
            使用后系统随机选择一位符合条件的通讯录好友，为 TA 送出一个随机道具，同时你也获得一个随机道具。
            每位用户每日最多收到一次好友赠礼。
          </p>}
          {!detailItem.enabled && <p className={styles.itemFootnote}>该道具暂未开放。</p>}
          {(errorMessage || error) && <p role="alert" className={styles.itemFootnote}>{errorMessage || error}</p>}
          <div className={styles.itemDetailActions}>
            {detailItem.code === 'SORRY_THANK_YOU'
              ? detailItem.available > 0 && <span className={styles.itemBadge}>持有生效中</span>
              : itemAction(detailItem)}
            <button type="button" onClick={() => setView({ kind: 'list' })}>返回</button>
          </div>
        </section> : delivery ? <section className={styles.giftDelivery} data-shun-outcome="gift" role="status">
          <h3><svg className={styles.giftOpenIcon} viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><path d={icons.FRIEND_GIFT}/></svg>礼物已送达！</h3>
          <p className={styles.giftReceiver}>
            <SafeAvatar src={receiverAvatar} name={delivery.receiver?.nickname || "EF"} uid={delivery.receiver?.uid} className={styles.giftAvatar} />
            <span>{delivery.receiver?.nickname ?? 'EF'}</span>
          </p>
          <div className={styles.giftPair}>
            <div>
              <small>TA 收到了</small>
              <strong>{delivery.name} ×1</strong>
            </div>
            {delivery.rewardName && <div>
              <small>你也收到了</small>
              <strong>{delivery.rewardName} ×1</strong>
            </div>}
          </div>
          <p className={styles.itemFootnote}>送出一份惊喜，也收获一份幸运。</p>
          <div className={styles.itemDetailActions}>
            <button type="button" disabled={busy} onClick={() => { setView({ kind: 'list' }); onDeliveryDone() }}>返回百宝箱</button>
            <button type="button" disabled={busy} onClick={() => { setView({ kind: 'list' }); onDeliveryDone(); onClose() }}>关闭</button>
          </div>
        </section> : view.kind === 'confirm' && view.code === 'EXTRA_ATTEMPT' ? <section className={styles.itemConfirm} aria-label="确认使用顺手牵羊">
          <h3>增加一次今日主动顺取机会？</h3>
          {errorMessage && <p role="alert" className={styles.itemFootnote}>{errorMessage}</p>}
          <div className={styles.extraConfirmActions}>
            <button type="button" className={styles.extraConfirmPrimary} disabled={busy || !box.items.some(item => item.code === 'EXTRA_ATTEMPT' && item.enabled && item.available > 0)} onClick={() => void onUse('extra-attempt').then(() => setView({ kind: 'detail', code: 'EXTRA_ATTEMPT' }))}>确认使用</button>
            <button type="button" className={styles.extraConfirmSecondary} disabled={busy} onClick={() => setView({ kind: 'detail', code: 'EXTRA_ATTEMPT' })}>取消</button>
          </div>
        </section> : view.kind === 'confirm' ? <section className={styles.itemConfirm} aria-label="确认赠送">
          <h3>送出一份礼物，也为自己收获一份惊喜。</h3>
          <p className={styles.itemFootnote}>系统会随机选择一位符合条件的通讯录好友，你也会收到一份随机回礼。</p>
          {(errorMessage || error) && <p role="alert" className={styles.itemFootnote}>{errorMessage || error}</p>}
          <div className={styles.itemDetailActions}>
            <button type="button" disabled={busy} onClick={() => void onUse('gift')}>确认赠送</button>
            <button type="button" disabled={busy} onClick={() => setView({ kind: 'detail', code: view.code })}>再想想</button>
          </div>
          {busy && <p role="status" className={styles.itemFootnote}>正在送出这份惊喜…</p>}
        </section> : <>
          {(errorMessage || error) && <p role="alert">{errorMessage || error}</p>}
          {tab === 'items' && <>
            {box.packOffer && onPackReceipt && <ShunPackCard offer={box.packOffer} onReceipt={onPackReceipt} iconPaths={icons} />}
            <ul className={styles.itemGrid} aria-label="道具图鉴">
              {box.items.map((item) => <li key={item.code}>
                <button type="button" className={styles.itemCard} aria-label={`${item.name} 详情`} onClick={() => setView({ kind: 'detail', code: item.code })}>
                  <span className={`${styles.itemIcon} ${rarityClass[item.rarity] ?? ''}`} aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d={icons[item.icon] ?? icons[item.code]} />
                    </svg>
                  </span>
                  <span className={styles.itemTitle}>
                    <strong>{item.name}</strong>
                    <em className={rarityClass[item.rarity]}>{item.rarity}</em>
                  </span>
                  <span className={styles.itemCount}>×{item.available + item.pending}</span>
                  <span className={styles.itemDesc}>{item.description}</span>
                  {item.pending > 0 && <span className={styles.itemBadge}>待生效</span>}
                </button>
              </li>)}
            </ul>
            <p className={styles.itemFootnote}>点击卡片查看完整说明与使用入口；没有道具时图鉴也会完整展示。</p>
          </>}
          {tab === 'guide' && <section className={styles.itemGuide} aria-label="道具获取方式">
            <ol>
              {box.packOffer && <li><strong>{box.packOffer.name}</strong><span>猜情寻、信任、对不起，谢谢仅可通过道具包获得。</span></li>}
              {guideRows.map((row) => <li key={row.key}>
                <strong>{row.text}</strong>
                <span>{row.note}</span>
              </li>)}
            </ol>
          </section>}
          {tab === 'history' && open && box.items.some(item => item.code === 'GUESS_AFFECTION') && <ShunPackHistory onOpenChallenge={onChallengeStarted} />}
          {tab === 'history' && <section aria-label="道具历史记录">
            <div className={styles.itemFilters}>
              {filters.map((entry) => <button key={entry.key} type="button"
                className={filter === entry.key ? styles.itemTabActive : undefined}
                onClick={() => { setFilter(entry.key); setHistory([]); setHistoryLoaded(false) }}>
                {entry.label}
              </button>)}
            </div>
            {historyError && <p role="alert">{historyError}</p>}
            {!historyLoaded && historyBusy && <p role="status">正在加载记录…</p>}
            {historyLoaded && !history.length && !historyBusy && <p className={styles.itemFootnote}>暂无道具记录。</p>}
            {!!history.length && <ol className={styles.itemHistory}>
              {history.map((record) => <li key={record.id}>
                {record.gift ? <>
                  <span className={styles.itemHistoryTitle}>
                    {record.gift.direction === 'sent' ? '天使的礼物 · 赠送成功' : '收到好友赠礼'}
                    {record.gift.counterpart
                      ? ` · ${record.gift.direction === 'sent' ? '赠送给' : '来自'} ${record.gift.counterpart.nickname}`
                      : ''}
                  </span>
                  <span className={styles.itemHistoryDetail}>
                    {record.gift.direction === 'sent' ? <>
                      <span>送出：{record.gift.receivedName} ×1</span>
                      {record.gift.legacy ? null : <span>回礼：{record.gift.rewardName} ×1</span>}
                      <span>消耗：天使的礼物 ×1</span>
                    </> : <span>获得：{record.gift.receivedName} ×1</span>}
                  </span>
                </> : <span>
                  {(record.code === 'TRUST' || record.code === 'GUESS_AFFECTION') && record.type === 'RESERVED'
                      ? '发起挑战' : (record.code === 'TRUST' || record.code === 'GUESS_AFFECTION') && record.type === 'USED'
                        ? '挑战结算' : sourceLabels[record.type] ?? '道具记录'}
                  {record.sourceLabel ? ` · ${record.sourceLabel}` : ''}
                  {' · '}{record.name}
                  {record.amount ? `（${record.amount > 0 ? '+' : ''}${record.amount}）` : ''}
                </span>}
                {record.type === 'ADMIN_GRANT' && record.grantReason && <span className={styles.itemHistoryDetail}>
                  <span>发放原因：{record.grantReason}</span>
                </span>}
                <time dateTime={record.createdAt}>{formatTime(record.createdAt)}</time>
              </li>)}
            </ol>}
            {historyMore && <button type="button" className={styles.itemMore} disabled={historyBusy}
              onClick={() => { if (historyCursor) void loadHistory(filter, historyCursor) }}>加载更多</button>}
          </section>}
        </>}
      </div>
      </>}</>}
    </dialog>
  </>
}
