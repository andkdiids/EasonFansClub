'use client'

import { useEffect } from 'react'
import { DocumentRouteRecovery, type RouteRecoveryProps } from '@/components/InlineRouteRecovery'

export default function GlobalError({ error }: RouteRecoveryProps) {
  useEffect(() => {
    console.error('[global-error-boundary]', { digest: error.digest })
  }, [error])

  return (
    <html lang="zh-CN">
      <body><DocumentRouteRecovery standalone /></body>
    </html>
  )
}
