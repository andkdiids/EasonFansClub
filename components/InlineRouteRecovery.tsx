'use client'

import React, { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { documentRecoveryReference, safeDocumentErrorDigest } from '@/lib/document-recovery-reference'

export type RouteRecoveryProps = {
  error: Error & { digest?: string }
  reset: () => void
}

function RecoveryPanel({ children, message = '暂时无法加载，点击重试。', standalone = false }: {
  children: ReactNode
  message?: string
  standalone?: boolean
}) {
  return (
    <section
      role="alert"
      style={standalone ? { margin: '2rem auto', maxWidth: '32rem', padding: '1rem', textAlign: 'center' } : undefined}
      className="mx-auto my-4 flex max-w-lg flex-wrap items-center justify-center gap-3 px-4 py-3 text-sm"
    >
      <p>{message}</p>
      {children}
    </section>
  )
}

export function InlineRouteRecovery({ retry, message, standalone = false }: { retry: () => void; message?: string; standalone?: boolean }) {
  return <RecoveryPanel message={message} standalone={standalone}>
    <button type="button" onClick={retry} className="min-h-11 px-3 font-semibold underline underline-offset-4">重试</button>
  </RecoveryPanel>
}

/** A native self link works even if a stale deployment prevents hydration. */
export function DocumentRouteRecovery({ standalone = false, digest }: { standalone?: boolean; digest?: string }) {
  const [reference, setReference] = useState(() => safeDocumentErrorDigest(digest) ? 'E-' + safeDocumentErrorDigest(digest) : null)
  useEffect(() => {
    setReference(documentRecoveryReference(digest, window.location.pathname, new Date()))
  }, [digest])
  const started = useRef(false)
  const [pending, setPending] = useState(false)
  const reload = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    if (started.current) return
    started.current = true
    setPending(true)
    window.location.reload()
  }
  return <RecoveryPanel standalone={standalone}>
    {reference && <small className="basis-full text-center text-xs opacity-70" data-testid="route-error-reference">错误参考：{reference}</small>}
    <a href="" onClick={reload} aria-disabled={pending} className="inline-flex min-h-11 items-center px-3 font-semibold underline underline-offset-4">重试</a>
  </RecoveryPanel>
}
