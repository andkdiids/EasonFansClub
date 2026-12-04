'use client'

import { createPortal } from 'react-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ProfileSettingsForm, type InitialProfile } from './ProfileSettingsForm'

export function ProfileEditorDrawer({
  initialOpen = false,
  initialProfile,
  hideTrigger = false,
}: {
  initialOpen?: boolean
  initialProfile: InitialProfile
  hideTrigger?: boolean
}) {
  const [isOpen, setIsOpen] = useState(initialOpen)
  const [mounted, setMounted] = useState(false)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLElement>(null)
  const editorState = useRef({ dirty: false, busy: false })
  const [preventUnload, setPreventUnload] = useState(false)
  const updateEditorState = useCallback((dirty: boolean, busy: boolean) => {
    editorState.current = { dirty, busy }
    setPreventUnload(dirty || busy)
  }, [])
  const editQueryConsumedRef = useRef(false)

  const replaceEditQuery = useCallback((open: boolean) => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (open) url.searchParams.set('edit', '1')
    else url.searchParams.delete('edit')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])

  const closeEditor = useCallback(() => {
    setIsOpen(false)
    updateEditorState(false, false)
    replaceEditQuery(false)
  }, [replaceEditQuery, updateEditorState])

  const confirmLeave = useCallback(() => !editorState.current.busy && (!editorState.current.dirty || window.confirm('放弃未保存的资料修改吗？')), [])
  const cancelEditor = useCallback(() => { if (confirmLeave()) closeEditor() }, [closeEditor, confirmLeave])

  useEffect(() => {
    if (!isOpen || !preventUnload) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [isOpen, preventUnload])

  useEffect(() => setMounted(true), [])

  // 新版主页头像菜单的「更换头像」：直接打开同一个编辑器并滚到头像区块，
  // 不重复实现头像选择/裁剪/上传。
  useEffect(() => {
    const openFromProfile = (event: Event) => {
      const section = (event as CustomEvent<{ section?: string }>).detail?.section
      setIsOpen(true)
      if (section !== 'avatar') return
      window.setTimeout(() => {
        const node = document.querySelector<HTMLElement>('[data-profile-avatar-section]')
        node?.scrollIntoView({ block: 'center' })
        node?.querySelector<HTMLInputElement>('input[type="file"]')?.click()
      }, 260)
    }
    window.addEventListener('ecfc-open-profile-editor', openFromProfile)
    return () => window.removeEventListener('ecfc-open-profile-editor', openFromProfile)
  }, [])

  useEffect(() => {
    if (!initialOpen) {
      editQueryConsumedRef.current = false
      return
    }
    if (editQueryConsumedRef.current) return

    // `?edit=1` is an entry command, not the source of truth for the drawer.
    // Consume it once so a route refresh/query cleanup cannot reset an already
    // open editor back to false.
    editQueryConsumedRef.current = true
    setIsOpen(true)
    replaceEditQuery(false)
  }, [initialOpen, replaceEditQuery])

  useEffect(() => {
    if (!isOpen) return
    const root = document.documentElement
    const body = document.body
    const scrollY = window.scrollY
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const editorUrl = location.href
    const rootOverflow = root.style.overflow
    const bodyOverflow = body.style.overflow
    const bodyPosition = body.style.position
    const bodyTop = body.style.top
    const bodyWidth = body.style.width

    root.dataset.profileEditorOpen = 'true'
    root.style.overflow = 'hidden'
    body.style.overflow = 'hidden'
    body.style.position = 'fixed'
    body.style.top = `-${scrollY}px`
    body.style.width = '100%'
    window.requestAnimationFrame(() => closeButtonRef.current?.focus())

    const onKeyDown = (event: KeyboardEvent) => {
      const modal = drawerRef.current?.querySelector<HTMLElement>('section[aria-modal="true"]')
      if (event.key === 'Escape' && !event.defaultPrevented && !modal) { event.preventDefault(); cancelEditor(); return }
      if (event.key !== 'Tab') return
      const scope = modal || drawerRef.current
      if (!scope) return
      const focusable = [...scope.querySelectorAll<HTMLElement>('a[href],button,input,textarea,select,[tabindex]')]
        .filter((node) => !node.matches(':disabled,[tabindex="-1"]') && node.getClientRects().length)
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!scope.contains(document.activeElement) || (event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    const onLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return
      const link = event.target.closest<HTMLAnchorElement>('a[href]')
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return
      const next = new URL(link.href, location.href)
      if (next.origin !== location.origin || (next.pathname === location.pathname && next.search === location.search)) return
      if (!confirmLeave()) { event.preventDefault(); event.stopPropagation() }
      else updateEditorState(false, false)
    }
    const onBack = (event: PopStateEvent) => {
      if (location.href === editorUrl) return
      if (!confirmLeave()) {
        event.stopImmediatePropagation()
        window.history.pushState(window.history.state, '', editorUrl)
      } else {
        updateEditorState(false, false)
        setIsOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('click', onLink, true)
    window.addEventListener('popstate', onBack, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('click', onLink, true)
      window.removeEventListener('popstate', onBack, true)
      delete root.dataset.profileEditorOpen
      root.style.overflow = rootOverflow
      body.style.overflow = bodyOverflow
      body.style.position = bodyPosition
      body.style.top = bodyTop
      body.style.width = bodyWidth
      window.scrollTo({ top: scrollY, left: 0, behavior: 'auto' })
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
    }
  }, [cancelEditor, confirmLeave, isOpen, updateEditorState])

  function openEditor() {
    setIsOpen(true)
    replaceEditQuery(true)
  }

  const drawer = mounted && isOpen
    ? createPortal(
      <div className="profile-editor-overlay profile-edit-studio fixed inset-0 z-[var(--layer-dialog)] overflow-hidden bg-slate-950/65">
        <aside
          ref={drawerRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-editor-title"
          className="profile-editor-drawer flex h-full min-h-0 w-full flex-col overflow-hidden"
        >
          <div className="profile-editor-header flex shrink-0 items-center justify-between border-b px-5 py-4">
            <div className="min-w-0">
              <h2 id="profile-editor-title" className="text-xl font-black text-brand-950">编辑资料</h2>
              <p className="profile-edit-header-text">预览你的个人主页，并管理现有资料。</p>
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={cancelEditor}
              className="relative z-10 min-h-11 shrink-0 rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-black text-[var(--primary)] hover:bg-[var(--surface-subtle)]"
            >
              关闭
            </button>
          </div>
          <div className="profile-editor-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
            <ProfileSettingsForm initialProfile={initialProfile} onCancel={cancelEditor} onEditorStateChange={updateEditorState} />
          </div>
        </aside>
      </div>,
      document.body,
    )
    : null

  return (
    <>
      {hideTrigger ? null : (
        <button type="button" onClick={openEditor} className="h-11 rounded-sm border border-white/25 bg-slate-950/30 px-4 text-center text-sm font-black text-white transition hover:bg-slate-950/42">
          编辑资料
        </button>
      )}
      {drawer}
    </>
  )
}
