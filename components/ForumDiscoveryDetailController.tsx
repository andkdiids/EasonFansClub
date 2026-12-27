'use client'

import { useEffect } from 'react'
import { getPostProfileReturn } from '@/lib/post-profile-return'

export function ForumDiscoveryDetailController({ children, hasReplyTarget = false, postId }: Readonly<{
  children: React.ReactNode
  hasReplyTarget?: boolean
  postId?: string
}>) {
  useEffect(() => {
    if (hasReplyTarget || window.location.hash) return
    if (getPostProfileReturn()) return
    window.scrollTo({ left: 0, top: 0, behavior: 'auto' })
  }, [hasReplyTarget, postId])

  return <>{children}</>
}
