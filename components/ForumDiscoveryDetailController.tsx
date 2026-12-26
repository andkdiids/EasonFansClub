'use client'

import { useEffect } from 'react'

export function ForumDiscoveryDetailController({ children, hasReplyTarget = false, postId }: Readonly<{
  children: React.ReactNode
  hasReplyTarget?: boolean
  postId?: string
}>) {
  useEffect(() => {
    if (hasReplyTarget || window.location.hash) return
    window.scrollTo({ left: 0, top: 0, behavior: 'auto' })
  }, [hasReplyTarget, postId])

  return <>{children}</>
}
