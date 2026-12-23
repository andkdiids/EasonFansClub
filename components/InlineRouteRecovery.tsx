'use client'

import React, { useRef, useState, type MouseEvent, type ReactNode } from 'react'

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
export function DocumentRouteRecovery({ standalone = false }: { standalone?: boolean }) {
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
    <a href="" onClick={reload} aria-disabled={pending} className="inline-flex min-h-11 items-center px-3 font-semibold underline underline-offset-4">重试</a>
  </RecoveryPanel>
}
