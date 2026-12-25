'use client'

import { useEffect } from 'react'
import { DocumentRouteRecovery, type RouteRecoveryProps } from '@/components/InlineRouteRecovery'
import { safeDocumentErrorDigest } from '@/lib/document-recovery-reference'

export default function GlobalError({ error }: RouteRecoveryProps) {
  useEffect(() => {
    console.error('[global-error-boundary]', { digest: safeDocumentErrorDigest(error.digest) })
  }, [error])

  return (
    <html lang="zh-CN">
      <body><DocumentRouteRecovery standalone digest={error.digest} /></body>
    </html>
  )
}
