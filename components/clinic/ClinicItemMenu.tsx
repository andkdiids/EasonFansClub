'use client'

import { useEffect, useRef, useState } from 'react'

/**
 * 门诊内容（病历 / 会诊）的「···」操作菜单。
 *
 * 设计约束：
 * - 复用原有「···」入口，不新增常驻按钮；菜单内固定包含「举报」，
 *   当 canDelete 为真时追加「删除」入口（管理员为删除任意内容）。
 * - 使用普通 div + state 渲染，绝不调用 showModal()，因此旧版 iOS Safari /
 *   微信 WKWebView（无 HTMLDialogElement）也能正常展开、点击与关闭。
 * - 点击外部或 Escape 关闭；打开期间不会触发底层内容的事件。
 */
export function ClinicItemMenu({
  ariaLabel,
  canDelete,
  deleteLabel,
  onReport,
  onDelete,
  onEdit,
}: Readonly<{
  ariaLabel: string
  canDelete: boolean
  deleteLabel: string
  onReport: () => void
  onDelete: () => void
  onEdit?: () => void
}>) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function handlePointer(event: MouseEvent | TouchEvent) {
      const root = rootRef.current
      if (root && event.target instanceof Node && !root.contains(event.target)) setOpen(false)
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') { setOpen(false); triggerRef.current?.focus() }
    }
    document.addEventListener('mousedown', handlePointer)
    document.addEventListener('touchstart', handlePointer)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handlePointer)
      document.removeEventListener('touchstart', handlePointer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  return (
    <div className="clinic-item-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="clinic-more-button"
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        ···
      </button>
      {open ? (
        <div className="clinic-item-menu-panel" role="menu">
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onReport() }}>举报</button>
          {onEdit ? <button type="button" role="menuitem" onClick={() => { setOpen(false); onEdit() }}>编辑正文</button> : null}
          {canDelete ? (
            <button type="button" role="menuitem" className="clinic-item-menu-danger" onClick={() => { setOpen(false); onDelete() }}>{deleteLabel}</button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
