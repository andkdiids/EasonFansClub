'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { MAX_PROFILE_POST_GROUP_DESCRIPTION_LENGTH, type ProfilePostGroupView, type ProfilePostGroupVisibility } from '@/lib/profile-post-groups'
import styles from './ProfileCollectionDialog.module.css'

export function ProfileCollectionDialog({open,title,busy=false,onClose,children}: Readonly<{
  open: boolean; title: string; busy?: boolean; onClose: () => void; children: ReactNode
}>) {
  const element = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const titleId = useId()

  useEffect(() => {
    const node = element.current
    if (!open || !node) return
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    node.showModal()
    return () => {
      if (node.open) node.close()
      trigger.current?.focus({preventScroll:true})
      trigger.current = null
    }
  }, [open])

  if (!open) return null
  return <dialog ref={element} data-scroll-boundary="modal" aria-labelledby={titleId} className={styles.dialog}
    onCancel={(event) => { event.preventDefault(); if(!busy) onClose() }}>
    <header className={styles.header}>
      <h2 id={titleId}>{title}</h2>
      <button type="button" aria-label="关闭" disabled={busy} onClick={onClose}>×</button>
    </header>
    {children}
  </dialog>
}

export function ProfileCollectionCreateDialog({open,onClose,onCreated}: Readonly<{
  open: boolean; onClose: () => void; onCreated: (group: ProfilePostGroupView) => void
}>) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [visibility, setVisibility] = useState<ProfilePostGroupVisibility>('PUBLIC')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)

  async function submit() {
    if (lock.current || !name.trim()) return
    lock.current = true
    setPending(true)
    setError('')
    try {
      const response = await fetch('/api/profile/post-groups', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:name.trim(),description,visibility}),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body?.group?.id) throw new Error(typeof body?.message === 'string' ? body.message : '合集创建失败，请重试。')
      setName('')
      setDescription('')
      setVisibility('PUBLIC')
      onCreated(body.group as ProfilePostGroupView)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '合集创建失败，请重试。')
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return <ProfileCollectionDialog open={open} title="新建合集" busy={pending} onClose={onClose}>
    <form className={styles.form} onSubmit={event => { event.preventDefault(); void submit() }} aria-busy={pending}>
      <div className={styles.scroll}>
        <label>合集名称<input required value={name} maxLength={20} disabled={pending} onChange={event=>setName(event.currentTarget.value)} placeholder="输入合集名称" /></label>
        <label>合集简介<textarea rows={3} value={description} maxLength={MAX_PROFILE_POST_GROUP_DESCRIPTION_LENGTH} disabled={pending} onChange={event=>setDescription(event.currentTarget.value)} placeholder="选填" /></label>
        <fieldset disabled={pending}>
          <legend>可见范围</legend>
          <div className={styles.options}>
            <button type="button" aria-pressed={visibility==='PUBLIC'} onClick={()=>setVisibility('PUBLIC')}>公开</button>
            <button type="button" aria-pressed={visibility==='PRIVATE'} onClick={()=>setVisibility('PRIVATE')}>仅自己可见</button>
          </div>
        </fieldset>
        {error && <p role="alert" className={styles.error}>{error}</p>}
      </div>
      <footer className={styles.actions}>
        <button type="button" onClick={onClose} disabled={pending}>取消</button>
        <button type="submit" data-primary disabled={pending || !name.trim()}>{pending ? '创建中…' : '创建'}</button>
      </footer>
    </form>
  </ProfileCollectionDialog>
}
