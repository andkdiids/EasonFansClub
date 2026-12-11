'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { PublicFrameProduct } from '@/lib/frame-market-catalog'
import { FRAME_MARKET_CARD, FRAME_MARKET_PREVIEW, FrameMarketPreview } from './FrameMarketPreview'
import { FrameProductDetails } from './FrameProductDetails'
import styles from './MarketFrameCard.module.css'

export function MarketFrameCard({ product, viewerUid, avatar, nickname }: {
  product: PublicFrameProduct; viewerUid: number; avatar?: string | null; nickname: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const title = '试戴' + product.name
  const href = '/market/avatar-frames/' + encodeURIComponent(product.id)
  useEffect(() => {
    const element = dialog.current
    if (!open || !element) return
    element.showModal()
    return () => { if (element.open) element.close() }
  }, [open])
  function show(e: React.MouseEvent<HTMLElement>) {
    trigger.current = e.currentTarget
    setOpen(true)
  }
  function closed() {
    setOpen(false)
    trigger.current?.focus({preventScroll: true})
  }
  const cardPrice = Math.min(...Object.values(product.prices))
  return <article className={FRAME_MARKET_CARD}>
    <button type="button" aria-label={title} aria-haspopup="dialog" className={FRAME_MARKET_PREVIEW} onClick={show}>
      <FrameMarketPreview frame={product.frame} avatar={avatar} nickname={nickname}/>
    </button>
    <h2 className="line-clamp-2 break-words text-sm font-bold leading-tight">{product.name}</h2>
    <p className="truncate text-xs">{product.creator.nickname}</p>
    <p className="text-xs">{product.available ? cardPrice + '挂号费起 · 30/60天' : '暂不可兑换'}</p>
    <button type="button" aria-haspopup="dialog" className="mt-auto min-h-8 rounded-md border border-current/20 px-2 text-xs font-semibold" onClick={show}>试戴与兑换</button>
    <dialog data-market-frame-dialog ref={dialog} onClose={closed} aria-label={title}
      className={styles.dialog+' fixed inset-0 z-50 m-auto max-h-[min(40rem,calc(100dvh_-_env(safe-area-inset-top)_-_env(safe-area-inset-bottom)_-_2rem))] w-[calc(100%_-_2rem)] max-w-md overflow-hidden rounded-xl border border-current/15 bg-[var(--surface)] p-0 text-[var(--foreground)] backdrop:bg-black/50 open:flex open:flex-col'}>
      {open ? <FrameProductDetails product={product} viewerUid={viewerUid} avatar={avatar} nickname={nickname} onClose={() => dialog.current?.close()}/> : null}
    </dialog>
    <noscript><Link href={href}>查看头像框</Link></noscript>
  </article>
}
