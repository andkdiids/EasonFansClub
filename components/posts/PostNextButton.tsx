'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { postDetailHref } from '@/lib/post-navigation'
import { findNextPost } from '@/lib/post-next-client'
import { getPostBrowsingVisit, preparePostDetailReplacement } from '@/lib/post-return-visit'

export function PostNextButton({ postId, viewerScope, returnTo }: { postId: string; viewerScope: string; returnTo?: string | null }) {
  const router = useRouter()
  const active = useRef<AbortController | null>(null)
  const [pending, startTransition] = useTransition()
  const [status, setStatus] = useState<'idle' | 'working' | 'end' | 'error'>('idle')

  useEffect(() => {
    const retire = () => { active.current?.abort(); active.current = null }
    window.addEventListener('ecfc:account-view-invalidated', retire)
    window.addEventListener('ecfc:navigation-cleared', retire)
    return () => {
      retire()
      window.removeEventListener('ecfc:account-view-invalidated', retire)
      window.removeEventListener('ecfc:navigation-cleared', retire)
    }
  }, [])

  async function nextPost() {
    if (active.current || pending || status === 'end') return
    const controller = new AbortController()
    active.current = controller
    setStatus('working')
    const timeout = window.setTimeout(() => controller.abort(), 15000)
    try {
      const nextId = await findNextPost({ postId, scope: viewerScope, signal: controller.signal })
      if (active.current !== controller) return
      if (controller.signal.aborted) throw new Error('NEXT_POST_TIMEOUT')
      if (!nextId) { setStatus('end'); return }
      const href = postDetailHref(nextId, returnTo || getPostBrowsingVisit(viewerScope)?.source)
      preparePostDetailReplacement(href)
      setStatus('idle')
      startTransition(() => router.replace(href))
    } catch {
      if (active.current === controller) setStatus('error')
    } finally {
      window.clearTimeout(timeout)
      if (active.current === controller) {
        active.current = null
      }
    }
  }

  return (
    <button type="button" className="post-detail-next-button" onClick={() => void nextPost()}
      disabled={pending || status === 'working' || status === 'end'} aria-busy={pending || status === 'working'}
      aria-label={status === 'end' ? '已到最后一篇' : status === 'error' ? '下一篇加载失败，点击重试' : '下一篇'}
      title={status === 'end' ? '已到最后一篇' : status === 'error' ? '加载失败，点击重试' : '下一篇'}>
      <span role="status">{pending || status === 'working' ? '加载中' : status === 'end' ? '已到末篇' : status === 'error' ? '重试' : '下一篇'}</span>
      <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true" fill="none"><path d="m7 4 6 6-6 6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  )
}
