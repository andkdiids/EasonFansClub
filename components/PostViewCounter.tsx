'use client'

import { useEffect, useRef, useState } from 'react'

export function PostViewCounter({ postId, initialCount, showCount = true, browsePermit }: { postId: string; initialCount: number; showCount?: boolean; browsePermit?: string }) {
  const [count, setCount] = useState(initialCount)
  const requested = useRef<string | null>(null)

  useEffect(() => {
    function recordVisibleVisit() {
      if (document.visibilityState !== 'visible' || requested.current === postId) return
      requested.current = postId
      document.removeEventListener('visibilitychange', recordVisibleVisit)
      fetch(`/api/posts/${encodeURIComponent(postId)}/view`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: browsePermit ? { 'x-ecfc-browse-permit': browsePermit } : undefined,
      })
        .then(async (response) => {
          if (!response.ok) return null
          return await response.json() as { viewCount?: number }
        })
        .then((result) => {
          if (typeof result?.viewCount === 'number') setCount(result.viewCount)
        })
        .catch(() => null)
    }
    document.addEventListener('visibilitychange', recordVisibleVisit)
    recordVisibleVisit()
    return () => document.removeEventListener('visibilitychange', recordVisibleVisit)
  }, [postId, browsePermit])

  // The detail page keeps recording views even with its count label hidden.
  if (!showCount) return null
  return <span>阅读 {count}</span>
}
