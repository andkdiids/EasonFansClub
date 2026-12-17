'use client'

import { useEffect } from 'react'
import { InlineRouteRecovery, type RouteRecoveryProps } from '@/components/InlineRouteRecovery'

export default function RootError({ error, reset }: RouteRecoveryProps) {
  useEffect(() => {
    console.error('[root-error-boundary]', { message: error.message, digest: error.digest, stack: error.stack })
  }, [error])

  return <InlineRouteRecovery retry={reset} />
}
