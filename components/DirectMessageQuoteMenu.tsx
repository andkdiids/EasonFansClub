'use client'

import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

type MenuPosition = { messageId: string; x: number; y: number; origin: HTMLElement }
const HOLD_MS = 480
const MOVE_PX = 9

function bubbleAt(target: EventTarget | null) {
  return target instanceof HTMLElement || target instanceof SVGElement
    ? target.closest<HTMLElement>('[data-direct-bubble]') : null
}

export function useDirectMessageQuoteMenu(enabled: boolean) {
  const [active, setActive] = useState<MenuPosition | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const pressRef = useRef<{ pointerId: number; x: number; y: number; timer: number } | null>(null)
  const suppressRef = useRef<{ messageId: string; until: number } | null>(null)
  const cancelPress = useCallback(() => {
    if (pressRef.current) window.clearTimeout(pressRef.current.timer)
    pressRef.current = null
  }, [])
  const dismiss = useCallback(() => {
    cancelPress()
    setActive(null)
  }, [cancelPress])
  const restoreFocus = useCallback(() => {
    active?.origin.focus({ preventScroll: true })
    dismiss()
  }, [active, dismiss])
  const openMenu = useCallback((messageId: string, x: number, y: number, origin: HTMLElement) => {
    cancelPress()
    const viewport = window.visualViewport
    const left = viewport?.offsetLeft || 0
    const top = viewport?.offsetTop || 0
    const width = viewport?.width || window.innerWidth
    const height = viewport?.height || window.innerHeight
    setActive({
      messageId, origin,
      x: Math.max(left + 8, Math.min(x, left + width - 142)),
      y: Math.max(top + 8, Math.min(y, top + height - 142)),
    })
  }, [cancelPress])

  useEffect(() => {
    if (!enabled) return
    const stopIfMoved = (event: globalThis.PointerEvent) => {
      const start = pressRef.current
      if (start?.pointerId === event.pointerId && Math.hypot(start.x - event.clientX, start.y - event.clientY) > MOVE_PX) cancelPress()
    }
    window.addEventListener('pointermove', stopIfMoved, { passive: true })
    window.addEventListener('pointerup', cancelPress)
    window.addEventListener('pointercancel', cancelPress)
    window.addEventListener('blur', dismiss)
    window.addEventListener('scroll', cancelPress, true)
    return () => {
      cancelPress()
      window.removeEventListener('pointermove', stopIfMoved)
      window.removeEventListener('pointerup', cancelPress)
      window.removeEventListener('pointercancel', cancelPress)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('scroll', cancelPress, true)
    }
  }, [cancelPress, dismiss, enabled])

  useEffect(() => {
    if (!active) return
    menuRef.current?.querySelector('button')?.focus({ preventScroll: true })
    const outside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) dismiss()
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', dismiss)
    }
  }, [active, dismiss])

  const bind = (messageId: string) => ({
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      const origin = bubbleAt(event.target)
      if (!origin || event.pointerType === 'mouse' || !event.isPrimary) return
      cancelPress()
      const { pointerId, clientX: x, clientY: y } = event
      const timer = window.setTimeout(() => {
        suppressRef.current = { messageId, until: Date.now() + 650 }
        openMenu(messageId, x, y, origin)
      }, HOLD_MS)
      pressRef.current = { pointerId, x, y, timer }
    },
    onContextMenu: (event: MouseEvent<HTMLDivElement>) => {
      const origin = bubbleAt(event.target)
      if (!origin) return
      event.preventDefault()
      if (pressRef.current || (typeof globalThis.PointerEvent === 'function' && event.nativeEvent instanceof globalThis.PointerEvent && event.nativeEvent.pointerType === 'touch')) return
      openMenu(messageId, event.clientX, event.clientY, origin)
    },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      const origin = bubbleAt(event.target)
      if (!origin || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return
      const rect = origin.getBoundingClientRect()
      event.preventDefault()
      openMenu(messageId, rect.left, rect.bottom, origin)
    },
    onClickCapture: (event: MouseEvent<HTMLDivElement>) => {
      const suppressed = suppressRef.current
      if (suppressed?.messageId === messageId && suppressed.until >= Date.now() && bubbleAt(event.target)) {
        suppressRef.current = null
        event.preventDefault()
        event.stopPropagation()
      }
    },
  })

  return { active, menuRef, bind, dismiss, restoreFocus, cancelPress }
}

export function DirectMessageQuoteMenu({
  menu, onQuote, onCopy, copyLabel = '复制', onRecall,
}: {
  menu: ReturnType<typeof useDirectMessageQuoteMenu>
  onQuote: () => void
  onCopy?: () => void
  copyLabel?: string
  onRecall?: () => void
}) {
  if (!menu.active || typeof document === 'undefined') return null
  return createPortal(
    <div
      ref={menu.menuRef}
      className="friend-chat-context-menu"
      role="menu"
      aria-label="消息操作"
      style={{ left: menu.active.x, top: menu.active.y }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          menu.restoreFocus()
        } else if (['ArrowUp','ArrowDown','Home','End'].includes(event.key)) {
          const items = Array.from(event.currentTarget.querySelectorAll('button'))
          const index = items.indexOf(document.activeElement as HTMLButtonElement)
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
          items[next]?.focus()
          event.preventDefault()
        } else if (event.key === 'Tab') menu.dismiss()
      }}
    >
      <button type="button" role="menuitem" onClick={onQuote}>引用回复</button>
      {onCopy ? <button type="button" role="menuitem" onClick={onCopy}>{copyLabel}</button> : null}
      {onRecall ? <button type="button" role="menuitem" onClick={onRecall}>撤回</button> : null}
    </div>,
    document.body,
  )
}
