'use client'

import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { ImageEditor } from '@/components/ImageEditor'
import { activityGifAsyncCapability,uploadLargeActivityGif } from '@/lib/activity-gif-client'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { detectAvatarInputMotion } from '@/lib/dynamic-avatar-input'
import { isActivityImageMimeType, ACTIVITY_IMAGE_MAX_FILE_SIZE } from '@/lib/activity-image'

export type ActivityImageSelection = { file: File | null; removed: boolean }
export type ActivityImageUploadStatus = 'idle' | 'uploading' | 'success' | 'error'

async function activityInputMotion(file:File){
  if(file.size>ACTIVITY_IMAGE_MAX_FILE_SIZE){
    const header=String.fromCharCode(...new Uint8Array(await file.slice(0,6).arrayBuffer()))
    return /^GIF8[79]a$/.test(header)?'gif':'static'
  }
  return detectAvatarInputMotion(file)
}
export async function uploadActivityImage(file: File) {
  if(file.size>ACTIVITY_IMAGE_MAX_FILE_SIZE&&await activityInputMotion(file)==='gif'){
    const max=await activityGifAsyncCapability()
    if(!max||file.size>max)throw new Error('当前活动大GIF上传未开放或超出安全保护上限')
    return uploadLargeActivityGif(file)
  }
  const body = new FormData()
  body.append('file', file, file.name)
  const response = await fetch('/api/uploads/activity-image', { method: 'POST', body, credentials: 'same-origin', cache: 'no-store' })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.message || '图片上传失败，请稍后重试')
  if (typeof data?.url !== 'string' || !data.url) throw new Error('图片上传结果无效，请重试')
  return data.url as string
}

function fileError(file: File) {
  if (file.size<=ACTIVITY_IMAGE_MAX_FILE_SIZE && !isActivityImageMimeType(file.type)) return '仅支持 JPG、PNG、WebP 或 GIF 图片'

  if (file.size < 1) return '图片内容为空'
  return ''
}

export function ActivityImageUploader({ label, initialUrl, disabled = false, status = 'idle', resetSignal = 0, uploadLabel = '上传图片', replaceLabel = '重新选择', removeLabel = '移除', previewClassName = 'max-h-44 w-full rounded-lg object-cover', errorMessage = '', onSelectionChange }: Readonly<{
  label: string
  initialUrl?: string | null
  disabled?: boolean
  status?: ActivityImageUploadStatus
  resetSignal?: number
  uploadLabel?: string
  replaceLabel?: string
  removeLabel?: string
  previewClassName?: string
  errorMessage?: string
  onSelectionChange: (selection: ActivityImageSelection) => void
}>) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [selectedMotion,setSelectedMotion]=useState(false)
  const selectionVersion=useRef(0)
  const [editing, setEditing] = useState(false)
  const [selectionError, setSelectionError] = useState('')
  const originalUrl = initialUrl?.trim() || null

  useEffect(() => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = null
    setPreviewUrl(originalUrl ? publicImageVariantUrl(originalUrl, 'card') || originalUrl : null)
    selectionVersion.current++
    setSelectedFile(null)
    setSelectedMotion(false)
    setEditing(false)
    setSelectionError('')
  }, [originalUrl, resetSignal])

  useEffect(() => () => { selectionVersion.current++;if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current) }, [])

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const version=++selectionVersion.current
    const error = fileError(file)
    if (error) { setSelectionError(error); return }
    const motion=await activityInputMotion(file).catch(()=>null)
    if(version!==selectionVersion.current)return
    if(!motion||motion==='unsupported-motion'){setSelectionError('暂仅支持 GIF 动态图片，未转换原文件');return}
    if(file.size>ACTIVITY_IMAGE_MAX_FILE_SIZE){
      const max=motion==='gif'?await activityGifAsyncCapability():null
      if(version!==selectionVersion.current)return
      if(!max||file.size>max){setSelectionError('普通图片不能超过5MB；大GIF需要管理员异步上传能力');return}
    }
    const chosen=motion==='gif'&&file.type!=='image/gif'?new File([file],'activity.gif',{type:'image/gif'}):file
    if(objectUrlRef.current)URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current=URL.createObjectURL(chosen)
    setPreviewUrl(objectUrlRef.current)
    setSelectedFile(chosen);setSelectedMotion(motion==='gif');setEditing(false)
    setSelectionError('')
    onSelectionChange({file:chosen,removed:false})
  }

  function remove() {
    selectionVersion.current++
    setEditing(false)
    setSelectedFile(null);setSelectedMotion(false)
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = null
    setPreviewUrl(null)
    setSelectionError('')
    onSelectionChange({ file: null, removed: true })
  }

  function completeEdit(editedFile: File) {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = URL.createObjectURL(editedFile)
    setPreviewUrl(objectUrlRef.current)
    setSelectedFile(editedFile)
    setSelectedMotion(false)
    setEditing(false)
    onSelectionChange({ file: editedFile, removed: false })
  }

  const statusLabel = status === 'uploading' ? (selectedMotion&&selectedFile&&selectedFile.size>ACTIVITY_IMAGE_MAX_FILE_SIZE?'分片上传及原件验证中…':'上传中...') : status === 'success' ? '上传成功' : status === 'error' ? '上传失败' : ''
  return (
    <div className="space-y-2 rounded-xl border border-dashed border-sky-200 p-3 dark:border-slate-700">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-black text-slate-700 dark:text-slate-200">{label}</span>
        <button type="button" onClick={() => inputRef.current?.click()} disabled={disabled} className="rounded-full bg-sky-50 px-3 py-1.5 text-xs font-black text-brand-700 disabled:opacity-50 dark:bg-slate-800 dark:text-sky-200">{previewUrl ? replaceLabel : uploadLabel}</button>
        <input ref={inputRef} type="file" aria-label={`${label}上传文件`} accept="image/jpeg,image/png,image/webp,image/gif,.gif" onChange={selectFile} disabled={disabled} className="sr-only" />
        {previewUrl ? <button type="button" onClick={remove} disabled={disabled} className="rounded-full bg-red-50 px-3 py-1.5 text-xs font-black text-red-700 disabled:opacity-50 dark:bg-red-950/40 dark:text-red-200">{removeLabel}</button> : null}
        {previewUrl && selectedFile && !selectedMotion ? <button type="button" onClick={() => setEditing(true)} disabled={disabled || status === 'uploading'} className="rounded-full border border-sky-200 px-3 py-1.5 text-xs font-black text-brand-700 disabled:opacity-50 dark:border-slate-700 dark:text-sky-200">编辑</button> : null}
        {statusLabel ? <span role="status" className={`text-xs font-black ${status === 'error' ? 'text-red-600' : status === 'success' ? 'text-emerald-600' : 'text-sky-700'}`}>{statusLabel}</span> : null}
      </div>
      {previewUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={previewUrl} alt={`${label}预览`} className={previewClassName} />
      ) : <p className="text-xs font-bold text-slate-400">尚未上传。普通图片不超过 5MB；原件大 GIF 以管理员上传能力为准。</p>}
      {selectionError ? <p role="alert" className="text-xs font-bold text-red-600">{selectionError}</p> : null}
      {errorMessage ? <p role="alert" className="text-xs font-bold text-red-600">{errorMessage}</p> : null}
      {editing && selectedFile && !selectedMotion ? <ImageEditor file={selectedFile} onCancel={() => setEditing(false)} onComplete={completeEdit} /> : null}
    </div>
  )
}
