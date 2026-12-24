'use client'

import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { FEEDBACK_ALLOWED_IMAGE_TYPES, FEEDBACK_MAX_ATTACHMENTS, FEEDBACK_MAX_FILE_SIZE } from '@/lib/feedback'
import { ImageEditor } from '@/components/ImageEditor'
import { createUUID } from '@/lib/utils/uuid'

export type UploadedFeedbackAttachment = { url: string; mimeType?: string | null }
type UploadItem = {
  id: string
  file: File
  previewUrl: string
  status: 'waiting' | 'uploading' | 'success' | 'failed'
  uploaded?: UploadedFeedbackAttachment
  error?: string
}

export function FeedbackImageUploader({ onChange, onBusyChange, disabled = false }: {
  onChange: (attachments: UploadedFeedbackAttachment[]) => void
  onBusyChange: (busy: boolean) => void
  disabled?: boolean
}) {
  const [items, setItems] = useState<UploadItem[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const itemsRef = useRef(items)
  const onChangeRef = useRef(onChange)
  const onBusyChangeRef = useRef(onBusyChange)
  const editingRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  onChangeRef.current = onChange
  onBusyChangeRef.current = onBusyChange

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      itemsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl))
    }
  }, [])

  function applyItems(rows: UploadItem[], editing = editingRef.current) {
    if (!mountedRef.current) return
    itemsRef.current = rows
    editingRef.current = editing
    onBusyChangeRef.current(rows.some((item) => item.status !== 'success') || Boolean(editing))
    onChangeRef.current(rows.flatMap((item) => item.status === 'success' && item.uploaded ? [item.uploaded] : []))
    setItems(rows)
    setEditingId(editing)
  }

  async function uploadItem(item: UploadItem) {
    const active = itemsRef.current.find((row) => row.id === item.id)
    if (!active || (active.status !== 'waiting' && active.status !== 'failed')) return
    applyItems(itemsRef.current.map((row) => row.id === item.id ? { ...row, status: 'uploading', uploaded: undefined, error: undefined } : row))
    try {
      const body = new FormData()
      body.append('file', item.file)
      const original=item.file.size>FEEDBACK_MAX_FILE_SIZE?await (await import('@/lib/activity-gif-client')).uploadScopedLargeGif(item.file,'/api/uploads/feedback-image/chunks'):null
      if(item.file.size>FEEDBACK_MAX_FILE_SIZE&&!original)throw new Error('GIF 超出当前授权上传安全预算')
      const response = original?new Response(JSON.stringify({url:original,mimeType:'image/gif'}),{status:200}):await fetch('/api/uploads/feedback-image', { method: 'POST', body, cache: 'no-store' })
      const data = await response.json().catch(() => null) as { url?: string; mimeType?: string; message?: string; detail?: string } | null
      const fallbackMessage = process.env.NODE_ENV === 'development'
        ? `图片上传失败（HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}）`
        : '图片上传失败'
      if (!response.ok || !data?.url) throw new Error(data?.message || (process.env.NODE_ENV === 'development' ? data?.detail : '') || fallbackMessage)
      applyItems(itemsRef.current.map((row) => row.id === item.id ? { ...row, status: 'success', uploaded: { url: data.url!, mimeType: data.mimeType || item.file.type } } : row))
    } catch (reason) {
      applyItems(itemsRef.current.map((row) => row.id === item.id ? { ...row, status: 'failed', error: reason instanceof Error ? reason.message : '图片上传失败' } : row))
    }
  }

  function selectFiles(event: ChangeEvent<HTMLInputElement>) {
    if (disabled) return
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!files.length) return
    const remaining = FEEDBACK_MAX_ATTACHMENTS - itemsRef.current.length
    const accepted = files.slice(0, Math.max(0, remaining)).map((file) => {
      const error = !FEEDBACK_ALLOWED_IMAGE_TYPES.includes(file.type as typeof FEEDBACK_ALLOWED_IMAGE_TYPES[number])
        ? '仅支持 JPG、PNG、WEBP 或 GIF 图片'
        : file.size > FEEDBACK_MAX_FILE_SIZE&&file.type!=='image/gif' ? '单张图片不能超过 10MB' : undefined
      return {
        id: createUUID(), file, previewUrl: URL.createObjectURL(file),
        status: error ? 'failed' as const : 'waiting' as const, error,
      }
    })
    applyItems([...itemsRef.current, ...accepted])
    accepted.filter((item) => item.status === 'waiting').forEach((item) => void uploadItem(item))
  }

  function remove(id: string) {
    const target = itemsRef.current.find((item) => item.id === id)
    if (target) URL.revokeObjectURL(target.previewUrl)
    applyItems(itemsRef.current.filter((item) => item.id !== id), editingRef.current === id ? null : editingRef.current)
  }

  function completeEdit(id: string, editedFile: File) {
    const current = itemsRef.current.find((item) => item.id === id)
    if (!current) return
    const previewUrl = URL.createObjectURL(editedFile)
    URL.revokeObjectURL(current.previewUrl)
    const replacement: UploadItem = { ...current, file: editedFile, previewUrl, status: 'waiting', uploaded: undefined, error: undefined }
    applyItems(itemsRef.current.map((row) => row.id === id ? replacement : row), null)
    void uploadItem(replacement)
  }

  return <div className="space-y-3">
    <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-sky-50 px-4 py-2 text-sm font-black text-brand-700">
      选择图片
      <input type="file" accept={FEEDBACK_ALLOWED_IMAGE_TYPES.join(',')} multiple onChange={selectFiles} disabled={disabled} className="sr-only" />
    </label>
    <span className="ml-3 text-xs font-bold text-slate-500">已选择 {items.length} / {FEEDBACK_MAX_ATTACHMENTS}</span>
    {items.length ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {items.map((item) => <article key={item.id} className="overflow-hidden rounded-2xl border border-sky-100 bg-white">
        <img src={item.previewUrl} alt={item.file.name} className="h-24 w-full object-cover" />
        <div className="space-y-2 p-2 text-xs font-bold">
          <p className={item.status === 'failed' ? 'text-red-600' : item.status === 'success' ? 'text-emerald-600' : 'text-sky-700'}>
            {item.status === 'waiting' ? '等待上传' : item.status === 'uploading' ? '上传中…' : item.status === 'success' ? '上传成功' : item.error || '上传失败'}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => applyItems(itemsRef.current, item.id)} disabled={disabled || item.status === 'uploading'} className="text-brand-700 disabled:opacity-40">编辑</button>
            {item.status === 'failed' && !item.error?.startsWith('仅支持') && !item.error?.includes('10MB') ? <button type="button" onClick={() => void uploadItem(item)} disabled={disabled} className="text-brand-700">重试</button> : null}
            <button type="button" onClick={() => remove(item.id)} disabled={disabled} className="text-red-600">删除</button>
          </div>
        </div>
      </article>)}
    </div> : null}
    {editingId ? (() => {
      const target = items.find((item) => item.id === editingId)
      return target ? <ImageEditor file={target.file} onCancel={() => applyItems(itemsRef.current, null)} onComplete={(editedFile) => completeEdit(target.id, editedFile)} /> : null
    })() : null}
  </div>
}
