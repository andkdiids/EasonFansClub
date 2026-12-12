'use client'

import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { packForumCards } from '@/lib/forum-masonry'

function setVariable(element: HTMLElement, key: string, value: string) {
  if (element.style.getPropertyValue(key) !== value) element.style.setProperty(key, value)
}

export function ForumDiscoveryMasonry({ children }: Readonly<{ children: ReactNode }>) {
  const ref = useRef<HTMLDivElement>(null)
  const update = useRef<(() => void) | null>(null)

  useLayoutEffect(() => {
    const root = ref.current
    if (!root || typeof ResizeObserver === 'undefined') return
    let frame = 0
    let lastWidth = -1
    let lastCardWidth = -1
    let measured = new WeakMap<HTMLElement, number>()
    const observed = new Set<HTMLElement>()

    function layout() {
      if (!root || !root.clientWidth) return
      const cards = Array.from(root.children).filter((item): item is HTMLElement => item instanceof HTMLElement)
      const styles = getComputedStyle(root)
      const columns = Number(styles.getPropertyValue('--forum-masonry-columns')) || 2
      const columnGap = parseFloat(styles.columnGap) || 0
      const rowGap = parseFloat(styles.rowGap) || 0
      const start = parseFloat(styles.paddingInlineStart) || 0
      const end = parseFloat(styles.paddingInlineEnd) || 0
      const top = parseFloat(styles.paddingTop) || 0
      const bottom = parseFloat(styles.paddingBottom) || 0
      lastWidth = root.clientWidth
      const width = (lastWidth - start - end - (columns - 1) * columnGap) / columns
      if (width <= 0) return
      setVariable(root, '--forum-masonry-width', width + 'px')
      root.dataset.forumMasonry = 'ready'
      if (width !== lastCardWidth) {
        lastCardWidth = width
        measured = new WeakMap()
      }
      const heights = cards.map(card => {
        const cached = measured.get(card)
        if (cached !== undefined) return cached
        const height = card.getBoundingClientRect().height
        measured.set(card, height)
        return height
      })
      const packed = packForumCards(heights, columns, rowGap)
      cards.forEach((card, i) => {
        const { column, top: offset } = packed.positions[i]
        setVariable(card, '--forum-masonry-x', start + column * (width + columnGap) + 'px')
        setVariable(card, '--forum-masonry-y', top + offset + 'px')
        if (!observed.has(card)) {
          observed.add(card)
          observer.observe(card, { box: 'border-box' })
        }
      })
      for (const card of observed) {
        if (card.parentElement !== root) {
          observer.unobserve(card)
          observed.delete(card)
        }
      }
      setVariable(root, '--forum-masonry-height', top + packed.height + bottom + 'px')
    }

    const observer = new ResizeObserver((entries) => {
      if (entries.every(({ target }) => target === root) && root.clientWidth === lastWidth) return
      for (const { target, borderBoxSize } of entries) {
        if (target === root || !(target instanceof HTMLElement)) continue
        const height = borderBoxSize?.[0]?.blockSize
        if (height === undefined) measured.delete(target)
        else measured.set(target, height)
      }
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(layout)
    })
    observer.observe(root)
    update.current = layout
    return () => {
      update.current = null
      observer.disconnect()
      cancelAnimationFrame(frame)
      delete root.dataset.forumMasonry
      root.style.removeProperty('--forum-masonry-width')
      root.style.removeProperty('--forum-masonry-height')
    }
  }, [])

  // Position newly appended cards before paint. Source order and each existing
  // React card stay intact: focus order and already-laid-out columns do not reset.
  useLayoutEffect(() => { update.current?.() }, [children])

  return <div ref={ref} className="forum-discovery-grid forum-discovery-masonry">{children}</div>
}
