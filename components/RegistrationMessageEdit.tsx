'use client'

import { useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmojiPicker } from '@/components/EmojiPicker'
import { CHECK_IN_MESSAGE_MAX_LENGTH } from '@/lib/checkin-message-constants'

export function RegistrationMessageEdit({ id, message, dateKey, onSaved, onUnavailable }: Readonly<{
  id: string
  message: string
  dateKey: string
  onSaved: (content: string, editedAt: string) => void
  onUnavailable: (notice: string) => void
}>) {
  const input = useRef<HTMLTextAreaElement>(null)
  const pending = useRef(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(message)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    if (!confirm || pending.current || !draft.trim()) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/daily-messages/' + encodeURIComponent(id), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: draft }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok && ['EDIT_ALREADY_USED', 'MESSAGE_NOT_ELIGIBLE', 'MESSAGE_NOT_FOUND', 'FORBIDDEN'].includes(data?.code)) {
        onUnavailable(data?.message || '这条留言现在无法编辑。')
        return
      }
      const record = data?.dailyMessage
      if (!res.ok || typeof record?.content !== 'string' || typeof record?.editedAt !== 'string') throw new Error(data?.message || '留言修改失败，请稍后重试')
      setConfirm(false)
      setEditing(false)
      onSaved(record.content, record.editedAt)
      window.dispatchEvent(new CustomEvent('checkin:messages-changed', { detail: { messageId: id, date: dateKey } }))
      try { window.localStorage.setItem('checkin:last-updated', dateKey + ':' + Date.now()) } catch {}
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '留言修改失败，请稍后重试')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  if (!editing) return <button type="button" className="registration-subtle-button" onClick={() => { setDraft(message); setError(''); setEditing(true) }}>编辑留言</button>
  return <form className="registration-edit" onSubmit={(event) => {
    event.preventDefault()
    if (!draft.trim()) { setError('留言不能为空'); return }
    setError('')
    setConfirm(true)
  }}>
    <label htmlFor="registration-edited-note">编辑今日留言</label>
    <textarea id="registration-edited-note" className="registration-note" ref={input} autoFocus value={draft} rows={3} maxLength={CHECK_IN_MESSAGE_MAX_LENGTH} disabled={busy || confirm} onChange={(event) => { setDraft(event.target.value); setError('') }}/>
    <div className="registration-note-meta"><EmojiPicker textareaRef={input} value={draft} onChange={setDraft} maxLength={CHECK_IN_MESSAGE_MAX_LENGTH} disabled={busy || confirm}/><small>{draft.length}/{CHECK_IN_MESSAGE_MAX_LENGTH}</small></div>
    {error && !confirm ? <p role="alert" className="registration-error">{error}</p> : null}
    <div className="registration-edit-actions">
      <button type="button" className="registration-subtle-button" disabled={busy} onClick={() => setEditing(false)}>取消编辑</button>
      <button type="submit" className="registration-subtle-button" disabled={busy}>提交修改</button>
    </div>
    <ConfirmDialog open={confirm} title="确认修改留言？" description="今日挂号留言只有一次编辑机会，确认后不能再次修改。" confirmLabel="确认修改" cancelLabel="继续编辑" loading={busy} error={error} onCancel={() => { setError(''); setConfirm(false) }} onConfirm={() => void save()}/>
  </form>
}
