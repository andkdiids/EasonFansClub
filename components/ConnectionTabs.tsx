'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { observeQuickRelationshipChanges } from '@/lib/quick-relationship'

type Counts = { followers: number; following: number }

const tabClass = 'grid min-h-10 place-items-center rounded-sm text-sm font-black no-underline'
const activeClass = 'bg-[var(--navigation-active)] text-[var(--primary)]'
const inactiveClass = 'text-[var(--foreground-muted)]'

export function ConnectionTabs({ base, kind, initialCounts, ownViewerId }: {
  base: string
  kind: 'following' | 'followers'
  initialCounts: Counts
  ownViewerId?: string
}) {
  const [counts, setCounts] = useState(initialCounts)
  useEffect(() => setCounts(initialCounts), [initialCounts])
  useEffect(() => {
    if (!ownViewerId) return
    let request: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      if (timer !== undefined) clearTimeout(timer)
      request?.abort()
      timer = setTimeout(() => {
        const current = new AbortController()
        request = current
        void fetch('/api/friends/connection-counts', {
          cache: 'no-store', credentials: 'same-origin', signal: current.signal,
        }).then(async (response) => {
          if (!response.ok) return
          const next = await response.json()
          if (current.signal.aborted || request !== current || next?.viewerId !== ownViewerId) return
          if (Number.isSafeInteger(next.followers) && next.followers >= 0 &&
            Number.isSafeInteger(next.following) && next.following >= 0) {
            setCounts({ following: next.following, followers: next.followers })
          }
        }).catch(() => { /* Keep last confirmed counts; online rechecks. */ })
      }, 80)
    }
    const unsubscribe = observeQuickRelationshipChanges(({ viewerId }) => {
      if (viewerId === ownViewerId) refresh()
    })
    window.addEventListener('online', refresh)
    return () => {
      unsubscribe()
      if (timer !== undefined) clearTimeout(timer)
      request?.abort()
      window.removeEventListener('online', refresh)
    }
  }, [ownViewerId])

  return <div className="mb-4 grid grid-cols-2 gap-2 rounded-sm border border-[var(--border)] bg-[var(--surface)] p-1">
    <Link href={base + '?tab=following'} className={tabClass + ' ' + (kind === 'following' ? activeClass : inactiveClass)}>
      关注 {counts.following}
    </Link>
    <Link href={base + '?tab=followers'} className={tabClass + ' ' + (kind === 'followers' ? activeClass : inactiveClass)}>
      粉丝 {counts.followers}
    </Link>
  </div>
}
