'use client'

import { useLayoutEffect, useSyncExternalStore } from 'react'

// Shared priority signals: existing dialogs and critical actions retain precedence.
const blockers = new Set<symbol>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(listener => listener())
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const popupBlocked = () => blockers.size > 0
const serverSnapshot = () => false
export const usePopupBlocked = () => useSyncExternalStore(subscribe, popupBlocked, serverSnapshot)
export function usePopupBlocker(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return
    const token = Symbol()
    blockers.add(token)
    emit()
    return () => { blockers.delete(token); emit() }
  }, [active])
}

// Older overlays which already expose accessible dialog semantics remain protected.
export function otherPopupVisible() {
  if (typeof document === 'undefined') return true
  const focus = document.activeElement as HTMLElement | null
  if (focus && !focus.closest('[data-material-reminder-popup]') && (focus.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(focus.tagName))) return true
  return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"],dialog[open]')).some(
    node => !node.closest('[data-material-reminder-popup]') && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden'
  )
}
function legacySubscribe(callback: () => void) {
  let frame=0
  const notify=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;callback()})}
  const observer = new MutationObserver(notify)
  observer.observe(document.body, {childList:true,subtree:true,attributes:true,attributeFilter:['open','aria-modal','hidden']})
  document.addEventListener('focusin',notify);document.addEventListener('focusout',notify)
  return () => {observer.disconnect();cancelAnimationFrame(frame);document.removeEventListener('focusin',notify);document.removeEventListener('focusout',notify)}
}
export function useLegacyPopupBlocked() {
  return useSyncExternalStore(legacySubscribe, otherPopupVisible, serverSnapshot)
}