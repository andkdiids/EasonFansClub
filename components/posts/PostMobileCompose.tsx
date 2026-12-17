'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { POST_DRAFT_MAX_TITLE_LENGTH } from '@/lib/post-draft'
import { composerTitle } from './PostComposerHeader'
import styles from './PostMobileCompose.module.css'

export function ComposerTitleField({ value, onChange, mobile, visible }: Readonly<{ value: string; onChange: (value: string) => void; mobile: boolean; visible: boolean }>) {
  const field = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const element = field.current
    if (!element || !mobile || !visible) return
    let width = element.clientWidth
    const resize = () => {
      // A hidden compose step stays mounted. Measure only when it becomes visible.
      if (!element.clientWidth) return
      element.style.height = 'auto'
      element.style.height = (element.scrollHeight + element.offsetHeight - element.clientHeight) + 'px'
    }
    resize()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      const nextWidth = element.clientWidth
      if (width === nextWidth) return
      width = nextWidth
      resize()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [mobile, value, visible])
  if (!mobile) return <input value={value} onChange={event => onChange(event.target.value)} className={composerTitle} placeholder="请输入帖子标题" />
  return <textarea ref={field} value={value} maxLength={POST_DRAFT_MAX_TITLE_LENGTH} rows={1} className={styles.title}
    placeholder="请输入标题"
    onKeyDown={event => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) event.preventDefault()
    }}
    onChange={event => onChange(event.nativeEvent instanceof InputEvent && event.nativeEvent.isComposing
      ? event.target.value : event.target.value.replace(/[\r\n]+/g, ' '))}
    onCompositionEnd={event => {
      const normalized = event.currentTarget.value.replace(/[\r\n]+/g, ' ')
      if (normalized !== value) onChange(normalized)
    }} />
}

const transientNotices = new Set(['已保存', '草稿已保存', '已恢复云端草稿', '已使用云端最新草稿', '已恢复本机编辑草稿', '编辑草稿已存于本机'])

export function useMobileDraftNotice(status: string, mobile: boolean) {
  const [dismissed, setDismissed] = useState('')
  useEffect(() => {
    setDismissed('')
    if (!mobile || !transientNotices.has(status)) return
    const timeout = window.setTimeout(() => setDismissed(status), 2200)
    return () => window.clearTimeout(timeout)
  }, [mobile, status])
  return mobile && transientNotices.has(status) && dismissed === status ? '' : status
}
