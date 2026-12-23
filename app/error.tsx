'use client'

import { useEffect } from 'react'
import { DocumentRouteRecovery, type RouteRecoveryProps } from '@/components/InlineRouteRecovery'
import { safeDocumentErrorDigest } from '@/lib/document-recovery-reference'

export default function RootError({ error }: RouteRecoveryProps) {
  useEffect(() => {
    console.error('[root-error-boundary]', { digest: safeDocumentErrorDigest(error.digest) })
  }, [error])

  return <DocumentRouteRecovery digest={error.digest} />
}
