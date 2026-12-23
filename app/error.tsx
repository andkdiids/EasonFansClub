'use client'

import { useEffect } from 'react'
import { DocumentRouteRecovery, type RouteRecoveryProps } from '@/components/InlineRouteRecovery'

export default function RootError({ error }: RouteRecoveryProps) {
  useEffect(() => {
    console.error('[root-error-boundary]', { message: error.message, digest: error.digest, stack: error.stack })
  }, [error])

  return <DocumentRouteRecovery />
}
