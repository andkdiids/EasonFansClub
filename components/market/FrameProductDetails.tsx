'use client'
import Link from 'next/link'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { PublicFrameProduct } from '@/lib/frame-market-catalog'
import { formatUid } from '@/lib/uid'
import { FrameMarketPreview } from './FrameMarketPreview'
import { FramePurchasePanel } from './FramePurchasePanel'
import { UiIcon } from '@/components/UiIcon'
import styles from './FrameProductDetails.module.css'

const desktopZoomQuery = '(min-width: 1024px) and (any-pointer: fine)'

type LiveState = {product: PublicFrameProduct; balance: number}

export function FrameProductDetails({product: initial, viewerUid, avatar, nickname, onClose}: {
  product: PublicFrameProduct; viewerUid: number; avatar?: string | null; nickname: string; onClose?: () => void
}) {
  const [state, setState] = useState<LiveState | null>(null)
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [desktopZoom, setDesktopZoom] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const previewId = useId()
  const previewRef = useRef<HTMLDivElement>(null)
  const zoomButtonRef = useRef<HTMLButtonElement>(null)
  const request = useRef<AbortController | null>(null)
  const live = useRef(true)
  const loadingRef = useRef(false)
  const refresh = useCallback(async () => {
    if (!live.current) return
    request.current?.abort()
    const ctrl = new AbortController()
    request.current = ctrl
    const timeout = setTimeout(() => ctrl.abort(), 12000)
    loadingRef.current = true
    setLoading(true)
    setError(false)
    try {
      const res = await fetch('/api/market/avatar-frames/' + encodeURIComponent(initial.id), {cache:'no-store', signal:ctrl.signal})
      if (!res.ok) throw new Error('state')
      const next = await res.json() as LiveState
      if (!ctrl.signal.aborted) setState(next)
    } catch {
      if (live.current && request.current === ctrl) setError(true)
    } finally {
      clearTimeout(timeout)
      if (live.current && request.current === ctrl) { loadingRef.current = false; setLoading(false) }
    }
  }, [initial.id])
  useEffect(() => {
    live.current = true
    void refresh()
    const focus = () => { if (!loadingRef.current) void refresh() }
    window.addEventListener('focus', focus)
    return () => { live.current = false; window.removeEventListener('focus', focus); request.current?.abort() }
  }, [refresh])
  const product = state?.product ?? initial
  const canZoom = Boolean(onClose && desktopZoom && product.frame)
  const expanded = canZoom && zoomed
  useEffect(() => {
    if (!onClose) return
    const media = window.matchMedia(desktopZoomQuery)
    const update = () => {
      setDesktopZoom(media.matches)
      if (!media.matches) setZoomed(false)
    }
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [onClose])
  useEffect(() => { if (!canZoom) setZoomed(false) }, [canZoom])
  useEffect(() => {
    if (!expanded) return
    const dialog = previewRef.current?.closest('dialog')
    if (!dialog?.open) return
    const collapse = () => { setZoomed(false); zoomButtonRef.current?.focus() }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      collapse()
    }
    const handleCancel = (event: Event) => { event.preventDefault(); collapse() }
    dialog.addEventListener('keydown', handleKey, true)
    dialog.addEventListener('cancel', handleCancel)
    return () => {
      dialog.removeEventListener('keydown', handleKey, true)
      dialog.removeEventListener('cancel', handleCancel)
    }
  }, [expanded])
  const expires = product.ownership.expiresAt
  const expired = product.ownership.state === 'EXPIRED'
  useEffect(() => {
    if (!expires || expired) return
    const delay = new Date(expires).getTime() - Date.now()
    if (delay <= 0 || delay >= 2147483000) return
    const timer = setTimeout(() => {void refresh()}, delay + 250)
    return () => clearTimeout(timer)
  }, [expired, expires, refresh])
  return <>
    <header className="flex shrink-0 items-center justify-between gap-2 border-b border-current/10 px-4 py-2">
      <h1 className="min-w-0 break-words font-bold">{product.name}</h1>
      {onClose && <button autoFocus type="button" className="size-10 shrink-0 text-xl" aria-label="关闭试戴" onClick={onClose}>×</button>}
    </header>
    <div className="min-h-0 flex-auto space-y-3 overflow-y-auto overscroll-contain px-4 py-3">
      <div ref={previewRef} id={previewId} data-market-frame-preview={expanded ? 'expanded' : 'compact'}
        className={`grid min-h-28 place-items-center ${styles.preview}${expanded ? ` ${styles.previewExpanded}` : ''}`}>
        <FrameMarketPreview frame={product.frame} avatar={avatar} nickname={nickname}
          size={expanded ? 'size-48' : 'size-20'} outset={expanded ? 58 : 24} preferOriginalAvatar={expanded}/>
        {canZoom ? <button ref={zoomButtonRef} type="button" className={styles.zoomButton}
          aria-label={expanded ? '缩小试戴预览' : '放大试戴预览'} title={expanded ? '缩小试戴预览' : '放大试戴预览'}
          aria-controls={previewId} aria-expanded={expanded} onClick={() => setZoomed(value => !value)}>
          <UiIcon name={expanded ? 'zoom-out' : 'zoom-in'} className="size-5" />
        </button> : null}
      </div>
      <div className="space-y-1 text-sm">
        {product.description && (product.description.length > 120
          ? <details><summary className="cursor-pointer">头像框介绍</summary><p className="mt-1 break-words">{product.description}</p></details>
          : <p className="break-words">{product.description}</p>)}
        <p className="break-words">创作者：<Link href={'/user/' + formatUid(product.creator.uid)} className="underline">{product.creator.nickname}</Link></p>
        <p>累计兑换：{product.saleCount} 次</p>
      </div>
    </div>
    <div className="shrink-0 border-t border-current/10 px-4 pb-3 pt-2">
      {loading && <p className="text-xs" role="status">正在更新使用权…</p>}
      {error && <p className="text-xs" role="status">无法同步商品状态。<button type="button" className="min-h-8 px-2 underline" onClick={() => void refresh()}>重试</button></p>}
      <FramePurchasePanel product={product} viewerUid={viewerUid} refresh={refresh} unavailable={loading || error} balance={state?.balance}/>
      <Link href="/profile/avatar-frames" className="mt-2 block text-sm underline">我的头像框 &gt;</Link>
    </div>
  </>
}
