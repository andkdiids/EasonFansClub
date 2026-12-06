'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

export type BadgeCenterTab = 'all' | 'tasks' | 'review'

const TABS: ReadonlyArray<{ key: BadgeCenterTab; label: string; href: string }> = [
  { key: 'all', label: '全部', href: '/badges' },
  { key: 'tasks', label: '任务', href: '/badges/tasks' },
  { key: 'review', label: '回顾', href: '/badges/year-in-review' },
]

const tabState = new Map<BadgeCenterTab, { href: string; top: number }>()
let pending: { from: BadgeCenterTab; to: BadgeCenterTab; at: number } | null = null

function indexFor(tab: BadgeCenterTab) {
  return TABS.findIndex((item) => item.key === tab)
}

export function BadgeCenterTabs({ active, loading = false }: { active: BadgeCenterTab; loading?: boolean }) {
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const siteHeader = document.querySelector('.site-header-frame')
    const sync = () => nav.style.setProperty('--badge-center-header', (siteHeader?.getBoundingClientRect().height ?? 0) + 'px')
    sync()
    if (!siteHeader || !('ResizeObserver' in window)) return
    const observer = new ResizeObserver(sync)
    observer.observe(siteHeader)
    return () => observer.disconnect()
  }, [])

  const [indicator, setIndicator] = useState(indexFor(active))
  const [savedLinks, setSavedLinks] = useState<Partial<Record<BadgeCenterTab, string>>>({})

  useEffect(() => {
    if (loading) return
    for (const tab of TABS) {
      const state = tabState.get(tab.key)
      if (state) setSavedLinks((previous) => ({ ...previous, [tab.key]: state.href }))
    }
    const transition = pending?.to === active && performance.now() - pending.at < 12_000 ? pending : null
    if (!transition) {
      setIndicator(indexFor(active))
      return
    }
    pending = null
    const top = tabState.get(active)?.top ?? 0
    setIndicator(indexFor(transition.from))
    let second = 0
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top, behavior: 'instant' })
      second = requestAnimationFrame(() => setIndicator(indexFor(active)))
    })
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(second)
    }
  }, [active, loading])

  return (
    <nav ref={navRef} className="badge-center-tabs" aria-label="勋章中心导航" data-badge-tab-index={indicator}>
      <span className="badge-center-indicator" aria-hidden="true" />
      {TABS.map((tab) => (
        <Link
          key={tab.key}
          href={savedLinks[tab.key] ?? tab.href}
          className="badge-center-tab"
          aria-current={active === tab.key ? 'page' : undefined}
          onClick={(event) => {
            if (loading || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            if (active === tab.key) { event.preventDefault(); return }
            const url = new URL(window.location.href)
            // Keep filters and the selected year, but do not reopen a transient medal dialog.
            url.searchParams.delete('badge')
            tabState.set(active, { href: url.pathname + url.search, top: window.scrollY })
            pending = { from: active, to: tab.key, at: performance.now() }
          }}
          scroll={false}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}