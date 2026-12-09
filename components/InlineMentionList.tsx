'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { SafeAvatar } from '@/components/SafeAvatar'
import { positionInlineMention } from '@/lib/inline-mention'

export type InlineMentionCandidate = { id: string; uid: number; displayName: string; avatarUrl: string | null }

export function InlineMentionList({ input, getAnchor, candidates, loading, error, query, onPick, onDismiss }: {
  input: RefObject<HTMLElement | null>
  getAnchor?: () => { left: number; right: number; top: number; bottom: number } | null
  candidates: InlineMentionCandidate[]
  loading: boolean
  error?: boolean
  query: string
  onPick: (candidate: InlineMentionCandidate) => void
  onDismiss: () => void
}) {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const touch = useRef<{ pointerId: number; id: string; x: number; y: number } | null>(null)
  const handledTap = useRef<{ id: string; at: number } | null>(null)
  const [selected, setSelected] = useState<{ query: string; index: number } | null>(null)
  const index = selected?.query === query ? Math.min(selected.index, candidates.length - 1) : -1
  const [placement, setPlacement] = useState<ReturnType<typeof positionInlineMention> | null>(null)
  const getAnchorRef = useRef(getAnchor)
  getAnchorRef.current = getAnchor

  useLayoutEffect(() => {
    const node = list.current
    const editor = input.current
    if (!node || !editor) return
    const supportsPopover = typeof node.showPopover === 'function'
    if (supportsPopover) node.showPopover()
    const viewport = window.visualViewport
    const resize = () => {
      const anchor = getAnchorRef.current?.() ?? editor.getBoundingClientRect()
      setPlacement(positionInlineMention(anchor, {
        left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0,
        width: viewport?.width ?? window.innerWidth, height: viewport?.height ?? window.innerHeight,
      }))
    }
    resize()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    window.addEventListener('scroll', resize, true)
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
    observer?.observe(editor)
    editor.addEventListener('input', resize)
    document.addEventListener('selectionchange', resize)
    return () => {
      if (supportsPopover && node.matches(':popover-open')) node.hidePopover()
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      window.removeEventListener('scroll', resize, true)
      editor.removeEventListener('input', resize)
      document.removeEventListener('selectionchange', resize)
      observer?.disconnect()
    }
  }, [input])

  useEffect(() => {
    const editor = input.current
    if (!editor) return
    editor.setAttribute('aria-controls', id)
    editor.setAttribute('aria-autocomplete', 'list')
    if (index >= 0) editor.setAttribute('aria-activedescendant', id + '-' + index)
    else editor.removeAttribute('aria-activedescendant')
    const keyboard = (event: KeyboardEvent) => {
      if (event.target !== editor || event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') onDismiss()
      else if (candidates.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        const step = event.key === 'ArrowDown' ? 1 : -1
        const next = index < 0 ? (step > 0 ? 0 : candidates.length - 1) : (index + step + candidates.length) % candidates.length
        setSelected({ query, index: next })
        document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' })
      } else if (event.key === 'Enter' && index >= 0 && candidates[index]) onPick(candidates[index])
      else return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && !list.current?.contains(target) && !editor.contains(target)) onDismiss()
    }
    document.addEventListener('keydown', keyboard, true)
    document.addEventListener('pointerdown', dismissOutside)
    return () => {
      document.removeEventListener('keydown', keyboard, true)
      document.removeEventListener('pointerdown', dismissOutside)
      editor.removeAttribute('aria-controls')
      editor.removeAttribute('aria-autocomplete')
      editor.removeAttribute('aria-activedescendant')
    }
  }, [candidates, id, index, input, onDismiss, onPick, query])

  const style: CSSProperties = placement ? {
    position: 'fixed', inset: 'auto', margin: 0,
    left: placement.left, top: placement.edge, width: placement.width, maxHeight: placement.maxHeight,
    transform: placement.side === 'above' ? 'translateY(-100%)' : undefined,
    visibility: placement.maxHeight < 42 ? 'hidden' : undefined,
  } : { position: 'fixed', visibility: 'hidden' }

  const popup = <div ref={list} id={id} popover="manual" style={style} role="listbox" aria-label="选择要提及的用户"
    className="z-[90] touch-pan-y overflow-y-auto overscroll-contain rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] shadow-lg">
    {loading || error || !candidates.length ? <p role="status" className="px-3 py-2.5 text-sm text-[var(--foreground-muted)]">
      {loading ? '正在查找…' : error ? '查找失败，请稍后再试' : query ? '没有匹配的用户' : '没有可提及的好友，试试输入昵称'}
    </p> : null}
    {candidates.map((candidate, i) => <button id={id + '-' + i} key={candidate.id} type="button" role="option"
      aria-selected={i === index} tabIndex={-1}
      onPointerDown={event => {
        event.preventDefault()
        touch.current = event.pointerType === 'touch' ? { pointerId: event.pointerId, id: candidate.id, x: event.clientX, y: event.clientY } : null
      }}
      onPointerCancel={() => { touch.current = null }}
      onPointerUp={event => {
        const start = touch.current
        touch.current = null
        if (!start || start.id !== candidate.id || start.pointerId !== event.pointerId ||
          Math.hypot(start.x - event.clientX, start.y - event.clientY) > 9) return
        // WebKit may intentionally omit a synthetic click after a cancelled
        // pointer down. Handle an actual tap, but not a scroll gesture.
        handledTap.current = { id: candidate.id, at: Date.now() }
        onPick(candidate)
      }}
      onClick={() => {
        if (handledTap.current?.id === candidate.id && Date.now() - handledTap.current.at < 400) return
        onPick(candidate)
      }}
      className="flex min-h-11 w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-[var(--navigation-active)] aria-selected:bg-[var(--navigation-active)]">
      <span className="grid size-7 shrink-0 place-items-center"><SafeAvatar src={candidate.avatarUrl} uid={candidate.uid} name={candidate.displayName} className="h-full w-full rounded-full" frameOutset={3} /></span>
      <span className="min-w-0 break-all text-sm font-semibold leading-snug">{candidate.displayName}</span>
    </button>)}
  </div>
  // Browsers lacking native popovers still avoid clipping by positioned ancestors.
  return typeof HTMLElement !== 'undefined' && !('showPopover' in HTMLElement.prototype)
    ? createPortal(popup, input.current?.closest('dialog[open]') ?? document.body) : popup
}
