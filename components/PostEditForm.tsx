'use client'

import type { RejectedPostRecoveryScope } from '@/lib/rejected-post-retention'

import { webAccountDocumentDraftGuard,type AccountDraftStatus } from '@/lib/web-account-draft-guard'
import { AccountMediaImage, AccountMediaVideo } from '@/components/WebAccountMedia'
import { projectComposerSlots, useComposerMediaSlots } from '@/components/posts/useComposerMediaSlots'
import { ComposerTitleField, useMobileDraftNotice } from '@/components/posts/PostMobileCompose'
import styles from '@/components/posts/PostMobileCompose.module.css'
import { DesktopImageDropHint, useDesktopImageDrop } from '@/components/DesktopImageDrop'
import { MAX_DESKTOP_PHOTO_DROP_FILES } from '@/lib/desktop-image-drop'
import { MobilePostActionBar, MobilePostWorkflowHeader, MobilePostMediaStage, MobilePostMediaStrip, useMobilePostWorkflow, withWorkflowPhotos, withWorkflowVideos } from '@/components/posts/PostMobileWorkflow'

import { ComposerChoiceList, PostComposerValueSetting, PostComposerSettings, PostComposerHeader, composerTool, composerLabel, composerPanel, composerSection, composerSubmit } from '@/components/posts/PostComposerHeader'
import { toLivePhotoMarker } from '@/lib/live-photo-markers'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PostComposerVideos, type WorkflowVideosState, type PostComposerVideosHandle } from '@/components/posts/PostComposerVideos'
import { postVideoSourcesFromCover, parseRequestedWebPostVideoIds } from '@/lib/web-post-video-references'
import { ContentImageUploader, type WorkflowPhoto, type ContentImageUploaderHandle } from '@/components/ContentImageUploader'
import { LivePhotoSurface } from '@/components/live-photo/LivePhotoSurface'
import { RichTextEditor } from '@/components/posts/RichTextEditor'
import { PostTopicPicker } from '@/components/posts/PostTopicPicker'
import { MAX_CONTENT_IMAGES } from '@/lib/content-images'
import { notifyForumDiscoveryFeedChanged } from '@/lib/forum-discovery-session'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { validateRichPostContent, type RichTextContent } from '@/lib/rich-text'

export type ExistingMedia = { id: string; url: string; broken: boolean; livePhotoId?: string | null }
export type EditableBoard = { id: string; name: string; slug: string }
export type ExistingTopic = { id: string; name: string }

export function PostEditForm({
  postId,
  viewerId,
  canEditVideoAttachments = false,
  revision,
  attachmentRevision,
  detailHref,
  initialTitle,
  initialContent,
  initialRichContent,
  initialBoardId,
  initialVisibility = 'PUBLIC',
  boards,
  initialMedia,
  initialTopics,
  recovery,
  mobileWorkflow = false,
}: Readonly<{
  postId: string
  viewerId: string
  canEditVideoAttachments?: boolean
  revision: string
  attachmentRevision?: string
  detailHref: string
  initialTitle: string
  initialContent: string
  initialRichContent?: unknown | null
  initialBoardId: string
  initialVisibility?: 'PUBLIC' | 'PRIVATE'
  boards: EditableBoard[]
  initialMedia: ExistingMedia[]
  initialTopics: ExistingTopic[]
  recovery?: { scope: RejectedPostRecoveryScope; sourceToken: string; attachmentIds: string[]; orderedAttachmentIds: string[]; removedIds: string[] }
  mobileWorkflow?: boolean
}>) {
  const router = useRouter()
  const workflow = useMobilePostWorkflow('compose', mobileWorkflow)
  const imagesUploaderRef = useRef<ContentImageUploaderHandle>(null)
  const videosUploaderRef = useRef<PostComposerVideosHandle>(null)
  const [workflowVideos, setWorkflowVideos] = useState<WorkflowVideosState>({ items: [], error: '' })
  const [videoPickerEnabled, setVideoPickerEnabled] = useState(false)
  const [workflowPhotos, setWorkflowPhotos] = useState<WorkflowPhoto[]>([])
  const [workflowHasPendingImages, setWorkflowHasPendingImages] = useState(false)
  const [formatToolsOpen, setFormatToolsOpen] = useState(false)
  const submitGuard = useRef(false)
  const [title, setTitle] = useState(initialTitle)
  const [content, setContent] = useState(initialContent)
  const [richContent, setRichContent] = useState<RichTextContent | null>(() => {
    const result = validateRichPostContent(initialRichContent)
    return result.valid ? result.value : null
  })
  const [boardId, setBoardId] = useState(initialBoardId)
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>(initialVisibility)
  const initialMediaOrder = useMemo(() => recovery ? recovery.orderedAttachmentIds.flatMap(id => initialMedia.some(item => item.id === id) ? [id] : []) : initialMedia.map(item => item.id), [initialMedia, recovery])
  const [media, setMedia] = useState(() => {
    if (!recovery) return initialMedia.map(item => ({ ...item, removed: false }))
    const byId = new Map(initialMedia.map(item => [item.id, item]))
    return [...initialMediaOrder, ...recovery.removedIds].flatMap(id => {
      const item = byId.get(id)
      return item ? [{ ...item, removed: recovery.removedIds.includes(id) }] : []
    })
  })
  const [recoveryVersion, setRecoveryVersion] = useState(recovery?.scope.version ?? null)
  const [addImageUrls, setAddImageUrls] = useState<string[]>([])
  const [addVideoAssetIds, setAddVideoAssetIds] = useState<string[]>([])
  const [videosBusy, setVideosBusy] = useState(false)
  const videosBusyRef = useRef(false)
  const [topicNames, setTopicNames] = useState(initialTopics.map((topic) => topic.name))
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [imagesUploading, setImagesUploading] = useState(false)
  const [draftReady, setDraftReady] = useState(false)
  const [draftStatus, setDraftStatus] = useState('')
  const shownDraftStatus = useMobileDraftNotice(draftStatus, workflow.mobile && workflow.step === 'compose')
  const [photoOpen, setPhotoOpen] = useState(false)
  const [topicOpen, setTopicOpen] = useState(false)
  const draftKey = 'ecfc:post-edit:v1:' + encodeURIComponent(viewerId) + ':' + encodeURIComponent(postId) + (recovery ? ':' + recovery.scope.rejectedAt : '')
  const orderedEditing = Boolean(attachmentRevision) && mobileWorkflow && canEditVideoAttachments && process.env.NEXT_PUBLIC_POST_COMPOSER_MEDIA_ORDER === '1'
  const mediaSlots = useComposerMediaSlots(orderedEditing ? initialMediaOrder : [])
  const restoreSlots = mediaSlots.restore
  const existingById = new Map(media.map(item=>[item.id,item]))
  const existingIds = media.filter(item=>!item.removed).map(item=>item.id)
  const projected = orderedEditing ? projectComposerSlots(mediaSlots.slots,[...existingIds,...addImageUrls],addVideoAssetIds) : null
  const editLayout = projected?.exact && attachmentRevision ? {
    attachmentOrder: {version:1 as const, revision:attachmentRevision, kinds:projected.arranged.map(slot=>slot.kind === 'V' ? 'V' : existingById.has(slot.value) ? 'E' : 'I').join(''),
      existingIds:projected.arranged.filter(slot=>slot.kind === 'I' && existingById.has(slot.value)).map(slot=>slot.value)},
    addImageUrls: projected.arranged.filter(slot=>slot.kind === 'I' && !existingById.has(slot.value)).map(slot=>slot.value),
    addVideoAssetIds: projected.ordered.videoAssetIds,
  } : null
  const finished = useRef(false)
  const lastPersisted = useRef<string | null>(null)
  const initialKey = useRef<string | null>(null)
  const payloadKey = JSON.stringify({
    title, content, richContent, boardId, visibility,
    removedIds: media.filter((item) => item.removed).map((item) => item.id),
    addImageUrls, topicNames, ...(addVideoAssetIds.length ? { addVideoAssetIds } : {}),
    ...(editLayout ? {attachmentOrder:editLayout.attachmentOrder,addImageUrls:editLayout.addImageUrls,addVideoAssetIds:editLayout.addVideoAssetIds} : {}),
  })
  if (initialKey.current === null) initialKey.current = payloadKey
  const snapshot = useRef(payloadKey)
  snapshot.current = payloadKey

  useEffect(() => {
    if (orderedEditing) restoreSlots(initialMediaOrder,[])
    try {
      const raw = window.localStorage.getItem(draftKey)
      if (!recovery && raw && raw.length <= 384 * 1024) {
        const { data, savedFor, savedAt } = JSON.parse(raw)
        const isStrings = (value: unknown, max: number): value is string[] =>
          Array.isArray(value) && value.length <= max && value.every((item) => typeof item === 'string')
        if (savedFor === revision && Number.isFinite(savedAt) && savedAt <= Date.now()
          && savedAt > Date.now() - 7 * 24 * 60 * 60 * 1000
          && data && typeof data.title === 'string' && typeof data.content === 'string'
          && isStrings(data.removedIds, MAX_CONTENT_IMAGES + 3) && isStrings(data.addImageUrls, MAX_CONTENT_IMAGES)
          && isStrings(data.topicNames, 30) && boards.some((board) => board.id === data.boardId)
          && (data.visibility === 'PUBLIC' || data.visibility === 'PRIVATE')) {
          const rich = validateRichPostContent(data.richContent)
          if (data.richContent != null && !rich.valid) throw new Error('draft invalid')
          lastPersisted.current = JSON.stringify(data)
          setTitle(data.title)
          setContent(data.content)
          setRichContent(rich.valid ? rich.value : null)
          setBoardId(data.boardId)
          setVisibility(data.visibility)
          setMedia((items) => items.map((item) => ({ ...item, removed: (canEditVideoAttachments || !postVideoSourcesFromCover(item.url)) && data.removedIds.includes(item.id) })))
          setAddImageUrls(data.addImageUrls)
          let restoredVideos: string[] = []
          try { if (canEditVideoAttachments) restoredVideos = parseRequestedWebPostVideoIds(data.addVideoAssetIds) } catch { /* Unusable local data. */ }
          setAddVideoAssetIds(restoredVideos)
          if (orderedEditing) {
            const kept = initialMedia.filter(item=>!data.removedIds.includes(item.id)).map(item=>item.id)
            const order = data.attachmentOrder
            if (order?.version===1 && order.revision===attachmentRevision && isStrings(order.existingIds,12) &&
                order.existingIds.length===kept.length && new Set(order.existingIds).size===kept.length && order.existingIds.every((id:string)=>kept.includes(id)) &&
                typeof order.kinds==='string' && !/[^EIV]/.test(order.kinds) &&
                order.kinds.length===kept.length+data.addImageUrls.length+restoredVideos.length &&
                [...order.kinds].filter(kind=>kind==='E').length===kept.length && [...order.kinds].filter(kind=>kind==='I').length===data.addImageUrls.length) {
              let e=0,i=0
              const images=[...order.kinds].flatMap(kind=>kind==='E' ? [order.existingIds[e++]] : kind==='I' ? [data.addImageUrls[i++]] : [])
              restoreSlots(images,restoredVideos,{version:1,kinds:order.kinds.replaceAll('E','I')})
            } else restoreSlots([...kept,...data.addImageUrls],restoredVideos)
          }
          setTopicNames(data.topicNames)
          setDraftStatus('已恢复本机编辑草稿')
        } else {
          setDraftStatus('帖子已更新或草稿已过期，未覆盖最新内容。')
        }
      }
    } catch {
      setDraftStatus('本机草稿不可用')
    }
    setDraftReady(true)
  }, [attachmentRevision, boards, canEditVideoAttachments, draftKey, initialMedia, initialMediaOrder, orderedEditing, recovery, restoreSlots, revision])

  const cacheEditDraft = useCallback(() => {
    if (finished.current) return true
    if (recovery) return false
    const value = snapshot.current
    try {
      if (value === initialKey.current) {
        if (lastPersisted.current !== null) window.localStorage.removeItem(draftKey)
        lastPersisted.current = null
        return true
      }
      const serialized = JSON.stringify({ data: JSON.parse(value), savedFor: revision, savedAt: Date.now() })
      if (serialized.length > 384 * 1024) return false
      window.localStorage.setItem(draftKey, serialized)
      lastPersisted.current = value
      return true
    } catch {
      return false
    }
  }, [draftKey, recovery, revision])


  // A switch may persist a private local edit draft; it must never submit
  // the edit (which would publish changes). Upload/crop work not yet committed
  // to the editor model remains busy until it is safe to save.
  const accountEditCallbacks=useRef({status:():AccountDraftStatus=>'busy',save:async():Promise<boolean>=>false,recoverLocal:async():Promise<boolean>=>false,discard:():boolean=>false,fingerprint:():string=>''})
  accountEditCallbacks.current={
    status:()=>{
      if(finished.current)return 'clean'
      const upload=imagesUploaderRef.current?.getUploadState()
      if(!draftReady||submitGuard.current||videosBusyRef.current||imagesUploading||workflowHasPendingImages||upload?.blocked||upload?.pendingCount||videosUploaderRef.current?.hasLocalOnlyVideo())return 'busy'
      return snapshot.current===lastPersisted.current||(snapshot.current===initialKey.current&&lastPersisted.current===null)?'clean':'unsaved'
    },
    save:async()=>recovery?saveRecoveryDraft():cacheEditDraft(),
    recoverLocal:async()=>{
      // Recovery scope is version-bound server data; never invent an offline save.
      if(recovery||accountEditCallbacks.current.status()!=='unsaved')return false
      try{
        const raw=window.localStorage.getItem(draftKey)
        if(raw){const saved=JSON.stringify(JSON.parse(raw).data);if(saved!==lastPersisted.current&&saved!==snapshot.current)return false}
        if(!cacheEditDraft())return false
        const stored=window.localStorage.getItem(draftKey)
        return snapshot.current===initialKey.current ? stored===null : Boolean(stored&&JSON.stringify(JSON.parse(stored).data)===snapshot.current)
      }catch{return false}
    },
    discard:()=>{if(accountEditCallbacks.current.status()!=='unsaved')return false;finished.current=true;return true},
    fingerprint:()=>snapshot.current,
  }
  useEffect(()=>webAccountDocumentDraftGuard.add({ownerId:viewerId,
    status:()=>accountEditCallbacks.current.status(),save:()=>accountEditCallbacks.current.save(),recoverLocal:()=>accountEditCallbacks.current.recoverLocal(),
    discard:()=>accountEditCallbacks.current.discard(),fingerprint:()=>accountEditCallbacks.current.fingerprint()
  }),[viewerId])

  useEffect(() => {
    if (!draftReady || recovery) return
    const flush = () => { cacheEditDraft() }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [cacheEditDraft, draftReady, recovery])

  useEffect(() => {
    if (recovery || !draftReady || finished.current || payloadKey === lastPersisted.current ||
        (payloadKey === initialKey.current && lastPersisted.current === null)) return
    const timer = window.setTimeout(() => setDraftStatus(cacheEditDraft()
      ? (payloadKey === initialKey.current ? '' : '编辑草稿已存于本机')
      : '本机草稿未保存，请不要直接关闭页面。'), 500)
    return () => window.clearTimeout(timer)
  }, [cacheEditDraft, draftReady, payloadKey, recovery])

  function cancelEdit(event: React.MouseEvent<HTMLAnchorElement>) {
    if (submitting) { event.preventDefault(); return }
    if (!draftReady || payloadKey === initialKey.current) return
    if (recovery) {
      if (!window.confirm('离开编辑？未保存的修改将丢失。')) event.preventDefault()
      return
    }
    if (!window.confirm('离开编辑？当前修改会保存在本机草稿中。')) {
      event.preventDefault()
    } else if (!cacheEditDraft()) {
      event.preventDefault()
      setDraftStatus('本机草稿未保存，请先尝试保存修改。')
    }
  }

  const photoMedia = media.filter(item => !postVideoSourcesFromCover(item.url))
  const videoMedia = media.filter(item => postVideoSourcesFromCover(item.url))
  const keptCount = photoMedia.filter((item) => !item.removed).length
  const totalImages = keptCount + addImageUrls.length

  function toggleRemove(id: string) {
    if (orderedEditing && media.some(item=>item.id===id && item.removed)) mediaSlots.restoreExisting(id)
    setMedia((prev) => prev.map((item) => (item.id === id ? { ...item, removed: !item.removed } : item)))
  }

  /** Converts the published row in place, keeping its id so `keepMediaIds` stays valid. */
  async function convertExistingLivePhoto(postMediaId: string, livePhotoId: string) {
    setError('')
    try {
      const response = await fetch(`/api/media/live-photo/${livePhotoId}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postMediaId }),
      })
      const payload: { url?: string; message?: string } = await response.json().catch(() => ({}))
      if (!response.ok || !payload.url) throw new Error(payload.message || '转换失败，请重试')
      setMedia((prev) => prev.map((item) => (item.id === postMediaId ? { ...item, url: payload.url!, livePhotoId: null } : item)))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '转换失败，请重试')
    }
  }

  function addPastedImagesToAttachments(files: File[]) {
    if (imagesUploaderRef.current) {
      imagesUploaderRef.current.addFiles(files)
      return
    }
    setError(`最多只能添加 ${MAX_CONTENT_IMAGES} 张图片。`)
  }

  async function saveRecoveryDraft(): Promise<boolean> {
    if (!recovery || !draftReady || submitGuard.current) return false
    if (imagesUploading || videosBusyRef.current || imagesUploaderRef.current?.getUploadState().blocked ||
        addImageUrls.length || addVideoAssetIds.length || videosUploaderRef.current?.hasLocalOnlyVideo()) {
      setError('含新增媒体的修改请直接提交复审，恢复草稿暂不能保存新增媒体。')
      return false
    }
    submitGuard.current = true
    setSubmitting(true)
    setError('')
    try {
      const removedAttachmentIds = recovery.attachmentIds.filter(id =>
        media.find(item => item.id === id)?.removed ?? recovery.removedIds.includes(id),
      )
      const shown = editLayout?.attachmentOrder.existingIds ?? media.filter(item => !item.removed).map(item => item.id)
      const modeled = new Set(media.map(item => item.id))
      // Keep unrendered legacy media in their original positions.
      let index = 0
      const attachmentIds = recovery.orderedAttachmentIds.flatMap(id => {
        if (!modeled.has(id)) return removedAttachmentIds.includes(id) ? [] : [id]
        return index < shown.length ? [shown[index++]] : []
      })
      attachmentIds.push(...shown.slice(index))
      const res = await fetch(`/api/posts/${encodeURIComponent(postId)}/recovery-draft`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: { ...recovery.scope, version: recoveryVersion },
          snapshot: { sourceToken: recovery.sourceToken, title, content, richContent, boardId, visibility,
            attachmentIds, removedAttachmentIds, topicNames } }),
      })
      const response = await res.json().catch(() => null)
      if (res.ok && response?.status === 'saved' && Number.isSafeInteger(response.version)) {
        setRecoveryVersion(response.version)
        initialKey.current = payloadKey
        setDraftStatus('草稿已保存在服务器，重新打开本轮通知可继续编辑。')
        return true
      } else if (res.ok && response?.status === 'unchanged') {
        initialKey.current = payloadKey
        setDraftStatus('没有新的修改，未保存草稿。')
        return true
      } else if (res.status === 409) setError('草稿或审核状态已更新。请重新打开本轮通知；当前编辑没有被覆盖。')
      else if (res.status === 410) setError('本轮保存草稿期限已到。')
      else setError('无法保存本轮草稿。修改仍保留在当前页面。')
      return false
    } catch {
      setError('无法保存本轮草稿。修改仍保留在当前页面。')
      return false
    } finally {
      submitGuard.current = false
      setSubmitting(false)
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draftReady || submitGuard.current) return
    const uploadState=imagesUploaderRef.current?.getUploadState()
    if (videosBusyRef.current) { setError('请等待视频处理完成后再保存'); return }
    if (imagesUploading || uploadState?.blocked) {
      setError(uploadState?.waitingForLiveSource?'请先在图片区处理缺少动态资源的实况照片，再保存修改。':'图片仍在处理中，请等待上传完成后再保存。')
      return
    }
    submitGuard.current = true
    setSubmitting(true)
    setError('')
    try {
      const keepMediaIds = photoMedia.filter((item) => !item.removed).map((item) => item.id)
      const removeVideoMediaIds = !canEditVideoAttachments ? [] : videoMedia.filter(item => item.removed).map(item => item.id)
      if (orderedEditing && (!editLayout || mediaSlots.slots.some(slot=>!slot.value))) throw new Error('请等待附件处理完成后再保存。')
      const basePayload = { title, content, richContent, boardId, visibility, keepMediaIds, addImageUrls,
        ...(addVideoAssetIds.length ? { addVideoAssetIds } : {}),
        ...(removeVideoMediaIds.length ? { removeVideoMediaIds } : {}),
        ...(editLayout ?? {}),
        ...(recovery ? { rejectionRecovery: { ...recovery.scope, version: recoveryVersion } } : {}),
      }
      const requestBody = topicNames.length || initialTopics.length
        ? JSON.stringify({ ...basePayload, topicNames })
        : JSON.stringify(basePayload)
      const response = await fetch(`/api/posts/${postId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data?.message || '保存失败，请稍后重试')
      }
      // Hidden and pending rows must disappear from warm lists on this browser,
      // including edits that did not move the post to another board.
      if (data?.moderationStatus === 'PENDING' || visibility === 'PRIVATE') {
        notifyForumDiscoveryFeedChanged({ postId, allBoards: true })
      } else {
        const slugOf = (id: string) => boards.find((board) => board.id === id)?.slug ?? null
        notifyForumDiscoveryFeedChanged({
          postId,
          boardFrom: slugOf(initialBoardId),
          boardTo: slugOf(boardId),
        })
      }
      // Replace the editor entry so browser/system back returns to the
      // original plaza source instead of reopening the editor.
      finished.current = true
      try { window.localStorage.removeItem(draftKey) } catch { /* The server save succeeded. */ }
      router.replace(detailHref)
      router.refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败')
    } finally {
      submitGuard.current = false
      setSubmitting(false)
    }
  }


  const legacyWorkflowItems = [
    ...media.filter(item => !item.removed).map(item => ({ key:'existing:' + item.id, url:item.livePhotoId ? toLivePhotoMarker(item.livePhotoId) : item.url, remove:postVideoSourcesFromCover(item.url) && !canEditVideoAttachments ? undefined : () => toggleRemove(item.id) })),
    ...addImageUrls.map((url, index) => ({ key:'photo:' + url, url, remove:() => imagesUploaderRef.current?.removeUploadedMedia(url),
      moveEarlier:index > 0 ? () => imagesUploaderRef.current?.moveUploadedMedia(url, -1) : undefined,
      moveLater:index < addImageUrls.length - 1 ? () => imagesUploaderRef.current?.moveUploadedMedia(url, 1) : undefined })),
    ...addVideoAssetIds.map(id => ({ key:'video:' + id, url:'/api/media/post-video/' + id + '/cover' })),
  ]
  const orderedWorkflowItems = projected?.exact ? projected.arranged.map((slot,index,list)=> {
    const item = slot.kind==='I' ? existingById.get(slot.value) : undefined
    return {key:slot.key, editTargetKey:item ? 'existing:'+item.id : slot.kind==='V' ? 'video:'+slot.value : 'photo:'+slot.value,
      url:item ? (item.livePhotoId ? toLivePhotoMarker(item.livePhotoId) : item.url) : slot.kind==='V' ? '/api/media/post-video/'+slot.value+'/cover' : slot.value,
      remove:item ? (postVideoSourcesFromCover(item.url) && !canEditVideoAttachments ? undefined : ()=>toggleRemove(item.id))
        : slot.kind==='I' ? ()=>imagesUploaderRef.current?.removeUploadedMedia(slot.value) : undefined,
      moveEarlier:index>0 ? ()=>mediaSlots.move(slot.key,list[index-1].key) : undefined,
      moveLater:index+1<list.length ? ()=>mediaSlots.move(slot.key,list[index+1].key) : undefined,
    }
  }) : legacyWorkflowItems
  const workflowItems = workflow.mobile ? withWorkflowVideos(withWorkflowPhotos(orderedWorkflowItems, workflowPhotos), workflowVideos.items, videosUploaderRef) : orderedWorkflowItems
  const hasWorkflowMedia = workflowItems.length > 0 || workflowHasPendingImages || videosBusy
  const imageDrop=useDesktopImageDrop({
    disabled:()=>!draftReady || submitGuard.current || submitting,
    maxFiles:MAX_DESKTOP_PHOTO_DROP_FILES,
    onFiles:files=>{setPhotoOpen(true);void imagesUploaderRef.current?.addDroppedFiles(files)},
    onError:message=>{setPhotoOpen(true);imagesUploaderRef.current?.rejectDrop(message)},
  })
  function pickWorkflowMedia() {
    setPhotoOpen(true)
    imagesUploaderRef.current?.openPicker()
  }
  function pickMediaFromToolbar() {
    if (workflow.mobile) workflow.go('select')
    pickWorkflowMedia()
  }
  function nextWorkflowStep() {
    const picked = hasWorkflowMedia || Boolean(imagesUploaderRef.current?.getUploadState().blocked || videosUploaderRef.current?.hasLocalOnlyVideo())
    workflow.go(workflow.step === 'select' && picked ? 'media' : 'compose')
  }

  return (
    <form onSubmit={submit} {...imageDrop.props} className={composerPanel + " " + styles.composer + " " + imageDrop.className} data-composer-workflow={mobileWorkflow ? workflow.step : undefined}>
      <div className="workflow-desktop-header">
      <DesktopImageDropHint active={imageDrop.active}/>
      <PostComposerHeader title="编辑帖子" cancelHref={detailHref} onCancel={cancelEdit}>
        <button type="submit" disabled={!draftReady || submitting || imagesUploading || videosBusy} className={composerSubmit}>
          {submitting ? '保存中...' : imagesUploading ? '图片处理中...' : '保存修改'}
        </button>
      </PostComposerHeader>
      </div>
      <MobilePostWorkflowHeader workflow={workflow} edit hasMedia={hasWorkflowMedia} disabled={!draftReady || submitting}
        cancelHref={detailHref} onCancel={cancelEdit} onPick={pickWorkflowMedia}
        pickLabel={videoPickerEnabled ? '选择图片/视频' : '选择图片'} />
      <fieldset className={composerSection + ' post-composer-workspace'} disabled={!draftReady || submitting} aria-label="帖子编辑">
      <div className="post-composer-main min-w-0 space-y-5">
      {recovery ? <button type="button" onClick={saveRecoveryDraft} disabled={!draftReady || submitting} className={composerTool}>存恢复草稿</button> : null}
      {shownDraftStatus ? <p className="text-xs text-slate-500 dark:text-slate-400" role="status">{shownDraftStatus}</p> : null}
      {error ? <p className="rounded-lg bg-red-50 px-4 py-3 text-sm font-black text-red-600">{error}</p> : null}

      {workflow.mobile && workflowVideos.error ? <p role="status" className="text-sm text-[var(--foreground-muted)]">{workflowVideos.error}</p> : null}
      <MobilePostMediaStage items={workflowItems} onAdd={pickWorkflowMedia} workflow={workflow} disabled={!draftReady || submitting} />
      {workflow.mobile && (workflow.step === 'compose' || (workflow.step === 'select' && workflowItems.length > 0)) ? <MobilePostMediaStrip
        items={workflowItems} showUploading={videosBusy && workflowVideos.items.length === 0}
        disabled={!draftReady || submitting}
        onMedia={workflow.openMedia} onStatus={() => workflow.go('media')}
        onAdd={pickMediaFromToolbar} /> : null}
      <div className={"workflow-media-content " + styles.desktopMedia}>
      {canEditVideoAttachments && <PostComposerVideos ref={videosUploaderRef} onWorkflowVideos={workflow.mobile ? setWorkflowVideos : undefined} onAvailabilityChange={setVideoPickerEnabled} ids={addVideoAssetIds} retainedCount={videoMedia.filter(item => !item.removed).length}
        disabled={!draftReady || submitting}
        onVideoUploadSettled={orderedEditing ? mediaSlots.settleVideo : undefined}
        onReady={id => setAddVideoAssetIds(current => current.includes(id) ? current : [...current, id])}
        onRemove={id => { if(orderedEditing)mediaSlots.discard('V',id); setAddVideoAssetIds(current => current.filter(existing => existing !== id)) }}
        onBusyChange={busy => { videosBusyRef.current = busy; setVideosBusy(busy) }} />}
      {videoMedia.filter(item => !workflow.mobile || item.removed).map(item => {
        const ref = postVideoSourcesFromCover(item.url)
        if (!ref) return null
        return <div key={item.id} data-workflow-media-key={'existing:' + item.id} tabIndex={-1} className="flex flex-wrap items-start gap-2">
          {!item.removed && <AccountMediaVideo controls playsInline preload="none" poster={ref.poster} src={ref.source}
            aria-label="帖子原视频" className="max-h-64 max-w-full rounded-md" />}
          {canEditVideoAttachments && <button type="button" className="text-sm" onClick={() => toggleRemove(item.id)}>
            {item.removed ? '恢复原视频' : '移除原视频'}
          </button>}
        </div>
      })}
      <section className="space-y-3" id="edit-photos" hidden={!photoOpen && !imagesUploading && !(!workflow.mobile && (photoMedia.length > 0 || addImageUrls.length > 0)) && !(workflow.mobile && workflow.step !== 'compose')}>
        <span className={composerLabel}>图片（{totalImages}/{MAX_CONTENT_IMAGES}）</span>

        {photoMedia.length ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {photoMedia.map((item) => (
              <div
                key={item.id}
                data-workflow-media-key={'existing:' + item.id}
                tabIndex={-1}
                className={`relative overflow-hidden rounded-xl border ${
                  item.removed ? 'border-red-200 opacity-50' : 'border-sky-100'
                }`}
              >
                {item.broken ? (
                  <div className="flex h-28 items-center justify-center bg-slate-100 px-2 text-center text-xs font-bold text-slate-500">
                    图片已失效，建议删除后重新上传
                  </div>
                ) : item.livePhotoId ? (
                  <LivePhotoSurface
                    coverUrl={`/api/media/live-photo/${item.livePhotoId}/cover`}
                    videoUrl={`/api/media/live-photo/${item.livePhotoId}/video`}
                    alt="帖子实况照片"
                    imageClassName="h-28 w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <AccountMediaImage src={publicImageVariantUrl(item.url, 'thumb-md') || item.url} alt="帖子图片" className="h-28 w-full object-cover" loading="lazy" />
                )}
                {item.livePhotoId ? (
                  <button
                    type="button"
                    onClick={() => void convertExistingLivePhoto(item.id, item.livePhotoId!)}
                    className="absolute bottom-1 left-1 rounded-full bg-amber-700/90 px-2 py-1 text-xs font-black text-white"
                  >
                    转为普通图片
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => toggleRemove(item.id)}
                  className={`absolute right-1 top-1 rounded-full px-2 py-1 text-xs font-black text-white ${
                    item.removed ? 'bg-emerald-600' : 'bg-slate-950/80'
                  }`}
                >
                  {item.removed ? '恢复' : '删除'}
                </button>
              </div>
            ))}
          </div>
        ) : null}

        <ContentImageUploader
          ref={imagesUploaderRef}
          toolbarPicker
          postMediaPicker onWorkflowPhotos={workflow.mobile ? setWorkflowPhotos : undefined}
          onPickMedia={orderedEditing ? mediaSlots.start : undefined} onAdmitMedia={orderedEditing ? mediaSlots.admit : undefined}
          onImageUploadSettled={orderedEditing ? (slot,url)=>mediaSlots.settle(slot,'I',url) : undefined}
          onImageUploadDiscarded={orderedEditing ? url=>mediaSlots.discard('I',url) : undefined}
          onImageUploadReplaced={orderedEditing ? (oldUrl,url)=>mediaSlots.replace('I',oldUrl,url) : undefined}
          onUploadedImagesReordered={orderedEditing ? urls=>mediaSlots.reorderImages(urls,new Set(existingById.keys())) : undefined}
          onStandaloneVideos={videoPickerEnabled && canEditVideoAttachments ? files => videosUploaderRef.current?.addFiles(files) : undefined}
          value={addImageUrls}
          onChange={setAddImageUrls}
          existingCount={keptCount}
          onBusyChange={setImagesUploading} onUploadStateChange={state => setWorkflowHasPendingImages(state.pendingCount > 0 || state.failedCount > 0)}
          showTransferProgress
          composerGallery
        />
      </section>

      </div>
      <div className={"workflow-compose-content space-y-5 " + styles.writing} data-format-tools-open={!workflow.mobile || formatToolsOpen}>
      <label className="block">
        <span className="sr-only">标题</span>
        <ComposerTitleField value={title} onChange={setTitle} mobile={workflow.mobile} visible={workflow.step === 'compose'} />
      </label>

      <div className="post-composer-writing min-w-0" role="group" aria-label="正文">
        <div className="min-w-0">
          {draftReady ? <RichTextEditor
            initialContent={content}
            initialRichContent={richContent}
            onChange={(nextRichContent, plainText) => {
              setRichContent(nextRichContent)
              setContent(plainText)
            }}
            pasteImagesToAttachments
            onPasteImagesToAttachments={addPastedImagesToAttachments}
          /> : <p className="rich-text-editor-loading" role="status">正在恢复编辑草稿…</p>}
        </div>


      <div className="post-composer-quick-tools relative flex min-w-0 flex-wrap items-center gap-x-1" aria-label="创作工具">
        <button type="button" className={composerTool} hidden={workflow.mobile && hasWorkflowMedia} aria-expanded={photoOpen} aria-controls="edit-photos" onClick={pickMediaFromToolbar}>
          <span aria-hidden="true" className="text-sky-700 dark:text-sky-400">▧</span> {videoPickerEnabled ? '图片/视频' : '图片'}{totalImages ? ' ' + totalImages : ''}
        </button>
        <button type="button" className={composerTool} aria-expanded={topicOpen} aria-controls="edit-topics" onClick={() => setTopicOpen((value) => !value)}>
          <span aria-hidden="true" className="text-sky-700 dark:text-sky-400">#</span> 话题{topicNames.length ? ' ' + topicNames.length : ''}
        </button>
        {workflow.mobile ? <button type="button" className={composerTool} aria-expanded={formatToolsOpen} onPointerDown={event => { if (event.pointerType === "mouse") event.preventDefault() }} onClick={() => setFormatToolsOpen(current => !current)}><span aria-hidden="true">Aa</span> 格式</button> : null}
      </div>
      </div>
      <div id="edit-topics" hidden={!topicOpen && !error.includes('话题')}>
        <PostTopicPicker value={topicNames} onChange={setTopicNames} error={error && error.includes('话题') ? error : undefined} />
      </div>
      </div>
      </div>
      <PostComposerSettings>
      <PostComposerValueSetting actual={boardId} onApply={setBoardId} title="发布板块" icon="board" value={boards.find((board) => board.id === boardId)?.name || '请选择'}>
      {(pending, propose) => (
      <div className="min-w-0">
        <ComposerChoiceList label="发布板块" options={boards.map((board) => ({ value: board.id, label: board.name }))} value={pending} onChange={propose} />
      </div>
      )}
      </PostComposerValueSetting>
      <PostComposerValueSetting actual={visibility} onApply={setVisibility} title="可见范围" icon="visibility" value={visibility === 'PRIVATE' ? '仅自己可见' : '公开可见'}>
      {(pending, propose) => (
      <fieldset className="min-w-0 space-y-3">
        <legend className="sr-only">可见范围</legend>
        <label className="mr-5 inline-flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
          <input type="radio" name="edit-visibility" value="PUBLIC" checked={pending === 'PUBLIC'} onChange={() => propose('PUBLIC')} />
          公开可见
        </label>
        <label className="inline-flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
          <input type="radio" name="edit-visibility" value="PRIVATE" checked={pending === 'PRIVATE'} onChange={() => propose('PRIVATE')} />
          仅自己可见
        </label>
        <span className="block text-xs font-bold text-slate-400">恢复公开后，普通用户帖子会重新进入审核；仅自己可见不会从广场、搜索和他人主页泄露。</span>
      </fieldset>
      )}
      </PostComposerValueSetting>
      </PostComposerSettings>
      </fieldset>
      <MobilePostActionBar workflow={workflow} hasMedia={hasWorkflowMedia} onNext={nextWorkflowStep} disabled={!draftReady || submitting}>
        <button type="submit" disabled={!draftReady || submitting || imagesUploading || videosBusy} className={composerSubmit}>{submitting ? '保存中…' : '保存修改'}</button>
      </MobilePostActionBar>
    </form>
  )
}
