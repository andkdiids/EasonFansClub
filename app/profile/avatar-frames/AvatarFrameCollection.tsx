'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { applyConfirmedAvatarFrame } from '@/lib/avatar-frame-client'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { formatUid } from '@/lib/uid'
import { AvatarFramePreview } from '@/components/avatar/AvatarFramePreview'
import { formatAvatarFrameRemaining, type AvatarFramePlacement, type AvatarFramePublicInfo } from '@/lib/avatar-frame'

export type AvatarFrameCollectionEntry = {
  renderDisabled?:boolean
  market?: {productId:string;creatorUid:number;creatorName:string;canRenew:boolean;canRepurchase:boolean;listed:boolean}|null
  frameId: string
  name: string
  description: string | null
  imageUrl: string
  placement: AvatarFramePlacement
  recordId: string | null
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED'
  equipped: boolean
  grantedAt: string | null
  expiresAt: string | null
  sourceType: string | null
  sourceLabel: string | null
  recordCount: number
}

type Props = Readonly<{
  initialFrames: AvatarFrameCollectionEntry[]
  initialEquippedRecordId: string | null
  avatarUrl: string | null
  avatarFallback: string
  serverTime: string
}>

type TabKey = 'ALL' | 'EQUIPPED' | 'IDLE' | 'EXPIRING' | 'EXPIRED'

const TABS: ReadonlyArray<{ key: TabKey; label: string }> = [
  { key: 'ALL', label: '全部' },
  { key: 'EQUIPPED', label: '当前佩戴' },
  { key: 'IDLE', label: '尚未佩戴' },
  { key: 'EXPIRING', label: '即将过期' },
  { key: 'EXPIRED', label: '已过期' },
]

function formatDate(value: string | null) {
  if (!value) return '永久有效'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '永久有效'
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

function daysLeft(expiresAt: string | null, now: Date) {
  if (!expiresAt) return Number.POSITIVE_INFINITY
  const target = new Date(expiresAt)
  if (!Number.isFinite(target.getTime())) return Number.POSITIVE_INFINITY
  return Math.ceil((target.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
}

export function AvatarFrameCollection({ initialFrames, initialEquippedRecordId, avatarUrl, avatarFallback, serverTime }: Props) {
  const [frames, setFrames] = useState(initialFrames)
  const [equippedRecordId, setEquippedRecordId] = useState(initialEquippedRecordId)
  const [tab, setTab] = useState<TabKey>('ALL')
  const [selected, setSelected] = useState<AvatarFrameCollectionEntry | null>(null)
  const [busy, setBusy] = useState(false)
  const mutation = useRef(false)
  const refreshGeneration = useRef(0)
  const [message, setMessage] = useState('')
  const now = useMemo(() => new Date(serverTime), [serverTime])

  const visible = frames.filter((frame) => {
    if (tab === 'ALL') return true
    if (tab === 'EQUIPPED') return frame.equipped
    if (tab === 'IDLE') return frame.status === 'ACTIVE' && !frame.equipped
    if (tab === 'EXPIRING') return frame.status === 'ACTIVE' && daysLeft(frame.expiresAt, now) <= 7
    return frame.status !== 'ACTIVE'
  })

  const refresh = useCallback(async () => {
    if (mutation.current) return
    const generation = ++refreshGeneration.current
    try {
      const response = await fetch('/api/avatar-frames', { cache: 'no-store' })
      if (!response.ok) return
      const payload = await response.json() as { frames?: AvatarFrameCollectionEntry[]; equippedRecordId?: string | null }
      if (generation !== refreshGeneration.current || mutation.current || !Array.isArray(payload.frames)) return
      setFrames(payload.frames)
      setEquippedRecordId(payload.equippedRecordId ?? null)
    } catch {
      // Collection stays usable with its last known inventory.
    }
  }, [])

  useEffect(() => {
    const invalidateRefresh = () => { refreshGeneration.current++ }
    const updateVisible = () => {
      if (document.visibilityState !== 'hidden') void refresh()
    }
    const timer = window.setInterval(updateVisible, 30000)
    window.addEventListener('focus', updateVisible)
    document.addEventListener('visibilitychange', updateVisible)
    return () => {
      invalidateRefresh()
      window.clearInterval(timer)
      window.removeEventListener('focus', updateVisible)
      document.removeEventListener('visibilitychange', updateVisible)
    }
  }, [refresh])

  function confirmEquip(recordId: string | null, payload: { uid?: number; frame?: AvatarFramePublicInfo | null } | null) {
    setEquippedRecordId(recordId)
    setFrames(previous => previous.map(frame => {
      const equipped = recordId !== null && frame.recordId === recordId
      return frame.equipped === equipped ? frame : { ...frame, equipped }
    }))
    if (payload?.uid && payload.frame !== undefined) applyConfirmedAvatarFrame(payload.uid, payload.frame)
  }

  async function equip(entry: AvatarFrameCollectionEntry) {
    if (!entry.recordId || mutation.current) return
    mutation.current = true
    refreshGeneration.current++
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/avatar-frames/equip', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userAvatarFrameId: entry.recordId }),
      })
      const payload = await response.json().catch(() => null) as { message?: string; uid?: number; frame?: AvatarFramePublicInfo } | null
      if (!response.ok) throw new Error(payload?.message || '佩戴失败')
      confirmEquip(entry.recordId, payload)
      setSelected(null)
      setMessage(`已佩戴「${entry.name}」`)
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : '佩戴失败，请稍后重试')
    } finally {
      mutation.current = false
      setBusy(false)
      void refresh()
    }
  }

  async function unequip() {
    if (mutation.current) return
    mutation.current = true
    refreshGeneration.current++
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/avatar-frames/equip', { method: 'DELETE' })
      if (!response.ok) throw new Error('取消佩戴失败')
      const payload = await response.json().catch(() => null) as { uid?: number; frame?: null } | null
      confirmEquip(null, payload)
      setSelected(null)
      setMessage('已取消佩戴，恢复默认头像')
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : '取消佩戴失败')
    } finally {
      mutation.current = false
      setBusy(false)
      void refresh()
    }
  }

  const dialog = selected && typeof document !== 'undefined'
    ? createPortal(
      <div
        className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/60 p-4"
        role="presentation"
        data-avatar-frame-dialog="true"
        onClick={(event) => { if (event.target === event.currentTarget) setSelected(null) }}
      >
        <section role="dialog" aria-modal="true" aria-label={`头像框 ${selected.name}`} className="w-full max-w-sm rounded-2xl bg-white p-5 text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-slate-100">
          <header className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-black">{selected.name}</h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{selected.sourceLabel || '已获得'} · {formatDate(selected.expiresAt)}</p>
            </div>
            <button type="button" onClick={() => setSelected(null)} aria-label="关闭预览" className="rounded-full px-2 text-xl leading-none text-slate-400">×</button>
          </header>
          <div className="mt-4 grid place-items-center">
            {selected.renderDisabled?<p>该素材已停止展示，历史权益记录仍保留。</p>:<AvatarFramePreview
              frameImageUrl={selected.imageUrl}
              frameName={selected.name}
              avatarUrl={avatarUrl}
              avatarFallback={avatarFallback}
              placement={selected.placement}
              size={200}
            />}
          </div>
          <p className="mt-3 text-center text-xs text-slate-500 dark:text-slate-400">
            {selected.status === 'ACTIVE'
              ? `有效期至 ${formatDate(selected.expiresAt)} · ${formatAvatarFrameRemaining(selected.expiresAt, now)}`
              : selected.status === 'EXPIRED' ? '该头像框已过期，无法佩戴' : '该头像框已收回'}
          </p>
          {selected.market&&<p className="mt-3 text-sm"><Link href={'/user/'+formatUid(selected.market.creatorUid)}>创作者：{selected.market.creatorName}</Link> · <Link href={'/market/avatar-frames/'+selected.market.productId}>{selected.market.canRenew?'续期':selected.market.canRepurchase?'重新兑换':'查看商品'}</Link></p>}
          <div className="mt-5 flex gap-2">
            <Link href="/profile" className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-center text-sm font-bold dark:border-slate-700">返回个人主页</Link>
            <button
              type="button"
              data-avatar-frame-equip={selected.frameId}
              disabled={busy || selected.status !== 'ACTIVE'||selected.renderDisabled}
              onClick={() => void equip(selected)}
              className="flex-1 rounded-xl bg-slate-900 px-3 py-2 text-sm font-black text-white disabled:opacity-50 dark:bg-sky-400 dark:text-slate-900"
            >
              {selected.equipped ? '正在佩戴' : busy ? '处理中…' : '佩戴'}
            </button>
          </div>
        </section>
      </div>,
      document.body,
    )
    : null

  return (
    <div className="avatar-frame-collection" data-avatar-frame-collection="true">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="avatar-frame-tabs" role="tablist" aria-label="头像框分类">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              className="avatar-frame-tab"
              data-avatar-frame-tab={item.key}
              onClick={() => setTab(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {equippedRecordId ? (
          <button
            type="button"
            onClick={() => void unequip()}
            disabled={busy}
            data-avatar-frame-unequip="true"
            className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300"
          >
            取消佩戴
          </button>
        ) : null}
      </div>

      {message ? <p role="status" className="mt-3 text-xs font-medium text-sky-700 dark:text-sky-300">{message}</p> : null}

      {visible.length ? (
        <div className="avatar-frame-collection-grid mt-4">
          {visible.map((entry) => (
            <article key={entry.frameId} className="avatar-frame-card" data-equipped={entry.equipped} data-avatar-frame-card={entry.frameId}>
              <button type="button" className="avatar-frame-card-preview" onClick={() => setSelected(entry)} aria-label={`查看 ${entry.name}`}>
                {entry.renderDisabled?<span>素材停止展示</span>:<AvatarFramePreview
                  frameImageUrl={entry.imageUrl}
                  frameName={entry.name}
                  avatarUrl={avatarUrl}
                  avatarFallback={avatarFallback}
                  placement={entry.placement}
                  size={110}
                />}
              </button>
              <div className="min-w-0">
                <strong className="block truncate text-sm font-black">{entry.name}</strong>
                <small className="mt-0.5 block truncate text-[11px] text-slate-500 dark:text-slate-400">{entry.sourceLabel || '已获得'}</small>
                <dl className="mt-2 space-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <div className="flex justify-between gap-2"><dt>获得</dt><dd>{formatDate(entry.grantedAt)}</dd></div>
                  <div className="flex justify-between gap-2"><dt>到期</dt><dd data-avatar-frame-expiry>{formatDate(entry.expiresAt)}</dd></div>
                  <div className="flex justify-between gap-2"><dt>状态</dt><dd data-avatar-frame-status>{entry.status === 'ACTIVE' ? (entry.equipped ? '佩戴中' : formatAvatarFrameRemaining(entry.expiresAt, now)) : entry.status === 'EXPIRED' ? '已过期' : '已收回'}</dd></div>
                </dl>
              </div>
              <button
                type="button"
                onClick={() => setSelected(entry)}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold dark:border-slate-700"
              >
                {entry.equipped ? '更换 / 查看' : entry.status === 'ACTIVE' ? '预览并佩戴' : '查看'}
              </button>
            </article>
          ))}
        </div>
      ) : (
        <p className="avatar-frame-empty">这里还没有符合条件的头像框。</p>
      )}

      {dialog}
    </div>
  )
}
