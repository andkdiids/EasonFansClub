'use client'

import { useRef, useState } from 'react'

export function ClinicEditForm({ endpoint, onSaved, onClose }: Readonly<{ endpoint: string; onSaved: () => Promise<void>; onClose?: () => void }>) {
  const [open, setOpen] = useState(Boolean(onClose))
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const lock = useRef(false)

  async function save() {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setError('')
    try {
      const response = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: draft }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.message || '保存失败，请重试。')
      setOpen(false)
      setDraft('')
      await onSaved()
      onClose?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存失败，请重试。')
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return <div>
    <button className="clinic-text-link" type="button" onClick={() => { if (onClose) onClose(); else setOpen(!open) }} disabled={pending}>
      {open ? '取消编辑' : '编辑正文'}
    </button>
    {open ? <div className="clinic-composer-section">
      <textarea rows={4} value={draft} onChange={event => setDraft(event.target.value)} aria-label="新的正文" placeholder="填写完整的新正文" />
      <button className="clinic-primary-button" type="button" disabled={pending || !draft.trim()} onClick={() => void save()}>保存修改</button>
    </div> : null}
    {error ? <p role="status">{error}</p> : null}
  </div>
}
