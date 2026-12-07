'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { badgePositionMemory } from '@/lib/badge-center-memory'

export type BadgeCenterTab = 'all' | 'tasks' | 'review'

const TABS: ReadonlyArray<{ key: BadgeCenterTab; label: string; href: string }> = [
  { key: 'all', label: '全部', href: '/badges' },
  { key: 'tasks', label: '任务', href: '/badges/tasks' },
  { key: 'review', label: '回顾', href: '/badges/year-in-review' },
]

let pending: { scope: string; to: BadgeCenterTab; at: number } | null = null

function indexFor(tab: BadgeCenterTab) {
  return TABS.findIndex((item) => item.key === tab)
}

export function BadgeCenterTabs({ active, scope = 'anonymous' }: { active: BadgeCenterTab; scope?: string }) {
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

  const [savedLinks, setSavedLinks] = useState<{ scope: string; values: Partial<Record<BadgeCenterTab, string>> }>({ scope, values: {} })

  useEffect(() => {
    const sync = () => {
      const values: Partial<Record<BadgeCenterTab, string>> = {}
      for (const tab of TABS) {
        const state = badgePositionMemory.get(scope, tab.key)
        if (state) values[tab.key] = state.href
      }
      setSavedLinks({ scope, values })
    }
    badgePositionMemory.open(scope)
    sync()
    window.addEventListener('ecfc:navigation-cleared', sync)
    return () => window.removeEventListener('ecfc:navigation-cleared', sync)
  }, [active, scope])

  useEffect(() => {
    const restore = (event?: Event) => {
      if (event && (event as CustomEvent).detail !== active) return
      if (pending?.scope !== scope || pending.to !== active || performance.now() - pending.at > 12_000) return
      const top = badgePositionMemory.get(scope, active)?.top ?? 0
      window.scrollTo({ top, behavior: 'instant' })
      // A short fallback cannot consume a restored position awaiting the real pane.
      if (event || Math.abs(window.scrollY - top) < 2) pending = null
    }
    const frame = requestAnimationFrame(() => restore())
    window.addEventListener('ecfc:badge-content-ready', restore)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('ecfc:badge-content-ready', restore)
    }
  }, [active, scope])

  return (
    <nav ref={navRef} className="badge-center-tabs" aria-label="勋章中心导航" data-badge-tab-index={indexFor(active)}>
      <span className="badge-center-indicator" aria-hidden="true" />
      {TABS.map((tab) => (
        <Link
          key={tab.key}
          href={(savedLinks.scope === scope ? savedLinks.values[tab.key] : undefined) ?? tab.href}
          className="badge-center-tab"
          aria-current={active === tab.key ? 'page' : undefined}
          onClick={(event) => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            if (active === tab.key) { event.preventDefault(); return }
            const url = new URL(window.location.href)
            // Keep filters and the selected year, but do not reopen a transient medal dialog.
            url.searchParams.delete('badge')
            badgePositionMemory.put(scope, badgePositionMemory.open(scope), active, { href: url.pathname + url.search, top: window.scrollY })
            pending = { scope, to: tab.key, at: performance.now() }
          }}
          scroll={false}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}