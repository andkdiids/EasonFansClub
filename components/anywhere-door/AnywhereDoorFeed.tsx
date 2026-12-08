'use client'

import { useLayoutEffect, useState } from 'react'
import { createNavigationMemory } from '@/lib/navigation-memory'
import { getPostReturnVisit, POST_RETURN_VISIT_MAX_AGE_MS } from '@/lib/post-return-visit'
import { AnywhereDoorPostCard } from '@/components/anywhere-door/AnywhereDoorPostCard'
import type { SocialPostView } from '@/lib/social-posts'

type Feed = { items: SocialPostView[]; nextCursor: string | null }

type CachedFeed = Feed & { initialIds: string[] }
const returnFeeds = createNavigationMemory<CachedFeed>({ ttlMs: POST_RETURN_VISIT_MAX_AGE_MS, maxEntries: 2, maxBytes: 550_000 })

export function AnywhereDoorFeed({ initial, viewerScope, surface }: Readonly<{ initial: Feed; viewerScope: string; surface: 'desktop' | 'mobile' }>) {
  const [items, setItems] = useState(initial.items)
  const [nextCursor, setNextCursor] = useState(initial.nextCursor)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  useLayoutEffect(() => {
    returnFeeds.open(viewerScope)
    const initialIds = initial.items.map(({ id }) => id)
    const saved = getPostReturnVisit() ? returnFeeds.get(viewerScope, surface) : undefined
    // Current SSR authorization is authoritative and the first page must agree.
    if (saved && saved.initialIds.join('|') === initialIds.join('|')) {
      const latest = new Map(initial.items.map((item) => [item.id, item]))
      setItems(saved.items.map((item) => latest.get(item.id) ?? item))
      setNextCursor(saved.nextCursor)
    }
  }, [initial, surface, viewerScope])

  useLayoutEffect(() => {
    const saveBeforeLeaving = () => {
      const generation = returnFeeds.generationFor(viewerScope)
      returnFeeds.put(viewerScope, generation, surface, { items, nextCursor, initialIds: initial.items.map(({ id }) => id) })
    }
    const saveWhenOpeningDetail = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      const link = event.target.closest<HTMLAnchorElement>('a[href]')
      if (link?.origin === window.location.origin && /^\/anywhere-door\/[^/]+$/.test(link.pathname)) saveBeforeLeaving()
    }
    document.addEventListener('click', saveWhenOpeningDetail, true)
    return () => {
      document.removeEventListener('click', saveWhenOpeningDetail, true)
    }
  }, [initial, items, nextCursor, surface, viewerScope])

  async function loadMore() {
    if (!nextCursor || loading) return
    setLoading(true)
    setMessage('')
    try {
      const response = await fetch(`/api/anywhere-door?cursor=${encodeURIComponent(nextCursor)}`, { cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok) throw new Error(payload?.message || '加载失败')
      setItems((current) => [...current, ...(payload.items || [])])
      setNextCursor(payload.nextCursor || null)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '加载失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }

  async function toggleLike(postId: string) {
    const response = await fetch(`/api/anywhere-door/${postId}/like`, { method: 'POST' })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      setMessage(payload?.message || '点赞失败，请稍后重试')
      return
    }
    setItems((current) => current.map((item) => item.id === postId ? { ...item, viewerLiked: payload.liked, likeCount: payload.likeCount } : item))
  }

  return (
    <div className="space-y-5">
      {items.length ? items.map((post, index) => <AnywhereDoorPostCard key={post.id} post={post} priority={index === 0} onLike={(id) => void toggleLike(id)} />) : <section className="anywhere-door-empty-state border-dashed p-10 text-center"><p className="text-lg font-black">随意门正在等待第一批动态</p><p className="anywhere-door-post-note mt-2 text-sm font-bold">管理员完成同步后，公开且已存储的内容会出现在这里。</p></section>}
      {message ? <p className="anywhere-door-feed-message rounded-2xl px-4 py-3 text-sm font-bold" role="alert">{message}</p> : null}
      {nextCursor ? <button type="button" onClick={() => void loadMore()} disabled={loading} className="anywhere-door-feed-more mx-auto block min-h-11 px-6 text-sm font-black disabled:opacity-50">{loading ? '加载中…' : '加载更多'}</button> : items.length ? <p className="anywhere-door-post-note text-center text-xs font-bold">已经看到全部动态</p> : null}
    </div>
  )
}
