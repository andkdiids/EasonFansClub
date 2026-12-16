'use client'

import { useEffect } from 'react'
import { InlineRouteRecovery, type RouteRecoveryProps } from '@/components/InlineRouteRecovery'

export default function GlobalError({ error, reset }: RouteRecoveryProps) {
  useEffect(() => {
    console.error('[global-error-boundary]', { digest: error.digest })
  }, [error])

  return (
    <html lang="zh-CN">
      <body><InlineRouteRecovery retry={reset} standalone /></body>
    </html>
  )
}
