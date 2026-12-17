'use client'

import { useEffect } from 'react'
import { InlineRouteRecovery, type RouteRecoveryProps } from '@/components/InlineRouteRecovery'

export default function PacketError({ error, reset }: RouteRecoveryProps) {
  useEffect(() => {
    console.error('[packet-route-error]', { digest: error.digest })
  }, [error])

  return <InlineRouteRecovery retry={reset} message="口令红包暂时无法加载，点击重试。" />
}
