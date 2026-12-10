'use client'

import { useEffect } from 'react'

// Native top-layer dialogs, accessible dialogs and legacy surfaces that opt in.
const boundarySelector = 'dialog[open], :is([role="dialog"], [role="alertdialog"])[aria-modal="true"], [data-scroll-boundary]'
const scrollableOverflow = /^(auto|scroll|overlay)$/
const backgroundRoots = '.app-main-area,.app-page-content,.app-sidebar-scroll,[data-page-scroll-root]'
const capture = { capture: true, passive: false } as const
const passiveCapture = { capture: true, passive: true } as const

function isNativeModal(node: Element) {
  if (!node.matches("dialog[open]")) return false
  try { return node.matches(":modal") } catch { return node.getAttribute("aria-modal") !== "false" }
}

function modeOf(node: Element) {
  if (!node.isConnected || !node.getClientRects().length) return null
  if (node.getAttribute('data-scroll-boundary') === 'panel') return 'panel'
  if (node.getAttribute('data-scroll-boundary') === 'modal' || (isNativeModal(node) || node.matches(':is([role="dialog"], [role="alertdialog"])[aria-modal="true"]'))) return 'modal'
  return null
}

function pathCanScroll(path: EventTarget[], boundary: Element, delta: number, horizontal: boolean) {
  for (const item of path) {
    if (!(item instanceof HTMLElement)) continue
    const style = getComputedStyle(item)
    const overflow = horizontal ? style.overflowX : style.overflowY
    if (scrollableOverflow.test(overflow)) {
      const end = horizontal ? item.scrollWidth - item.clientWidth : item.scrollHeight - item.clientHeight
      const offset = horizontal ? item.scrollLeft : item.scrollTop
      const rtl = horizontal && style.direction === 'rtl'
      const progress = rtl ? -offset : offset
      const movement = rtl ? -delta : delta
      if (end > 1 && (movement < 0 ? progress > 1 : progress < end - 1)) return true
      const overscroll = horizontal ? style.overscrollBehaviorX : style.overscrollBehaviorY
      if (end > 1 && /^(contain|none)$/.test(overscroll)) return false
    }
    if (item === boundary) break
  }
  return false
}

export function OverlayScrollBoundaries() {
  useEffect(() => {
    const root = document.documentElement
    const tracked = new Set<Element>(document.querySelectorAll(boundarySelector))
    const mark = 'data-app-scroll-lock'
    const nestedMark = 'data-app-scroll-lock-root'
    const frozenDocumentMark = 'data-app-scroll-freeze-document'
    let active: Element|null = null
    let listening = false
    let lockLocation = ''
    let scrollOrigin: [number, number] = [0, 0]
    const roots = new Map<HTMLElement, [number, number]>()
    let touch: { id: number; x: number; y: number; path: EventTarget[] } | undefined

    function currentPath() { return location.pathname + location.search }
    function syncRoots(modals: Element[]) {
      for (const node of Array.from(document.querySelectorAll<HTMLElement>(backgroundRoots))) {
        if (modals.some(modal => node.contains(modal) || modal.contains(node)) || roots.has(node)) continue
        const style = getComputedStyle(node)
        const vertical = scrollableOverflow.test(style.overflowY) && node.scrollHeight > node.clientHeight+1
        const horizontal = scrollableOverflow.test(style.overflowX) && node.scrollWidth > node.clientWidth+1
        if (!vertical && !horizontal) continue
        roots.set(node, [node.scrollLeft,node.scrollTop])
        node.setAttribute(nestedMark, '')
      }
    }
    function unlock() {
      if (!root.hasAttribute(mark)) return
      root.removeAttribute(frozenDocumentMark)
      root.style.removeProperty('--overlay-scroll-freeze-top')
      root.style.removeProperty('--overlay-scroll-freeze-left')
      root.removeAttribute(mark)
      root.style.removeProperty('--overlay-scroll-gutter')
      const sameLocation = currentPath() === lockLocation
      for (const [node, [left, top]] of roots) {
        node.removeAttribute(nestedMark)
        if (sameLocation && node.isConnected && (node.scrollLeft !== left || node.scrollTop !== top)) node.scrollTo({ left, top, behavior: 'instant' })
      }
      roots.clear()
      if (sameLocation && (window.scrollX !== scrollOrigin[0] || window.scrollY !== scrollOrigin[1])) {
        window.scrollTo({ left: scrollOrigin[0], top: scrollOrigin[1], behavior: 'instant' })
      }
    }
    function sync() {
      const available = Array.from(tracked).filter(node => modeOf(node) !== null)
      const modals = available.filter(node => modeOf(node) === 'modal')
      const next = [...modals].reverse().find(isNativeModal) ?? modals.at(-1) ?? null
      if (next) {
        if (!root.hasAttribute(mark)) {
          lockLocation = currentPath()
          scrollOrigin = [window.scrollX, window.scrollY]
          const gap = Math.max(0, window.innerWidth - root.clientWidth)
          if (gap > 0) root.style.setProperty('--overlay-scroll-gutter', gap + 'px')
          root.setAttribute(mark, gap > 0 ? 'gutter' : '')
        }
        // A touch viewport can keep moving after a gesture becomes non-cancelable.
        // Preserve the visible background independently of the browser scroll offset.
        if (modals.some(modal => modal.hasAttribute('data-freeze-background-document')) && !root.hasAttribute(frozenDocumentMark)) {
          root.style.setProperty('--overlay-scroll-freeze-top', -scrollOrigin[1] + 'px')
          root.style.setProperty('--overlay-scroll-freeze-left', -scrollOrigin[0] + 'px')
          root.setAttribute(frozenDocumentMark, '')
        }
        if (active !== next) syncRoots(modals)
      } else unlock()
      active = next
      listen(available.length > 0)
    }
    function shouldBlock(path: EventTarget[], delta: number, horizontal: boolean) {
      const panel = active ?? path.find(item => item instanceof Element && item.getAttribute('data-scroll-boundary') === 'panel')
      if (!(panel instanceof Element)) return false
      return !path.includes(panel) || !pathCanScroll(path,panel,delta,horizontal)
    }
    function wheel(event: WheelEvent) {
      if (!event.cancelable || event.ctrlKey || (!event.deltaX&&!event.deltaY)) return
      const horizontal = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)
      const delta = horizontal ? event.deltaX || event.deltaY : event.deltaY
      if (shouldBlock(event.composedPath(),delta,horizontal)) event.preventDefault()
    }
    function start(event: TouchEvent) {
      const point = event.touches[0]
      touch = event.touches.length === 1 ? { id:point.identifier,x:point.clientX,y:point.clientY,path:event.composedPath() } : undefined
    }
    function move(event: TouchEvent) {
      const point = event.touches[0]
      if (!touch || !event.cancelable || event.touches.length !== 1 || point.identifier !== touch.id) return
      const dx = touch.x-point.clientX,dy = touch.y-point.clientY
      if (Math.max(Math.abs(dx),Math.abs(dy)) < 3) return
      touch.x=point.clientX; touch.y=point.clientY
      const horizontal = Math.abs(dx)>Math.abs(dy)
      if (shouldBlock(touch.path,horizontal?dx:dy,horizontal)) event.preventDefault()
    }
    function end() { touch = undefined }
    function key(event: KeyboardEvent) {
      if (!active || !event.cancelable || event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target instanceof Element ? event.target : null
      if (target && active.contains(target) && target.closest('input,textarea,select,[contenteditable="true"]')) return
      if (event.key === ' ' && target && active.contains(target) && target.closest('button,summary,[role="button"]')) return
      const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
      if (!horizontal && !['ArrowDown','ArrowUp','PageDown','PageUp','Home','End',' '].includes(event.key)) return
      const delta = ['ArrowUp','ArrowLeft','PageUp','Home'].includes(event.key) || (event.key === ' ' && event.shiftKey) ? -1 : 1
      if (shouldBlock(event.composedPath(),delta,horizontal)) event.preventDefault()
    }
    function listen(enabled: boolean) {
      if (enabled === listening) return
      listening = enabled
      if (enabled) {
        document.addEventListener('wheel',wheel,capture)
        document.addEventListener('touchstart',start,passiveCapture)
        document.addEventListener('touchmove',move,capture)
        document.addEventListener('touchend',end,passiveCapture)
        document.addEventListener('touchcancel',end,passiveCapture)
        document.addEventListener('keydown',key,true)
      } else {
        document.removeEventListener('wheel',wheel,true)
        document.removeEventListener('touchstart',start,true)
        document.removeEventListener('touchmove',move,true)
        document.removeEventListener('touchend',end,true)
        document.removeEventListener('touchcancel',end,true)
        document.removeEventListener('keydown',key,true)
        end()
      }
    }
    function trackNode(node: Node, adding: boolean) {
      if (!(node instanceof Element)) return false
      let changed = false
      if (!adding) {
        for (const item of tracked) if (node.contains(item)) { tracked.delete(item); changed = true }
        return changed
      }
      const matches = node.matches(boundarySelector) ? [node] : []
      // The normal feed rarely adds overlay markup; only discover candidates in the added subtree.
      matches.push(...Array.from(node.querySelectorAll(boundarySelector)))
      for (const item of matches) { tracked.add(item); changed = true }
      return changed
    }
    const observer = new MutationObserver(records => {
      let changed = false
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof Element) {
          if (record.target.matches(boundarySelector)) {
            tracked.delete(record.target)
            tracked.add(record.target)
            changed = true
          } else if (tracked.delete(record.target)) changed = true
        }
        for (const node of record.removedNodes) if (trackNode(node,false)) changed = true
        for (const node of record.addedNodes) if (trackNode(node,true)) changed = true
      }
      if (changed) sync()
    })
    observer.observe(document.body,{ subtree:true, childList:true, attributes:true, attributeFilter:['aria-modal','open','role','data-scroll-boundary','data-freeze-background-document'] })
    window.addEventListener('resize',sync,{passive:true})
    sync()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize',sync)
      listen(false)
      unlock()
    }
  }, [])
  return null
}
