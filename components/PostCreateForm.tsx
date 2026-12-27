'use client'

import { usePopupBlocker } from '@/components/PopupPriority'

import { adoptLifecycleDraft, clearReferencedLifecycleCache, isTerminalDraft, lifecycleDraftHeaders, readLifecycleDrafts, type LifecycleDraftEntry } from '@/lib/post-draft-lifecycle-client'

import { projectComposerSlots, useComposerMediaSlots } from '@/components/posts/useComposerMediaSlots'
import { ComposerTitleField, useMobileDraftNotice } from '@/components/posts/PostMobileCompose'
import styles from '@/components/posts/PostMobileCompose.module.css'
import { DesktopImageDropHint, useDesktopImageDrop } from '@/components/DesktopImageDrop'
import { MAX_DESKTOP_PHOTO_DROP_FILES } from '@/lib/desktop-image-drop'
import { MobilePostActionBar, MobilePostWorkflowHeader, MobilePostMediaStage, MobilePostMediaStrip, useMobilePostWorkflow, withWorkflowPhotos, withWorkflowVideos } from '@/components/posts/PostMobileWorkflow'

import { ComposerModal, ComposerPublishConfirmation, ComposerDraftConflict, ComposerChoiceList, PostComposerValueSetting, PostComposerSettings, PostComposerHeader, composerTool, composerControl, composerPanel, composerSection, composerSubmit } from '@/components/posts/PostComposerHeader'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Component, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { webAccountDocumentDraftGuard, type AccountDraftStatus } from '@/lib/web-account-draft-guard'
import { PostComposerVideos, type WorkflowVideosState, type PostComposerVideosHandle, type VideoPublishReadiness } from '@/components/posts/PostComposerVideos'
import { ContentImageUploader, type WorkflowPhoto, type ContentImageUploaderHandle, type ComposerLocalPreviewAsset } from '@/components/ContentImageUploader'
import { RichTextEditor, type RichTextEditorHandle } from '@/components/posts/RichTextEditor'
import { PostComposerPreview, type ComposerPreviewAuthor } from '@/components/posts/PostComposerPreview'
import { PostTopicPicker } from '@/components/posts/PostTopicPicker'
import { StickerPicker, type PickerSticker } from '@/components/StickerPicker'
import { getPostCreateInitialBoardId } from '@/lib/boards'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { postDetailHref } from '@/lib/post-navigation'
import { markSavedDraftForumReturn } from '@/lib/post-draft-forum-return'
import { createUUID } from '@/lib/utils/uuid'
import { postCreateRequestHashInput, previewPostIdForCreateRequest } from '@/lib/post-create-request-shared'
import {
  createStoredPostDraft,
  hasMeaningfulPostDraftContent,
  isLocalContinuation,
  mergeRestoredPostDraft,
  normalizeServerPostDraft,
  parseStoredPostDraft,
  postDraftConflictStorageKey,
  postDraftLocalCopyPrefix,
  validPostDraftLocalCopyId,
  postDraftPayloadKey,
  postDraftStorageKey,
  POST_DRAFT_AUTOSAVE_DEBOUNCE_MS,
  POST_DRAFT_LOCAL_CACHE_DEBOUNCE_MS,
  type PostDraftPayload,
  type ServerPostDraft,
} from '@/lib/post-draft'
import { type RichTextContent } from '@/lib/rich-text'
import { POST_EXPIRY_OPTIONS, type PostExpiryType } from '@/lib/post-lifecycle'
import type { PostVisibility } from '@/lib/post-moderation'
import {
  getMinimumScheduledPostLocal,
  getScheduledPostDateBounds,
  getScheduledPostValidationError,
  getScheduledPostValidationMessage,
  parseDateTimeLocalInZone,
} from '@/lib/post-scheduling'

class ComposerEditorBoundary extends Component<{ children: ReactNode; fallback: (retry: () => void) => ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) {
    // Only class/name and stage, never user-entered data, exception messages or request payloads.
    console.warn('[composer:init]', { stage:'editor', outcome:'fallback', errorName:error.name })
  }
  render() {
    return this.state.failed ? this.props.fallback(() => this.setState({ failed:false })) : this.props.children
  }
}
type Board = { id: string; name: string; slug: string }

type DraftConflict = {
  latest: ServerPostDraft
  local: PostDraftPayload
}

async function composerFetch(url: string, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    window.clearTimeout(timer)
  }
}

export function PostCreateForm({
  userId,
  author,
  boards,
  canScheduleNextDay,
  initialScheduleNow,
  initialBoardSlug,
  returnTo = null,
  localCopyId,
  cloudDraftId,
  release,
  lifecycle = false,
  lifecycleWrites = false,
  mobileWorkflow = false,
}: Readonly<{ userId: string; author?: ComposerPreviewAuthor; boards: Board[]; canScheduleNextDay: boolean; initialScheduleNow: string; initialBoardSlug?: string; returnTo?: string | null; localCopyId?: string; cloudDraftId?: string; release?: string; lifecycle?: boolean; lifecycleWrites?: boolean; mobileWorkflow?: boolean }>) {
  const router = useRouter()
  const workflow = useMobilePostWorkflow(localCopyId || cloudDraftId ? 'compose' : 'select', mobileWorkflow)
  const formRef = useRef<HTMLFormElement>(null)
  const imagesUploaderRef = useRef<ContentImageUploaderHandle>(null)
  const videosUploaderRef = useRef<PostComposerVideosHandle>(null)
  usePopupBlocker(true)
  const [workflowVideos, setWorkflowVideos] = useState<WorkflowVideosState>({ items: [], error: '' })
  const [videoPickerEnabled, setVideoPickerEnabled] = useState(false)
  const [workflowPhotos, setWorkflowPhotos] = useState<WorkflowPhoto[]>([])
  const [workflowHasPendingImages, setWorkflowHasPendingImages] = useState(false)
  const [formatToolsOpen, setFormatToolsOpen] = useState(false)
  const [workflowExitOpen, setWorkflowExitOpen] = useState(false)
  const editorRef = useRef<RichTextEditorHandle>(null)
  const editorFallbackArchivedRef = useRef(false)
  const [editorFallbackNotice, setEditorFallbackNotice] = useState('')
  const [editorRevision, setEditorRevision] = useState(0)
  const initialBoardIdRef = useRef(getPostCreateInitialBoardId(boards, initialBoardSlug))
  const [boardId, setBoardId] = useState(initialBoardIdRef.current)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [richContent, setRichContent] = useState<RichTextContent | null>(null)
  const [topicNames, setTopicNames] = useState<string[]>([])
  const [expiryType, setExpiryType] = useState<PostExpiryType | ''>('')
  const [publishMode, setPublishMode] = useState<'IMMEDIATE' | 'SCHEDULED'>('IMMEDIATE')
  const [visibility, setVisibility] = useState<PostVisibility>('PUBLIC')
  const [scheduledPublishLocal, setScheduledPublishLocal] = useState('')
  const [scheduleNow, setScheduleNow] = useState(() => new Date(initialScheduleNow))
  const [imageUrls, setImageUrls] = useState<string[]>([])
  const [pendingSticker, setPendingSticker] = useState<PickerSticker | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [draftDeleted, setDraftDeleted] = useState(false)
  const remoteDeletedRef = useRef(false)
  const [draftReady, setDraftReady] = useState(false)
  const [draftStatus, setDraftStatus] = useState('')
  const shownDraftStatus = useMobileDraftNotice(draftStatus, workflow.mobile && workflow.step === 'compose')
  const [showDraftConflict, setShowDraftConflict] = useState(false)
  const [draftConflict, setDraftConflict] = useState<DraftConflict | null>(null)
  const [draftExpiryNotice, setDraftExpiryNotice] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [showPublishConfirm, setShowPublishConfirm] = useState(false)
  const [preview, setPreview] = useState<{ id: string; payload: PostDraftPayload } | null>(null)
  const [previewAssets, setPreviewAssets] = useState<ComposerLocalPreviewAsset[]>([])
  const previewHistory = useRef<{ token: string | null; outcome: 'editing' | 'publish' | null; y: number } | null>(null)
  const [draftReadIssue, setDraftReadIssue] = useState(false)
  const [draftRestoreAttempt, setDraftRestoreAttempt] = useState(0)
  useEffect(() => {
    const resetConfirm = () => setShowPublishConfirm(false)
    window.addEventListener('pagehide', resetConfirm)
    window.addEventListener('popstate', resetConfirm)
    return () => { window.removeEventListener('pagehide', resetConfirm); window.removeEventListener('popstate', resetConfirm) }
  }, [])
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isExplicitSaving, setIsExplicitSaving] = useState(false)
  const explicitSaveRef = useRef(false)
  const explicitCloudAckRef = useRef<string | null>(null)
  const draftExitedAfterSaveRef = useRef(false)
  const [imagesUploading, setImagesUploading] = useState(false)
  const [videoAssetIds, setVideoAssetIds] = useState<string[]>([])
  const [videosBusy, setVideosBusy] = useState(false)
  const setPostVideoBusy = setVideosBusy
  const [videoPublishReadiness, setVideoPublishReadiness] = useState<VideoPublishReadiness>('READY')
  const [waitingToSubmit, setWaitingToSubmit] = useState(false)
  const queuedPublishRef = useRef<string | null>(null)
  const clearQueuedPublish = useCallback(() => {
    queuedPublishRef.current = null
    setWaitingToSubmit(false)
  }, [])
  const [editorMediaBusy, setEditorMediaBusy] = useState(false)
  const editorMediaBusyRef = useRef(false)
  const previewCreateKeyRef = useRef<string | null>(null)
  const submitGuard = useRef(false)
  const attemptRef = useRef<{ key: string; fingerprint: string } | null>(null)
  const [photoOpen, setPhotoOpen] = useState(false)
  const [topicOpen, setTopicOpen] = useState(false)
  const draftPublishedRef = useRef(false)
  const mountedRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const draftIdRef = useRef<string | undefined>(undefined)
  const draftVersionRef = useRef<number | null>(null)
  const lastServerUpdatedAtRef = useRef<string | null>(null)
  const lastSyncedPayloadKeyRef = useRef<string | null>(null)
  const currentPayloadRef = useRef<PostDraftPayload>({
    boardId: initialBoardIdRef.current,
    title: '',
    content: '',
    richContent: null,
    imageUrls: [],
    pendingSticker: null,
    topicNames: [],
    expiryType: null,
    publishSettings: { visibility: 'PUBLIC', mode: 'IMMEDIATE', scheduledLocal: '' },
  })
  // Immutable mount-time snapshot. A re-run of the restore effect must not
  // treat already-edited state as the untouched baseline.
  const draftBaselineRef = useRef<PostDraftPayload | null>(null)
  const queuedSaveRef = useRef<PostDraftPayload | null>(null)
  const saveInFlightRef = useRef<Promise<void> | null>(null)
  const draftConflictRef = useRef<DraftConflict | null>(null)
  const diagnostic = useCallback((stage: 'draft' | 'assets' | 'confirmation', outcome: string) => {
    const browser = navigator.userAgent.match(/(?:CriOS|Edg|Chrome|Firefox|FxiOS|Version|AppleWebKit)\/\d+/)?.[0] || 'other'
    const build = /^[a-f0-9]{7,40}$/i.test(release || '') ? release?.slice(0, 12) : 'local'
    console.info('[composer:diagnostic]', { build, browser, stage, outcome, draftSchema: 1 })
  }, [release])
  useEffect(() => {
    const root = formRef.current
    if (root && getComputedStyle(root).getPropertyValue('--composer-init-css').trim() !== '1') diagnostic('assets','style-marker-missing')
  }, [diagnostic])
  const saveServerDraftRef = useRef<(payload: PostDraftPayload, explicit?: boolean) => Promise<void>>(async () => undefined)

  const localCopyKey = localCopyId === 'legacy-local-draft' ? postDraftStorageKey(userId)
    : localCopyId === 'legacy-conflict-draft' ? postDraftConflictStorageKey(userId)
      : localCopyId ? postDraftLocalCopyPrefix(userId) + localCopyId : null
  const [freshId, setFreshId] = useState<string | null>(null)
  const fresh = !localCopyId && !cloudDraftId
  const freshCloudBlockedRef = useRef(false)
  const lifecycleIdRef = useRef<string|null>(null)
  const lifecyclePendingRef = useRef(false)
  const lifecycleTerminalRef = useRef(false)
  const attemptStorageKey = (lifecycle ? 'post-create-v2-attempt:' : 'post-create-attempt:') + userId + ':' + (cloudDraftId || localCopyId || (lifecycle && freshId ? freshId : 'new'))
  const scopedCloudKey = lifecycle && cloudDraftId ? postDraftLocalCopyPrefix(userId) + cloudDraftId : null
  const localStorageKey = localCopyKey || scopedCloudKey || (freshId ? postDraftLocalCopyPrefix(userId) + freshId : postDraftStorageKey(userId))
  useEffect(() => {
    function restartAfterCompletedNavigation(event: PageTransitionEvent) {
      if (event.persisted && draftExitedAfterSaveRef.current) { router.replace('/posts/new'); return }
      if (!event.persisted || !draftPublishedRef.current || hasMeaningfulPostDraftContent(currentPayloadRef.current)) return
      if (!fresh) { router.replace('/posts/new'); return }
      freshCloudBlockedRef.current = false
      remoteDeletedRef.current = false
      lifecycleTerminalRef.current = false
      lifecyclePendingRef.current = false
      lifecycleIdRef.current = null
      setDraftDeleted(false)
      setDraftStatus('')
      setDraftReady(false)
      setFreshId(createUUID())
      draftPublishedRef.current = false
    }
    window.addEventListener('pageshow', restartAfterCompletedNavigation)
    return () => window.removeEventListener('pageshow', restartAfterCompletedNavigation)
  }, [fresh, router])
  const conflictStorageKey = postDraftConflictStorageKey(userId)
  const validBoardIds = useMemo(() => boards.map((board) => board.id), [boards])
  const validBoardIdsKey = validBoardIds.join('|')
  const scheduleDateBounds = getScheduledPostDateBounds(scheduleNow, canScheduleNextDay)
  const minimumScheduledLocal = getMinimumScheduledPostLocal(scheduleNow)
  const maximumScheduledLocal = `${scheduleDateBounds.maxDate}T23:59`
  const scheduleWindowAvailable = minimumScheduledLocal <= maximumScheduledLocal
  const liveScheduleValidationError = scheduledPublishLocal
    ? (() => {
        const scheduledAt = parseDateTimeLocalInZone(scheduledPublishLocal)
        return scheduledAt ? getScheduledPostValidationError(scheduledAt, canScheduleNextDay, scheduleNow) : 'SCHEDULE_INVALID'
      })()
    : null

  useEffect(() => {
    const timer = window.setInterval(() => setScheduleNow(new Date()), 15_000)
    return () => window.clearInterval(timer)
  }, [])

  const slotsTracking = process.env.NEXT_PUBLIC_POST_COMPOSER_MEDIA_ORDER === '1' && mobileWorkflow
  const [preservingOrderedDraft, setPreservingOrderedDraft] = useState(false)
  const slotsEnabled = slotsTracking && (workflow.mobile || preservingOrderedDraft)
  const mediaSlots = useComposerMediaSlots()
  const restoreMediaSlots = mediaSlots.restore
  const pickedSlots = mediaSlots.slots

  const currentPayload = useCallback((): PostDraftPayload => {
    const projection = slotsEnabled ? projectComposerSlots(pickedSlots, imageUrls, videoAssetIds) : null
    return {
      boardId,
      title,
      content,
      richContent,
      imageUrls: [...imageUrls],
      videoAssetIds: [...videoAssetIds],
      ...(projection?.exact ? projection.ordered : {}),
      pendingSticker: pendingSticker
        ? { id: pendingSticker.id, name: pendingSticker.name, url: pendingSticker.url, type: pendingSticker.type }
        : null,
      topicNames: [...topicNames],
      expiryType: expiryType || null,
      publishSettings: { visibility, mode: publishMode, scheduledLocal: scheduledPublishLocal },
    }
  }, [boardId, title, content, richContent, imageUrls, videoAssetIds, pendingSticker, topicNames, expiryType, visibility, publishMode, scheduledPublishLocal, slotsEnabled, pickedSlots])

  const persistLocal = useCallback((payload: PostDraftPayload, serverVersion = draftVersionRef.current, key = localStorageKey) => {
    if (draftPublishedRef.current || draftExitedAfterSaveRef.current || lifecycleTerminalRef.current || !hasMeaningfulPostDraftContent(payload)) return
    const target = draftConflictRef.current ? conflictStorageKey : key
    try {
      window.localStorage.setItem(target, JSON.stringify(createStoredPostDraft(payload, serverVersion, undefined, draftIdRef.current ?? (lifecycle && lifecycleIdRef.current ? lifecycleIdRef.current : undefined))))
      return true
    } catch {
      // Quota/private-mode failures do not block server sync or publishing.
      return false
    }
  }, [conflictStorageKey, lifecycle, localStorageKey])

  const applyDraftPayload = useCallback((payload: PostDraftPayload) => {
    setBoardId(payload.boardId && validBoardIds.includes(payload.boardId) ? payload.boardId : initialBoardIdRef.current)
    setTitle(payload.title)
    editorFallbackArchivedRef.current = false
    setRichContent(payload.richContent)
    setContent(payload.content)
    setImageUrls(payload.imageUrls)
    setVideoAssetIds(payload.videoAssetIds ?? [])
    if (slotsTracking) {
      setPreservingOrderedDraft(Boolean(payload.mediaOrder))
      restoreMediaSlots(payload.imageUrls, payload.videoAssetIds ?? [], payload.mediaOrder)
    }
    setPendingSticker(payload.pendingSticker)
    setTopicNames(payload.topicNames)
    setExpiryType(payload.expiryType || '')
    setVisibility(payload.publishSettings?.visibility ?? 'PUBLIC')
    setPublishMode(payload.publishSettings?.mode ?? 'IMMEDIATE')
    setScheduledPublishLocal(payload.publishSettings?.scheduledLocal ?? '')
  }, [restoreMediaSlots, slotsTracking, validBoardIds])

  function setConflict(value: DraftConflict | null) {
    draftConflictRef.current = value
    setDraftConflict(value)
    if (!value) setShowDraftConflict(false)
  }

  const applyLifecycleStatus = useCallback((entry: LifecycleDraftEntry | undefined) => {
    if (!entry) return
    lifecyclePendingRef.current = entry.state === 'SUBMITTING'
    if (isTerminalDraft(entry)) {
      lifecycleTerminalRef.current = true
      remoteDeletedRef.current = true
      queuedSaveRef.current = null
      draftConflictRef.current = null
      setDraftConflict(null)
      setShowDraftConflict(false)
      setDraftDeleted(true)
      setDraftStatus(entry.state === 'PUBLISHED' ? '此草稿已發佈，不會再次同步。' : '此草稿已在其他裝置刪除。')
      try { clearReferencedLifecycleCache(window.localStorage,userId,new Set([entry.id])) } catch { /* server finality is independent of storage */ }
    } else if (entry.state === 'SUBMITTING') {
      setDraftStatus('影片處理中，草稿已保留。')
    }
  },[userId])

  function lifecycleId() {
    if (!lifecycleIdRef.current) lifecycleIdRef.current = draftIdRef.current || cloudDraftId || freshId
      || (validPostDraftLocalCopyId(localCopyId) ? localCopyId.toLowerCase() : createUUID())
    return lifecycleIdRef.current
  }

  useEffect(() => {
    if (!lifecycle) return
    let controller: AbortController | null = null
    async function checkStatus() {
      const id = draftIdRef.current || lifecycleIdRef.current || cloudDraftId
      if (!id || lifecycleTerminalRef.current || submitGuard.current) return
      controller?.abort()
      const active = new AbortController()
      controller=active
      try {
        const result = await readLifecycleDrafts(new URLSearchParams({id}),active.signal)
        if (!active.signal.aborted) applyLifecycleStatus(result.drafts.find(row=>row.id===id))
      } catch { /* Later focus/online or the next CAS confirms status. */ }
    }
    const wake=()=>{ if (document.visibilityState==='visible') void checkStatus() }
    window.addEventListener('focus',wake)
    window.addEventListener('online',wake)
    document.addEventListener('visibilitychange',wake)
    return ()=>{
      controller?.abort()
      window.removeEventListener('focus',wake)
      window.removeEventListener('online',wake)
      document.removeEventListener('visibilitychange',wake)
    }
  },[lifecycle,cloudDraftId,applyLifecycleStatus])
  async function saveServerDraft(payload: PostDraftPayload, explicit = false) {
    if (lifecycle && (!lifecycleWrites || lifecycleTerminalRef.current || lifecyclePendingRef.current)) return
    if ((!explicit && (localCopyKey || freshCloudBlockedRef.current || explicitSaveRef.current)) || submitGuard.current || draftPublishedRef.current || draftExitedAfterSaveRef.current || remoteDeletedRef.current || !hasMeaningfulPostDraftContent(payload)) return
    queuedSaveRef.current = payload
    const explicitCopyKey = explicit && localCopyKey ? chooseCreateRequestKey() : null
    if (saveInFlightRef.current) return saveInFlightRef.current

    const run = (async () => {
      while (queuedSaveRef.current && !draftPublishedRef.current && !draftExitedAfterSaveRef.current && !submitGuard.current) {
        const nextPayload = queuedSaveRef.current
        queuedSaveRef.current = null
        if (draftConflictRef.current) break

        const submittedKey = postDraftPayloadKey(nextPayload)
        if (!explicit && lastSyncedPayloadKeyRef.current === submittedKey && draftVersionRef.current !== null) {
          persistLocal(nextPayload)
          continue
        }

        setDraftStatus('正在同步草稿…')
        let response: Response
        try {
          response = await composerFetch('/api/posts/draft', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...(lifecycle ? lifecycleDraftHeaders : {}) },
            body: JSON.stringify({
              ...nextPayload,
              expectedVersion: draftVersionRef.current,
              ...(lifecycle ? {draftId:lifecycleId()} : {expectedDraftId:draftIdRef.current,
                ...(freshId || explicitCopyKey ? { composerKey: freshId || explicitCopyKey } : {})}),
            }),
          }, 6_000)
        } catch {
          if (!mountedRef.current || draftPublishedRef.current) break
          persistLocal(currentPayloadRef.current)
          setDraftStatus('本地已保存，云端未同步；网络恢复后会自动重试')
          break
        }

        const data = await response.json().catch(() => ({})) as { draft?: unknown; message?: unknown; code?: unknown }
        if (!mountedRef.current || draftPublishedRef.current) break
        const row = lifecycle ? data.draft as LifecycleDraftEntry | undefined : undefined
        if (row && (isTerminalDraft(row) || row.state === 'SUBMITTING')) {
          applyLifecycleStatus(row)
          break
        }
        if (response.status === 409 && data.code === 'DRAFT_FINALIZED') {
          freshCloudBlockedRef.current = true
          setDraftStatus('此编辑会话已经发布，不再同步旧草稿。')
          break
        }
        if (response.status === 409 && data.code === 'DRAFT_CONFLICT') {
          const latest = normalizeServerPostDraft(lifecycle ? (data.draft as LifecycleDraftEntry | undefined)?.draft : data.draft, validBoardIds)
          if ((fresh || localCopyKey) && !draftIdRef.current) {
            freshCloudBlockedRef.current = true
            setDraftStatus('已有其他云端草稿，这篇已另存本机')
            break
          }
          if (latest) {
            const local = currentPayloadRef.current
            persistLocal(local, draftVersionRef.current, conflictStorageKey)
            setConflict({ latest, local })
            setDraftStatus('这份草稿已在另一台设备更新；当前内容已保留在本机备份')
          } else {
            if (lifecycle) { setDraftStatus('暫時無法核實草稿版本，已保留目前內容。'); break }
            persistLocal(currentPayloadRef.current)
            remoteDeletedRef.current = true
            setDraftDeleted(true)
            setDraftStatus('云端草稿已删除，本机内容仍保留')
          }
          break
        }
        if (!response.ok) {
          persistLocal(nextPayload)
          setDraftStatus(typeof data.message === 'string' ? `${data.message}（本地已保存）` : '本地已保存，云端未同步')
          break
        }

        const saved = normalizeServerPostDraft(lifecycle ? (data.draft as LifecycleDraftEntry | undefined)?.draft : data.draft, validBoardIds)
        if (!saved || (draftIdRef.current && draftIdRef.current !== saved.id)) {
          persistLocal(nextPayload)
          setDraftStatus('本地已保存，云端返回格式异常')
          break
        }
        draftIdRef.current = saved.id
        if (lifecycle) lifecycleIdRef.current = saved.id
        draftVersionRef.current = saved.version
        lastServerUpdatedAtRef.current = saved.updatedAt
        // A 2xx response acknowledges this specific PUT. The saved row is
        // canonicalized by the server (e.g. title trim; rich text to plain text),
        // so its serialized shape is not necessarily the submitted editor state.
        lastSyncedPayloadKeyRef.current = submittedKey
        if (explicit) explicitCloudAckRef.current = submittedKey
        // A slow acknowledgement must not replace more recent edits in local storage.
        const current = currentPayloadRef.current
        const newer = postDraftPayloadKey(current) !== submittedKey
        persistLocal(newer ? current : saved, saved.version)
        setConflict(null)
        setDraftStatus('已保存')
        try {
          window.localStorage.removeItem(conflictStorageKey)
        } catch {
          // The server is already authoritative; retaining a cache is safe.
        }
      }
    })()

    saveInFlightRef.current = run
    try {
      await run
    } finally {
      if (saveInFlightRef.current === run) saveInFlightRef.current = null
    }
  }

  saveServerDraftRef.current = saveServerDraft

  useEffect(() => {
    if (!fresh || freshId) return
    setFreshId(createUUID())
  }, [fresh, freshId])

  useEffect(() => {
    if (fresh) {
      if (freshId) setDraftReady(true)
      return
    }
    let cancelled = false
    const requestController = new AbortController()
    const timeout = window.setTimeout(() => requestController.abort(), 5000)
    async function restoreDraft() {
      setDraftReady(false)
      setConflict(null)
      setDraftExpiryNotice(null)
      // The GET below is asynchronous while the form is already rendered. Any
      // field the user changes before it resolves (especially 限时发布 /
      // expiryType) belongs to this editing session and must win over an older
      // server draft. Snapshot the untouched state to detect those edits.
      if (!draftBaselineRef.current) draftBaselineRef.current = { ...currentPayloadRef.current }
      const baselineAtMount: PostDraftPayload = draftBaselineRef.current
      const applyRestoredDraft = (restored: PostDraftPayload): PostDraftPayload => {
        const effective = mergeRestoredPostDraft(restored, currentPayloadRef.current, baselineAtMount)
        applyDraftPayload(effective)
        if (restored.expiryType && restored.expiryType !== effective.expiryType) {
          setDraftExpiryNotice('草稿中保存了限时发布设置，本次未沿用；如需限时请重新选择。')
        }
        return effective
      }
      let pendingConflict: ReturnType<typeof parseStoredPostDraft> = null
      let scopedLocal: ReturnType<typeof parseStoredPostDraft> = null
      try {
        pendingConflict = parseStoredPostDraft(window.localStorage.getItem(conflictStorageKey), validBoardIds)
        scopedLocal = parseStoredPostDraft(window.localStorage.getItem(localStorageKey), validBoardIds)
      } catch {
        // Local storage can be unavailable in private browsing contexts.
      }
      if (localCopyKey && (!lifecycle || !scopedLocal?.serverDraftId)) {
        if (scopedLocal) applyRestoredDraft(scopedLocal)
        setDraftStatus(scopedLocal ? '已恢复本机独立草稿' : '未找到本机草稿')
        setDraftReady(true)
        return
      }
      // Legacy storage has no account identity; never restore it into the signed-in account.
      const targetId = cloudDraftId || (lifecycle ? scopedLocal?.serverDraftId : undefined)
      if (pendingConflict?.serverDraftId !== targetId) pendingConflict = null
      if (scopedLocal?.serverDraftId !== targetId) scopedLocal = null
      const local = pendingConflict || scopedLocal

      try {
        let raw: unknown
        if (lifecycle && targetId) {
          const status = await readLifecycleDrafts(new URLSearchParams({id:targetId}),requestController.signal)
          if (cancelled) return
          const entry=status.drafts.find(row=>row.id===targetId)
          if (entry) {
            applyLifecycleStatus(entry)
            if (isTerminalDraft(entry)) return
            raw=entry.draft
          } else if (status.legacyDraft?.id===targetId && status.writesEnabled) {
            const adopted=await adoptLifecycleDraft(status.legacyDraft)
            if(cancelled) return
            raw=adopted.draft
          } else {
            // A local create may not have reached the server. Keep its stable identity and content.
            if (scopedLocal && scopedLocal.serverVersion===null) {
              lifecycleIdRef.current=targetId
              applyRestoredDraft(scopedLocal)
              setDraftStatus('已恢復本機未同步草稿。')
              return
            }
            throw new Error('exact draft status unavailable')
          }
        } else {
          const response = await fetch('/api/posts/draft', { cache: 'no-store', signal: requestController.signal })
          if (!response.ok) throw new Error(`draft GET ${response.status}`)
          raw = (await response.json() as { draft?: unknown }).draft
        }
        const server = normalizeServerPostDraft(raw, validBoardIds)
        if (cancelled) return
        setDraftReadIssue(false)

        if (server && server.id === targetId) {
          const serverPayload = server as PostDraftPayload
          const localDiffers = Boolean(local && postDraftPayloadKey(local) !== postDraftPayloadKey(serverPayload))
          const localContinuesServerVersion = localDiffers && !pendingConflict && isLocalContinuation(scopedLocal, server)
          if (localDiffers && local && !localContinuesServerVersion) {
            persistLocal(local, local.serverVersion, conflictStorageKey)
            setConflict({ latest: server, local })
          }
          const effectiveDraft = applyRestoredDraft(localDiffers && local ? local : serverPayload)
          draftIdRef.current = server.id
          if (lifecycle) lifecycleIdRef.current=server.id
          draftVersionRef.current = server.version
          lastServerUpdatedAtRef.current = server.updatedAt
          // Keep the SERVER payload key: if a user choice was preserved above,
          // autosave will see the difference and persist the user's version
          // instead of silently leaving a stale TODAY draft on the server.
          lastSyncedPayloadKeyRef.current = postDraftPayloadKey(serverPayload)
          if (!localDiffers || localContinuesServerVersion) {
            persistLocal(effectiveDraft, server.version)
            try { window.localStorage.removeItem(conflictStorageKey) } catch { /* best effort */ }
          }
          setDraftStatus(localContinuesServerVersion ? '已恢复本机未同步内容' : localDiffers ? '草稿版本冲突' : '已恢复云端草稿')
        } else if (local?.serverDraftId && local.serverDraftId === targetId) {
          applyRestoredDraft(local)
          draftIdRef.current = local.serverDraftId
          draftVersionRef.current = local.serverVersion
          lastServerUpdatedAtRef.current = null
          lastSyncedPayloadKeyRef.current = null
          if (!lifecycle && (local.serverDraftId || local.serverVersion !== null)) {
            remoteDeletedRef.current = true
            setDraftDeleted(true)
            setDraftStatus('云端草稿已删除，本机内容仍保留')
          } else setDraftStatus('已恢复本地草稿，正在同步云端…')
        }
      } catch {
        if (cancelled) return
        setDraftReadIssue(true)
        diagnostic('draft', requestController.signal.aborted ? 'timeout' : 'unavailable')
        if (scopedLocal?.serverDraftId && scopedLocal.serverDraftId === targetId) {
          applyRestoredDraft(scopedLocal)
          draftIdRef.current = scopedLocal.serverDraftId
          draftVersionRef.current = scopedLocal.serverVersion
          setDraftStatus('本地已保存，云端暂时无法读取')
        } else {
          setDraftStatus('云端草稿暂时无法读取，当前内容仍可本地保存')
        }
      } finally {
        window.clearTimeout(timeout)
        if (!cancelled) setDraftReady(true)
      }
    }
    void restoreDraft()
    return () => {
      cancelled = true
      window.clearTimeout(timeout)
      requestController.abort()
    }
  }, [applyDraftPayload, applyLifecycleStatus, cloudDraftId, conflictStorageKey, diagnostic, draftRestoreAttempt, fresh, freshId, lifecycle, localCopyKey, localStorageKey, persistLocal, validBoardIds, validBoardIdsKey])

  useLayoutEffect(() => {
    currentPayloadRef.current = currentPayload()
  }, [currentPayload])

  useEffect(() => {
    const payload = currentPayloadRef.current
    if (!draftReady || draftPublishedRef.current || draftExitedAfterSaveRef.current) return
    if (!hasMeaningfulPostDraftContent(payload)) {
      queuedSaveRef.current = null
      return
    }

    const localTimer = window.setTimeout(() => {
      if (!draftPublishedRef.current) persistLocal(payload)
    }, POST_DRAFT_LOCAL_CACHE_DEBOUNCE_MS)
    const serverTimer = window.setTimeout(() => {
      if (draftPublishedRef.current || draftExitedAfterSaveRef.current || explicitSaveRef.current) return
      persistLocal(payload)
      if (draftConflictRef.current) return
      void saveServerDraftRef.current(payload)
    }, POST_DRAFT_AUTOSAVE_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(localTimer)
      window.clearTimeout(serverTimer)
    }
  }, [currentPayload, draftReady, persistLocal])

  useEffect(() => {
    function flushDraft() {
      if (!draftReady || draftPublishedRef.current || draftExitedAfterSaveRef.current) return
      const payload = currentPayloadRef.current
      persistLocal(payload)
      if (draftConflictRef.current) return
      if (hasMeaningfulPostDraftContent(payload)) void saveServerDraftRef.current(payload)
    }
    function handleVisibilityChange() {
      if (document.visibilityState === 'hidden') flushDraft()
    }
    function handleOnline() {
      const payload = currentPayloadRef.current
      if (!draftPublishedRef.current && !draftConflictRef.current && hasMeaningfulPostDraftContent(payload)) {
        void saveServerDraftRef.current(payload)
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('online', handleOnline)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('online', handleOnline)
      flushDraft()
    }
  }, [draftReady, persistLocal])

  function restoreLatestServerDraft() {
    const conflict = draftConflictRef.current
    if (!conflict) return
    applyDraftPayload(conflict.latest)
    setEditorRevision((revision) => revision + 1)
    draftIdRef.current = conflict.latest.id
    draftVersionRef.current = conflict.latest.version
    lastServerUpdatedAtRef.current = conflict.latest.updatedAt
    lastSyncedPayloadKeyRef.current = postDraftPayloadKey(conflict.latest)
    setConflict(null)
    persistLocal(conflict.latest, conflict.latest.version)
    setDraftStatus('已使用云端最新草稿')
    try {
      window.localStorage.removeItem(conflictStorageKey)
    } catch {
      // Backup cleanup is best effort.
    }
  }

  function keepLocalDraft() {
    const conflict = draftConflictRef.current
    if (!conflict) return
    const local = currentPayload()
    draftIdRef.current = conflict.latest.id
    draftVersionRef.current = conflict.latest.version
    lastServerUpdatedAtRef.current = conflict.latest.updatedAt
    lastSyncedPayloadKeyRef.current = postDraftPayloadKey(conflict.latest)
    setConflict(null)
    persistLocal(local, conflict.latest.version)
    setDraftStatus('正在保存本机版本…')
    void saveServerDraftRef.current(local)
  }

  function saveConflictAsLocalCopy() {
    const conflict = draftConflictRef.current
    const payload = currentPayloadRef.current
    if (!conflict || !hasMeaningfulPostDraftContent(payload)) return
    const id = createUUID()
    if (!validPostDraftLocalCopyId(id)) return
    try {
      window.localStorage.setItem(postDraftLocalCopyPrefix(userId) + id, JSON.stringify(createStoredPostDraft(payload, null)))
    } catch {
      setDraftStatus('无法另存草稿，请检查浏览器存储空间')
      return
    }
    restoreLatestServerDraft()
    setDraftStatus('已另存为本机草稿，可在草稿箱打开')
  }

  async function saveDraftNow(exitAfterSave = false, accountTransitionOwner: string | null = null): Promise<boolean> {
    if (explicitSaveRef.current || submitGuard.current || draftExitedAfterSaveRef.current) return false
    if (draftConflictRef.current) {
      setShowDraftConflict(true)
      setDraftStatus('请先处理另一台设备产生的草稿冲突')
      return false
    }
    // An account transition must never resurrect a deleted draft or leave
    // original-account media waiting for a later upload under a new identity.
    const accountTransitionBlocked = () => !mountedRef.current || !draftReady ||
      accountTransitionOwner !== userId || remoteDeletedRef.current || draftPublishedRef.current ||
      (lifecycle && (lifecycleTerminalRef.current || lifecyclePendingRef.current || !lifecycleWrites)) ||
      editorMediaBusyRef.current || Boolean(videosUploaderRef.current?.hasLocalOnlyVideo()) ||
      Boolean(imagesUploaderRef.current?.getUploadState().blocked) ||
      Boolean(imagesUploaderRef.current?.getUploadState().pendingCount)
    if (accountTransitionOwner !== null && (exitAfterSave || accountTransitionBlocked())) return false
    const transitionPayloadKey = accountTransitionOwner !== null
      ? postDraftPayloadKey(currentPayloadRef.current) : null
    explicitSaveRef.current = true
    setIsExplicitSaving(true)
    try {
      if (exitAfterSave) {
        const deadline = Date.now() + 35_000
        while ((imagesUploaderRef.current?.getUploadState().pendingCount || editorMediaBusyRef.current || videosUploaderRef.current?.hasLocalOnlyVideo()) && mountedRef.current && Date.now() < deadline) {
          setDraftStatus('正在等待媒体上传完成，可在后台继续处理视频…')
          await new Promise<void>(resolve => window.setTimeout(resolve, 160))
        }
        if (!mountedRef.current) return false
        const uploadState=imagesUploaderRef.current?.getUploadState()
        if (uploadState?.blocked || editorMediaBusyRef.current || videosUploaderRef.current?.hasLocalOnlyVideo()) {
          setDraftStatus(uploadState?.waitingForLiveSource?'请先在图片区处理缺少动态资源的实况照片，再保存草稿。':'图片或视频尚未保存。请等待上传完成，或处理失败的项目后再保存。')
          return false
        }
      }
      const payload = currentPayloadRef.current
      if (!hasMeaningfulPostDraftContent(payload)) return false
      if (lifecycle && (lifecycleTerminalRef.current || lifecyclePendingRef.current || !lifecycleWrites)) return false
      if (remoteDeletedRef.current) {
        remoteDeletedRef.current = false
        setDraftDeleted(false)
        draftIdRef.current = undefined
        draftVersionRef.current = null
        lastServerUpdatedAtRef.current = null
        lastSyncedPayloadKeyRef.current = null
      }
      persistLocal(payload)
      if (saveInFlightRef.current) await saveInFlightRef.current
      if (!mountedRef.current || draftConflictRef.current || draftPublishedRef.current) return false
      const latest = currentPayloadRef.current
      if (!hasMeaningfulPostDraftContent(latest)) return false
      const key = postDraftPayloadKey(latest)
      if (transitionPayloadKey !== null && (accountTransitionBlocked() || transitionPayloadKey !== key)) return false
      setDraftStatus('正在保存…')
      explicitCloudAckRef.current = null
      await saveServerDraftRef.current(latest, true)
      // The last successful cloud response must match what the editor still contains.
      if (!mountedRef.current || draftConflictRef.current || draftPublishedRef.current ||
        !draftIdRef.current || !draftVersionRef.current || !lastServerUpdatedAtRef.current ||
        explicitCloudAckRef.current !== key || postDraftPayloadKey(currentPayloadRef.current) !== key) {
        if (explicitCloudAckRef.current === key && postDraftPayloadKey(currentPayloadRef.current) !== key)
          setDraftStatus('保存期间内容已变化。新内容已保留，请重新保存。')
        return false
      }
      setDraftStatus('草稿已保存')
      if (transitionPayloadKey !== null && accountTransitionBlocked()) return false
      if (exitAfterSave) {
        draftExitedAfterSaveRef.current = true
        queuedSaveRef.current = null
        let destination = { route: '/forum', restoreScroll: false }
        try { destination = markSavedDraftForumReturn(window.sessionStorage, 'viewer:' + userId, returnTo) }
        catch { /* storage not necessary for the cloud save */ }
        router.replace(destination.route, { scroll: !destination.restoreScroll })
      }
      return true
    } finally {
      explicitSaveRef.current = false
      if (mountedRef.current) setIsExplicitSaving(false)
    }
  }

  // Register the actual active editor in the current document's private draft
  // registry. Existing save/autosave behavior remains unchanged when no
  // multi-account transition occurs.
  const accountDraftCallbacks = useRef({
    status: (): AccountDraftStatus => 'busy',
    save: async (): Promise<boolean> => false,
    recoverLocal: async (): Promise<boolean> => false,
    discard: (): boolean => false,
    fingerprint: (): string => '',
  })
  accountDraftCallbacks.current = {
    status: () => {
      if (draftPublishedRef.current || draftExitedAfterSaveRef.current) return 'clean'
      if (!draftReady || draftConflictRef.current || remoteDeletedRef.current || explicitSaveRef.current ||
        (lifecycle && (lifecycleTerminalRef.current || lifecyclePendingRef.current || !lifecycleWrites)) ||
        submitGuard.current || saveInFlightRef.current || editorMediaBusyRef.current ||
        videosUploaderRef.current?.hasLocalOnlyVideo() || imagesUploaderRef.current?.getUploadState().blocked ||
        imagesUploaderRef.current?.getUploadState().pendingCount) return 'busy'
      const payload = currentPayloadRef.current
      if (!hasMeaningfulPostDraftContent(payload)) return 'clean'
      return draftIdRef.current && draftVersionRef.current !== null &&
        lastSyncedPayloadKeyRef.current === postDraftPayloadKey(payload) ? 'clean' : 'unsaved'
    },
    save: () => saveDraftNow(false, userId),
    recoverLocal: async () => {
      if(accountDraftCallbacks.current.status()!=='unsaved')return false
      const payload=currentPayloadRef.current
      try{
        const existing=parseStoredPostDraft(window.localStorage.getItem(localStorageKey),validBoardIds)
        // If the editor already has an identical independent local copy, do
        // not create a duplicate. A cloud continuation is never overwritten.
        if(!existing || existing.serverDraftId || existing.serverVersion!==null || postDraftPayloadKey(existing)!==postDraftPayloadKey(payload)){
          const id=createUUID()
          if(!validPostDraftLocalCopyId(id))return false
          const key=postDraftLocalCopyPrefix(userId)+id
          const serialized=JSON.stringify(createStoredPostDraft(payload,null))
          window.localStorage.setItem(key,serialized)
          if(window.localStorage.getItem(key)!==serialized)return false
        }
      }catch{return false}
      // A separate local copy never overwrites a cloud draft or another tab.
      draftExitedAfterSaveRef.current=true
      queuedSaveRef.current=null
      return true
    },
    discard: () => {
      if (accountDraftCallbacks.current.status() !== 'unsaved') return false
      // Server already confirmed the identity change. Do not delete any
      // existing cloud draft or separately saved local copy.
      draftExitedAfterSaveRef.current = true
      queuedSaveRef.current = null
      if (!localCopyKey && fresh && freshId) {
        try { window.localStorage.removeItem(localStorageKey) } catch { /* keep recovery copy */ }
      }
      return true
    },
    fingerprint: () => postDraftPayloadKey(currentPayloadRef.current) + ':' + (draftIdRef.current ?? '') + ':' + (draftVersionRef.current ?? ''),
  }

  useEffect(() => webAccountDocumentDraftGuard.add({
    ownerId: userId,
    status: () => accountDraftCallbacks.current.status(),
    save: () => accountDraftCallbacks.current.save(),
    recoverLocal: () => accountDraftCallbacks.current.recoverLocal(),
    discard: () => accountDraftCallbacks.current.discard(),
    fingerprint: () => accountDraftCallbacks.current.fingerprint(),
  }), [userId])

  function chooseCreateRequestKey() {
    if (attemptRef.current?.key) return attemptRef.current.key
    if (lifecycle) return createUUID()
    if (freshId) return freshId
    if (localCopyId && postCreateRequestHashInput(userId, localCopyId)) return localCopyId
    if (!previewCreateKeyRef.current) previewCreateKeyRef.current = createUUID()
    return previewCreateKeyRef.current
  }

  useEffect(() => {
    function afterPreviewHistory() {
      const pending = previewHistory.current
      if (!pending || !pending.token || window.history.state?.ecfcComposerPreview === pending.token) return
      previewHistory.current = null
      setPreview(null)
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: pending.y, behavior: 'instant' })
        if (pending.outcome === 'publish') formRef.current?.requestSubmit()
        else editorRef.current?.focus()
      })
    }
    window.addEventListener('popstate', afterPreviewHistory)
    return () => window.removeEventListener('popstate', afterPreviewHistory)
  }, [])

  useEffect(() => {
    if (!preview) return
    const timer = window.setInterval(() => {
      const next = imagesUploaderRef.current?.getLocalPreviewAssets() || []
      setPreviewAssets(current => JSON.stringify(current) === JSON.stringify(next) ? current : next)
    }, 300)
    return () => window.clearInterval(timer)
  }, [preview])

  async function openPostPreview() {
    if (submitGuard.current || explicitSaveRef.current || !draftReady || previewHistory.current) return
    const waiting: { token: string | null; outcome: null | 'publish' | 'editing'; y: number } = { token: null, outcome: null, y: window.scrollY }
    previewHistory.current = waiting
    const payload = currentPayload()
    const readyVideos = new Set(videosUploaderRef.current?.getReadyVideoIds() ?? [])
    if (payload.mediaOrder) {
      Object.assign(payload, projectComposerSlots(pickedSlots, imageUrls, videoAssetIds.filter(id => readyVideos.has(id))).ordered)
    } else payload.videoAssetIds = [...readyVideos]
    const live = editorRef.current?.getLiveContent()
    if (live) { payload.richContent = live.document; payload.content = live.plainText }
    let coverKey = chooseCreateRequestKey()
    if (!attemptRef.current && (cloudDraftId || localCopyId)) {
      try {
        const saved = JSON.parse(sessionStorage.getItem(attemptStorageKey) || 'null')
        if (typeof saved?.fingerprint === 'string' && postCreateRequestHashInput(userId, saved?.key)) coverKey = saved.key
      } catch { /* the regular in-memory key remains stable */ }
    }
    const id = await previewPostIdForCreateRequest(userId, coverKey).catch(() => null)
    if (!mountedRef.current || previewHistory.current !== waiting) return
    if (!id) {
      previewHistory.current = null
      setErrors(previous => ({ ...previous, form: '当前浏览器暂不支持安全生成封面预览。编辑内容已保留。' }))
      return
    }
    const token = createUUID()
    try {
      window.history.pushState({ ...(window.history.state ?? {}), ecfcComposerPreview: token }, '', window.location.href)
      waiting.token = token
    } catch { /* basic preview still works without history access */ }
    setPreviewAssets(imagesUploaderRef.current?.getLocalPreviewAssets() || [])
    setPreview({ id, payload })
  }

  function finishPostPreview(outcome: 'editing' | 'publish') {
    const pending = previewHistory.current
    if (!pending || pending.outcome) return
    pending.outcome = outcome
    if (pending.token && window.history.state?.ecfcComposerPreview === pending.token) {
      window.history.back()
      return
    }
    previewHistory.current = null
    setPreview(null)
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: pending.y, behavior: 'instant' })
      if (outcome === 'publish') formRef.current?.requestSubmit()
      else editorRef.current?.focus()
    })
  }

  function addPastedImagesToAttachments(files: File[]) {
    imagesUploaderRef.current?.addFiles(files)
  }

  function requestPublish(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitGuard.current || explicitSaveRef.current || draftExitedAfterSaveRef.current || previewHistory.current || !draftReady || draftPublishedRef.current || showPublishConfirm || imagesUploading || editorMediaBusy || waitingToSubmit) return
    const issues: Record<string,string> = {}
    if (!boardId) issues.boardId = '请选择有效发布板块'
    if (title.trim().length < 3) issues.title = '标题不能少于 3 个字'
    if (!pendingSticker && content.trim().length < 5) issues.content = '正文不能少于 5 个字'
    if (publishMode === 'SCHEDULED' && !parseDateTimeLocalInZone(scheduledPublishLocal)) {
      issues.scheduledPublishAt = '请选择有效的计划发布时间'
    }
    if (Object.keys(issues).length) {
      setErrors({ form:'请检查标出的发帖内容。', ...issues })
      return
    }
    setErrors({})
    diagnostic('confirmation', 'opened-by-submit')
    setShowPublishConfirm(true)
  }

  function publishIntentKey() {
    // Durable video IDs will arrive during transfer; all other confirmed
    // content/settings must remain unchanged for the automatic submission.
    return postDraftPayloadKey({...currentPayload(), videoAssetIds: [], mediaOrder: undefined}) +
      (slotsEnabled ? JSON.stringify(pickedSlots.map(slot => slot.key)) : '')
  }

  useEffect(() => {
    const intent = queuedPublishRef.current
    if (!intent) return
    if (intent !== publishIntentKey() || videoPublishReadiness === 'BLOCKED') {
      clearQueuedPublish()
      setErrors({form: videoPublishReadiness === 'BLOCKED'
        ? '视频上传未完成，重试或移除后请重新提交。' : '帖子内容已修改，请重新确认发布。'})
    } else if (videoPublishReadiness === 'READY' && !videosUploaderRef.current?.hasLocalOnlyVideo()) {
      clearQueuedPublish()
      void submitPost()
    }
  })

  async function submitPost() {
    setShowPublishConfirm(false)
    if (submitGuard.current || explicitSaveRef.current || draftExitedAfterSaveRef.current || !draftReady || draftPublishedRef.current) return
    if (lifecycle && (!lifecycleWrites || lifecycleTerminalRef.current || lifecyclePendingRef.current)) {
      setErrors({form:'此草稿暫不能再次發佈，請到草稿箱查看最新狀態。'})
      return
    }
    const uploadState=imagesUploaderRef.current?.getUploadState()
    if (videoPublishReadiness === 'BLOCKED') { setErrors({ form: '请重试上传或移除未完成的视频' }); return }
    if (videoPublishReadiness === 'TRANSFERRING' || videosUploaderRef.current?.hasLocalOnlyVideo()) {
      if (!queuedPublishRef.current) queuedPublishRef.current = publishIntentKey()
      setWaitingToSubmit(true)
      return
    }
    if (imagesUploading || editorMediaBusy || uploadState?.blocked) {
      setErrors({ form: uploadState?.waitingForLiveSource?'请先在图片区处理缺少动态资源的实况照片，再发布。': '图片仍在处理中，请等待上传完成后再发布。' })
      return
    }
    setErrors({})
    let scheduledPublishAt: Date | null = null
    if (publishMode === 'SCHEDULED') {
      scheduledPublishAt = parseDateTimeLocalInZone(scheduledPublishLocal)
      if (!scheduledPublishAt) {
        setErrors({ scheduledPublishAt: '请选择有效的计划发布时间' })
        return
      }
    }
    const submittedPayload = currentPayload()
    if (slotsEnabled && (!submittedPayload.mediaOrder || pickedSlots.some(slot => !slot.value))) {
      setErrors({form: '请等待附件处理完成后再发布。'}); return
    }
    const submissionDraftKey = postDraftPayloadKey(submittedPayload)
    submitGuard.current = true
    setIsSubmitting(true)
    if (fresh) persistLocal(submittedPayload)
    try {
      const body = JSON.stringify({
          boardId,
          title,
          content,
          richContent,
            imageUrls: submittedPayload.imageUrls,
            ...(submittedPayload.videoAssetIds?.length ? { videoAssetIds: submittedPayload.videoAssetIds } : {}),
            ...(submittedPayload.mediaOrder ? { mediaOrder: submittedPayload.mediaOrder } : {}),
            stickerId: pendingSticker?.id || undefined,
          topicNames,
          expiryType: expiryType || null,
          visibility,
          publishMode,
          ...(scheduledPublishAt ? { scheduledPublishAt: scheduledPublishAt.toISOString() } : {}),
      })
      // Keep only a digest and request key in this tab; no post body, media or token.
      const fingerprint = window.crypto?.subtle
        ? Array.from(new Uint8Array(await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))), (byte) => byte.toString(16).padStart(2, '0')).join('')
        : ''
      if (!attemptRef.current && fingerprint) {
        try {
          const saved = JSON.parse(sessionStorage.getItem(attemptStorageKey) || 'null')
          if (typeof saved?.key === 'string' && typeof saved?.fingerprint === 'string'
            && (saved.fingerprint === fingerprint || (freshId && saved.key === freshId) || cloudDraftId || localCopyId)) attemptRef.current = saved
        } catch { /* this tab may not allow storage */ }
      }
      if (attemptRef.current && attemptRef.current.fingerprint !== fingerprint) {
        // A retry with different content must never submit under the old
        // receipt, nor create another post while the original is unconfirmed.
        const receipt = await composerFetch('/api/posts?submission=1', {
          cache: 'no-store',
          headers: { 'X-Post-Submission-Lookup': attemptRef.current.key },
        }, 5_000).catch(() => null)
        if (!receipt?.ok) {
          setErrors({ form: '上一笔发布尚未确认。请保留当前草稿，恢复当时的内容后重试；当前修改不会被清除。' })
          return
        }
        const next = currentPayloadRef.current
        try {
          window.localStorage.setItem(postDraftLocalCopyPrefix(userId) + createUUID(), JSON.stringify(createStoredPostDraft(next, null)))
          setErrors({ form: '上一笔发布已确认。后续修改已另存到草稿箱，可打开后作为新帖发布。' })
        } catch {
          setErrors({ form: '上一笔发布已确认。后续修改无法另存，请先复制内容。' })
        }
        return
      }
      // A known submission may have crossed its scheduled cutoff while the
      // connection was down. Let the server check its original receipt first.
      if (!attemptRef.current && scheduledPublishAt) {
        const validationError = getScheduledPostValidationError(scheduledPublishAt, canScheduleNextDay, new Date())
        if (validationError) {
          setErrors({ scheduledPublishAt: getScheduledPostValidationMessage(validationError) })
          return
        }
      }
      const checkExisting = Boolean(attemptRef.current || !lifecycle && localCopyId)
      // An explicitly selected cloud draft may have a save already in flight.
      // Wait briefly for its acknowledged version, but never block publishing.
      if ((lifecycle || !fresh) && saveInFlightRef.current) {
        const inflight = saveInFlightRef.current
        let timer: number | undefined
        await Promise.race([inflight, new Promise<void>(resolve => { timer = window.setTimeout(resolve, 2_000) })]).catch(() => undefined)
        window.clearTimeout(timer)
      }
      const attempt = attemptRef.current || { key: chooseCreateRequestKey(), fingerprint }
      attemptRef.current = attempt
      if (fingerprint) {
        try { sessionStorage.setItem(attemptStorageKey, JSON.stringify(attempt)) } catch { /* in-memory retry still works */ }
      }
      const sendPost = () => composerFetch('/api/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Post-Create-Key': attempt.key,
          ...(lifecycle ? lifecycleDraftHeaders : freshId === attempt.key ? { 'X-Post-Composer-Fresh': '1' } : {}),
          ...(!draftConflictRef.current && draftIdRef.current && draftVersionRef.current !== null && lastServerUpdatedAtRef.current ? {
            'X-Post-Draft-Id': draftIdRef.current, 'X-Post-Draft-Version': String(draftVersionRef.current), 'X-Post-Draft-Updated-At': lastServerUpdatedAtRef.current,
          } : {}),
        },
        body,
      }, 25_000)
      const lookupReceipt = () => composerFetch('/api/posts?submission=1', {
        cache: 'no-store',
        headers: { 'X-Post-Submission-Lookup': attempt.key },
      }, 5_000)
      const saveLifecyclePublishSnapshot = async () => {
        if (lifecycleTerminalRef.current || lifecyclePendingRef.current || draftConflictRef.current) return false
        if (draftIdRef.current && draftVersionRef.current && lastSyncedPayloadKeyRef.current===submissionDraftKey) return true
        // A lost autosave acknowledgement must not race a fresh publish CAS.
        if (saveInFlightRef.current) return false
        const id=lifecycleId()
        persistLocal(submittedPayload)
        const save=await composerFetch('/api/posts/draft', {method:'PUT',
          headers:{...lifecycleDraftHeaders,'Content-Type':'application/json'},
          body:JSON.stringify({...submittedPayload,draftId:id,expectedVersion:draftVersionRef.current}),
        },6_000)
        const data=await save.json().catch(()=>null)
        const row=data?.draft as LifecycleDraftEntry|undefined
        if(row && isTerminalDraft(row)) applyLifecycleStatus(row)
        if(!save.ok || row?.id!==id || row.state!=='ACTIVE' || !row.draft) return false
        draftIdRef.current=id
        draftVersionRef.current=row.version
        lastServerUpdatedAtRef.current=row.updatedAt
        lastSyncedPayloadKeyRef.current=submissionDraftKey
        persistLocal(submittedPayload,row.version)
        return true
      }
      let receiptWasRecovered = false
      let response: Response
      try {
        const existing = checkExisting ? await lookupReceipt() : null
        if (existing && existing.status !== 404 && !existing.ok) {
          setErrors({ form: '暂时无法核实上一次提交结果，请联网后重试。草稿未清除。' })
          return
        }
        receiptWasRecovered = existing?.ok === true
        if (!receiptWasRecovered && lifecycle && !await saveLifecyclePublishSnapshot()) {
          setErrors({form:'尚未確認保存這個草稿版本。已保留目前內容，請同步後再發佈。'})
          return
        }
        response = existing?.ok ? existing : await sendPost()
      } catch {
        response = await lookupReceipt()
        receiptWasRecovered = response.ok
        if (!response.ok) {
          setErrors({ form: '尚未确认发布结果。内容已保留；重新提交时会先检查原发布结果。' })
          return
        }
      }
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (lifecycle && response.status===409) {
          const id=draftIdRef.current || lifecycleIdRef.current || cloudDraftId
          if(id) {
            const state=await readLifecycleDrafts(new URLSearchParams({id})).catch(()=>null)
            applyLifecycleStatus(state?.drafts.find(row=>row.id===id))
          }
        }
        // Clear the intent only for a definite rejection, not loss of state.
        if ([400, 401, 403, 404, 413, 422].includes(response.status)) {
          attemptRef.current = null
          try { sessionStorage.removeItem(attemptStorageKey) } catch { /* unavailable storage */ }
        }
        setErrors({ form: typeof data?.message === 'string' ? data.message : '发布帖子暂时失败，请稍后重试', ...data?.errors })
        return
      }
      const postId = typeof data?.post?.id === 'string' ? data.post.id : ''
      const videoProcessingStatus = data?.videoProcessingStatus ?? data?.post?.videoProcessingStatus
      const isPending = data?.moderationStatus === 'PENDING' || data?.post?.moderationStatus === 'PENDING'
      const isScheduled = data?.publicationStatus === 'SCHEDULED'
      if (!postId) {
        console.error('[post:create:invalid-response]', { hasPost: Boolean(data?.post), status: data?.moderationStatus })
        setErrors({ form: '帖子已提交，但跳转地址异常，请刷新帖子列表查看。' })
        return
      }

      if (lifecycle && videoProcessingStatus === 'FAILED') {
        attemptRef.current=null
        try { sessionStorage.removeItem(attemptStorageKey) } catch { /* optional storage */ }
        const id=draftIdRef.current || lifecycleIdRef.current || cloudDraftId
        if(id) {
          const status=await readLifecycleDrafts(new URLSearchParams({id})).catch(()=>null)
          const entry=status?.drafts.find(row=>row.id===id)
          applyLifecycleStatus(entry)
          if(entry?.state==='ACTIVE') {
            draftVersionRef.current=entry.version
            lastServerUpdatedAtRef.current=entry.updatedAt
          }
        }
        setErrors({form:'影片處理失敗，草稿已保留。請更換失敗的影片後再試。'})
        return
      }
      if (lifecycle && videoProcessingStatus === 'PROCESSING') {
        lifecyclePendingRef.current=true
        queuedSaveRef.current=null
        router.replace('/drafts')
        return
      }
      if (lifecycle) {
        const id=draftIdRef.current || lifecycleIdRef.current || cloudDraftId
        if(id) {
          const status=await readLifecycleDrafts(new URLSearchParams({id})).catch(()=>null)
          applyLifecycleStatus(status?.drafts.find(row=>row.id===id))
        }
      }
      // A successful Post create comes first. Only then clear the private
      // draft; a failed create therefore leaves both server and local copies.
      draftPublishedRef.current = true
      queuedSaveRef.current = null
      // Never delete another tab's newer draft, or an unrelated local backup.
      try {
        const key = draftConflictRef.current ? conflictStorageKey : localStorageKey
        const latest = parseStoredPostDraft(window.localStorage.getItem(key))
        if (!lifecycle && latest && (!receiptWasRecovered || !localCopyId || checkExisting && attempt.fingerprint === fingerprint && attempt.key !== localCopyId)
          && postDraftPayloadKey(latest) === submissionDraftKey
          && (fresh || localCopyKey || latest.serverDraftId === draftIdRef.current)) {
          window.localStorage.removeItem(key)
        }
      } catch { /* storage denied */ }

      attemptRef.current = null
      try { sessionStorage.removeItem(attemptStorageKey) } catch { /* unavailable storage */ }
      if (postDraftPayloadKey(currentPayloadRef.current) !== submissionDraftKey) {
        // Edits made during the request are not part of the submitted post.
        try { window.localStorage.setItem(postDraftLocalCopyPrefix(userId) + createUUID(), JSON.stringify(createStoredPostDraft(currentPayloadRef.current, null))) } catch { /* Storage may be unavailable; keep the editor open. */
          setErrors({ form: '帖子已提交，但本机无法另存随后输入的修改。请先复制这些修改。' })
          return
        }
      }
      applyDraftPayload({ boardId: initialBoardIdRef.current, title: '', content: '', richContent: null, imageUrls: [], pendingSticker: null, topicNames: [], expiryType: null })
      setPublishMode('IMMEDIATE')
      setScheduledPublishLocal('')
      setVisibility('PUBLIC')
      setImagesUploading(false)
        setVideoAssetIds([])
      setPickerOpen(false)
      setPhotoOpen(false)
      setTopicOpen(false)
      draftIdRef.current = undefined
      draftVersionRef.current = null
      lastServerUpdatedAtRef.current = null
      lastSyncedPayloadKeyRef.current = null

      if (videoProcessingStatus === 'PROCESSING' || videoProcessingStatus === 'FAILED') {
        try { sessionStorage.setItem('forum-video-submission:' + userId, videoProcessingStatus) } catch { /* navigation still works */ }
        router.replace('/forum')
      } else if (isPending || isScheduled) {
        const submittedParams = new URLSearchParams({
          postId,
          status: typeof data?.moderationStatus === 'string' ? data.moderationStatus : 'PENDING',
        })
        if (typeof data?.scheduledPublishAt === 'string') submittedParams.set('scheduledPublishAt', data.scheduledPublishAt)
        if (returnTo) submittedParams.set('returnTo', returnTo)
        router.replace(`/post/submitted?${submittedParams.toString()}`)
      } else {
        router.replace(postDetailHref(postId, returnTo))
      }
    } catch (error) {
      console.error('[post:create:request]', {
        name: error instanceof Error ? error.name : undefined,
      })
      setErrors({ form: '网络连接失败，请检查网络后重试' })
    } finally {
      submitGuard.current = false
      setIsSubmitting(false)
    }
  }

  const hasDraftContent = hasMeaningfulPostDraftContent(currentPayload())

  const legacyWorkflowItems = [
    ...imageUrls.map((url, index) => ({ key:'photo:' + url, url, remove:() => imagesUploaderRef.current?.removeUploadedMedia(url),
      moveEarlier:index > 0 ? () => imagesUploaderRef.current?.moveUploadedMedia(url, -1) : undefined,
      moveLater:index < imageUrls.length - 1 ? () => imagesUploaderRef.current?.moveUploadedMedia(url, 1) : undefined })),
    ...videoAssetIds.map(id => ({ key:'video:' + id, url:'/api/media/post-video/' + id + '/cover' })),
  ]
  const projectedSlots = slotsEnabled ? projectComposerSlots(pickedSlots, imageUrls, videoAssetIds) : null
  const orderedWorkflowItems = projectedSlots?.exact ? projectedSlots.arranged.map((slot, index, items) => ({
    key: slot.key,
    editTargetKey: slot.kind === 'I' ? 'photo:' + slot.value : 'video:' + slot.value,
    url: slot.kind === 'I' ? slot.value : '/api/media/post-video/' + slot.value + '/cover',
    remove: slot.kind === 'I' ? () => imagesUploaderRef.current?.removeUploadedMedia(slot.value) : undefined,
    moveEarlier: index > 0 ? () => mediaSlots.move(slot.key, items[index - 1].key) : undefined,
    moveLater: index + 1 < items.length ? () => mediaSlots.move(slot.key, items[index + 1].key) : undefined,
  })) : legacyWorkflowItems
  const workflowItems = workflow.mobile ? withWorkflowVideos(withWorkflowPhotos(orderedWorkflowItems, workflowPhotos), workflowVideos.items, videosUploaderRef) : orderedWorkflowItems
  const hasWorkflowMedia = workflowItems.length > 0 || workflowHasPendingImages || videosBusy
  const imageDrop=useDesktopImageDrop({
    disabled:()=>!draftReady || submitGuard.current || explicitSaveRef.current || draftExitedAfterSaveRef.current || draftPublishedRef.current || Boolean(previewHistory.current) || showPublishConfirm || waitingToSubmit || editorMediaBusyRef.current || lifecycleTerminalRef.current,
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

  function cancelMobilePublisher(event: React.MouseEvent<HTMLAnchorElement>) {
    if (isSubmitting || isExplicitSaving || waitingToSubmit) { event.preventDefault(); return }
    if (!hasDraftContent && !hasWorkflowMedia && !editorMediaBusy && !imagesUploaderRef.current?.getUploadState().blocked) return
    event.preventDefault()
    setWorkflowExitOpen(true)
  }

  return (
    <form ref={formRef} noValidate onSubmit={requestPublish} {...imageDrop.props} className={composerPanel + " " + styles.composer + " " + imageDrop.className} data-composer-workflow={mobileWorkflow ? workflow.step : undefined} data-composer-ready={draftReady}>
      <div className="workflow-desktop-header">
      <DesktopImageDropHint active={imageDrop.active}/>
      <PostComposerHeader title="发布帖子" hideTitle cancelHref={returnTo || '/forum'} onCancel={event => { if (explicitSaveRef.current) event.preventDefault() }}>
        <div className="post-composer-header-actions ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap">
          <button type="button" onClick={() => void saveDraftNow(true)} disabled={!draftReady || isSubmitting || isExplicitSaving || !hasDraftContent} className="post-composer-header-secondary">
            {isExplicitSaving ? '保存中…' : '保存'}
          </button>
          <button type="button" onClick={() => void openPostPreview()} disabled={!draftReady || isSubmitting || isExplicitSaving || (!hasDraftContent && !imagesUploading)} className="post-composer-header-secondary">预览</button>
          <button type="submit" disabled={isSubmitting || isExplicitSaving || imagesUploading || editorMediaBusy || waitingToSubmit || !draftReady} className={composerSubmit}>
            {isSubmitting ? '发布中…' : waitingToSubmit ? '上传完成后提交' : '发布'}
          </button>
        </div>
      </PostComposerHeader>
      </div>
      <MobilePostWorkflowHeader workflow={workflow} hasMedia={hasWorkflowMedia} disabled={!draftReady || isSubmitting || isExplicitSaving}
        cancelHref={returnTo || '/forum'} onCancel={cancelMobilePublisher} onPick={pickWorkflowMedia}
        pickLabel={videoPickerEnabled ? '选择图片/视频' : '选择图片'} composeAction={<button type="button" onClick={() => void saveDraftNow(true)} disabled={!draftReady || isSubmitting || isExplicitSaving || !hasDraftContent} className="post-composer-header-secondary">存草稿</button>} />
      {workflowExitOpen ? <ComposerModal title="离开发布器？" onClose={() => setWorkflowExitOpen(false)}>
        <p className="text-sm">保存后可以从草稿箱继续；尚未上传的媒体不会出现在草稿里。</p>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button type="button" className={composerTool} onClick={() => setWorkflowExitOpen(false)}>继续编辑</button>
          <Link href={returnTo || '/forum'} className={composerTool}>直接离开</Link>
          <button type="button" className={composerSubmit} disabled={!hasDraftContent} onClick={() => { setWorkflowExitOpen(false); void saveDraftNow(true) }}>保存草稿并离开</button>
        </div>
      </ComposerModal> : null}
      {preview ? <PostComposerPreview payload={preview.payload.mediaOrder ? preview.payload : { ...preview.payload, imageUrls }} postId={preview.id}
        author={author ?? { nickname: '当前用户' }} localMedia={previewAssets}
        onClose={() => finishPostPreview('editing')} onPublish={() => finishPostPreview('publish')} publishDisabled={videosBusy} /> : null}
      {waitingToSubmit ? <p role="status" className="px-3 py-2 text-sm">正在上传视频，上传完成后会自动提交。<button type="button" className="ml-2 underline" onClick={clearQueuedPublish}>取消提交</button></p> : null}
      {showPublishConfirm && draftReady ? <ComposerPublishConfirmation description={publishMode === 'SCHEDULED' ? ('计划发布时间：' + scheduledPublishLocal.replace('T', ' ') + '（北京时间）') : '确认提交这篇帖子。'} onConfirm={() => void submitPost()} onCancel={() => setShowPublishConfirm(false)} /> : null}
      <div className={"flex min-w-0 items-center justify-between gap-2 px-4 pt-2 text-xs text-slate-500 sm:px-7 dark:text-slate-400 " + styles.draftNotice} data-draft-notice={draftConflict || draftReadIssue || draftDeleted || (hasDraftContent && shownDraftStatus) ? "visible" : undefined}>
        {draftConflict ? <button type="button" onClick={() => setShowDraftConflict(true)} className="min-w-0 text-left font-semibold text-brand-700 dark:text-sky-300">草稿版本冲突，点击处理</button>
          : <span role="status" className="min-w-0 break-words">{hasDraftContent || lifecycle && draftDeleted ? shownDraftStatus : ''}{!lifecycle && draftDeleted ? '可手动另存为新草稿。' : ''}</span>}
        {draftReadIssue && draftReady ? <button type="button" className="shrink-0 underline" onClick={() => { if (hasDraftContent) void saveDraftNow(); else setDraftRestoreAttempt((attempt) => attempt + 1) }}>重试同步</button> : null}
        <Link href="/drafts" className="workflow-existing-drafts-link shrink-0 py-1 font-semibold text-brand-700 hover:underline dark:text-sky-300">云端草稿箱</Link>
      </div>
      <div className={composerSection + ' post-composer-workspace'}>
      <div className="post-composer-main min-w-0 space-y-5">
      {errors.form ? <p className="text-sm font-bold text-red-600">{errors.form}</p> : null}
      {draftConflict && showDraftConflict ? (
        <ComposerDraftConflict onClose={() => setShowDraftConflict(false)}>
          <p className="text-sm font-semibold">这份草稿已在另一台设备更新。</p>
          <div className="mt-2 grid gap-2 text-sm">
            <p className="[overflow-wrap:anywhere]"><strong>本机：</strong>{title || '未命名草稿'} · {content.slice(0, 100)}</p>
            <p className="[overflow-wrap:anywhere]"><strong>云端：</strong>{draftConflict.latest.title || '未命名草稿'} · {draftConflict.latest.content.slice(0, 100)}</p>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">云端更新：{new Date(draftConflict.latest.updatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}（北京时间）</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={restoreLatestServerDraft} className={composerSubmit}>使用云端最新</button>
            <button type="button" onClick={keepLocalDraft} className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-semibold dark:border-slate-700">保留当前内容并覆盖云端</button>
            <button type="button" onClick={saveConflictAsLocalCopy} className="min-h-10 rounded-xl border border-slate-300 px-3 text-sm font-semibold dark:border-slate-700">另存为本机草稿</button>
          </div>
        </ComposerDraftConflict>
      ) : null}
      {workflow.mobile && workflowVideos.error ? <p role="status" className="text-sm text-[var(--foreground-muted)]">{workflowVideos.error}</p> : null}
      <MobilePostMediaStage items={workflowItems} onAdd={pickWorkflowMedia} workflow={workflow} disabled={!draftReady || isSubmitting || isExplicitSaving} />
      {workflow.mobile && (workflow.step === 'compose' || (workflow.step === 'select' && workflowItems.length > 0)) ? <MobilePostMediaStrip
        items={workflowItems} showUploading={videosBusy && workflowVideos.items.length === 0}
        disabled={!draftReady || isSubmitting || isExplicitSaving}
        onMedia={workflow.openMedia} onStatus={() => workflow.go('media')}
        onAdd={pickMediaFromToolbar} /> : null}
      <div className={"workflow-media-content " + styles.desktopMedia}>
      <div id="composer-photos" hidden={!photoOpen && !imagesUploading && imageUrls.length === 0}>
        <ContentImageUploader ref={imagesUploaderRef} value={imageUrls} toolbarPicker postMediaPicker onWorkflowPhotos={workflow.mobile ? setWorkflowPhotos : undefined} onPickMedia={slotsTracking ? count => {
          if (workflow.mobile) setPreservingOrderedDraft(true)
          return mediaSlots.start(count)
        } : undefined}
          onAdmitMedia={slotsTracking ? mediaSlots.admit : undefined}
          onImageUploadReplaced={slotsTracking ? (oldUrl, url) => mediaSlots.replace('I', oldUrl, url) : undefined}
          onUploadedImagesReordered={slotsTracking ? mediaSlots.reorderImages : undefined}
          onImageUploadDiscarded={slotsTracking ? url => mediaSlots.discard('I', url) : undefined}
          onImageUploadSettled={slotsTracking ? (slot, url) => mediaSlots.settle(slot, 'I', url) : undefined}
          onStandaloneVideos={videoPickerEnabled ? files => videosUploaderRef.current?.addFiles(files) : undefined} onChange={setImageUrls} onBusyChange={setImagesUploading} onUploadStateChange={state => setWorkflowHasPendingImages(state.pendingCount > 0 || state.failedCount > 0)} showTransferProgress composerGallery />
      </div>
      <PostComposerVideos ref={videosUploaderRef} onWorkflowVideos={workflow.mobile ? setWorkflowVideos : undefined} onAvailabilityChange={setVideoPickerEnabled} ids={videoAssetIds} disabled={isSubmitting || isExplicitSaving || !draftReady}
        onBusyChange={setPostVideoBusy} asyncPublication
        onPublishReadinessChange={setVideoPublishReadiness}
        onPublishIntentInvalidated={clearQueuedPublish}
        onVideoUploadSettled={slotsTracking ? mediaSlots.settleVideo : undefined}
        onDurable={id => setVideoAssetIds(current => current.includes(id) ? current : [...current, id])}
        onReady={id => setVideoAssetIds(current => current.includes(id) ? current : [...current, id])}
        onRemove={id => { if (slotsTracking) mediaSlots.discard('V', id); setVideoAssetIds(current => current.filter(existing => existing !== id)) }} />
      </div>
      <div className={"workflow-compose-content space-y-5 " + styles.writing} data-format-tools-open={!workflow.mobile || formatToolsOpen}>
      <label className="block">
        <span className="sr-only">标题</span>
        <ComposerTitleField value={title} onChange={setTitle} mobile={workflow.mobile} visible={workflow.step === 'compose'} />
        {errors.title ? <p className="mt-2 text-sm font-bold text-red-600">{errors.title}</p> : null}
      </label>
      <div className="post-composer-writing min-w-0" role="group" aria-label="正文">
        <div className="min-w-0">
          {draftReady ? (
            <ComposerEditorBoundary key={editorRevision} fallback={(retry) => <div className="space-y-2 p-3">
              <p role="status" className="text-sm">排版工具暂不可用，可继续编辑纯文字或重试。</p>
              <textarea aria-label="正文（纯文字）" value={content} onChange={(event) => {
                if (richContent && !editorFallbackArchivedRef.current) {
                  // Keep inline media and formatting in a recoverable account-scoped copy
                  // before accepting the first plain-text-only edit.
                  try {
                    window.localStorage.setItem(postDraftLocalCopyPrefix(userId) + createUUID(), JSON.stringify(createStoredPostDraft(currentPayloadRef.current, null)))
                    editorFallbackArchivedRef.current = true
                    setEditorFallbackNotice('已在草稿箱留存原排版和正文图片；当前编辑只保存纯文字。')
                  } catch {
                    setEditorFallbackNotice('无法备份原排版，请先重试加载编辑器。')
                    return
                  }
                }
                setContent(event.target.value)
                setRichContent(null)
              }} className={composerControl} />
              {editorFallbackNotice ? <p role="status" className="text-xs">{editorFallbackNotice}</p> : null}
              <button type="button" className={composerTool} onClick={retry}>重新加载编辑器</button>
            </div>}>
            <RichTextEditor
              key={editorRevision}
              ref={editorRef}
              initialContent={content}
              initialRichContent={richContent}
              onChange={(nextRichContent, plainText) => {
                setRichContent(nextRichContent)
                setContent(plainText)
              }}
              onBusyChange={(busy) => { editorMediaBusyRef.current = busy; setEditorMediaBusy(busy) }}
              pasteImagesToAttachments
              onPasteImagesToAttachments={addPastedImagesToAttachments}
            />
            </ComposerEditorBoundary>
          ) : <div className="rich-text-editor-loading" aria-live="polite">正在恢复草稿…</div>}
        </div>
        {errors.content ? <p className="mt-2 text-sm font-bold text-red-600">{errors.content}</p> : null}

      <div className="post-composer-quick-tools relative flex min-w-0 flex-wrap items-center gap-x-1" aria-label="创作工具">
        <button type="button" className={composerTool} hidden={workflow.mobile && hasWorkflowMedia} aria-expanded={photoOpen} aria-controls="composer-photos" onClick={pickMediaFromToolbar}>
          <span aria-hidden="true" className="text-sky-700 dark:text-sky-400">▧</span> {videoPickerEnabled ? '图片/视频' : '图片'}{imageUrls.length ? ' ' + imageUrls.length : ''}
        </button>
        <button type="button" className={composerTool} aria-expanded={topicOpen} aria-controls="composer-topics" onClick={() => setTopicOpen((value) => !value)}>
          <span aria-hidden="true" className="text-sky-700 dark:text-sky-400">#</span> 话题{topicNames.length ? ' ' + topicNames.length : ''}
        </button>
        <button type="button" className={composerTool} aria-expanded={pickerOpen} onPointerDown={(event) => event.stopPropagation()} onClick={() => setPickerOpen((value) => !value)}>
          <span aria-hidden="true" className="text-sky-700 dark:text-sky-400">☺</span> 表情
        </button>
        <StickerPicker
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          onSelectSticker={(sticker) => {
            setPendingSticker(sticker)
            setPickerOpen(false)
          }}
          onSelectEmoji={(emoji) => editorRef.current?.insertText(emoji)}
        />
        {workflow.mobile ? <button type="button" className={composerTool} aria-expanded={formatToolsOpen} onPointerDown={event => { if (event.pointerType === "mouse") event.preventDefault() }} onClick={() => setFormatToolsOpen(current => !current)}><span aria-hidden="true">Aa</span> 格式</button> : null}
      </div>
      </div>
      </div>
      <div className="workflow-compose-content">
      <div id="composer-topics" hidden={!topicOpen && !errors.topicNames}>
        <PostTopicPicker value={topicNames} onChange={setTopicNames} error={errors.topicNames} />
      </div>
      {!topicOpen && topicNames.length ? <p className="flex min-w-0 flex-wrap gap-2 text-sm text-sky-700 dark:text-sky-400">{topicNames.map((name) => <span key={name} className="[overflow-wrap:anywhere]">#{name}</span>)}</p> : null}
      </div>
      </div>
      <PostComposerSettings groupTiming={workflow.mobile}
        timingLabel={[expiryType && POST_EXPIRY_OPTIONS.find(option => option.value === expiryType)?.label,
          publishMode === 'SCHEDULED' && (scheduledPublishLocal.replace('T', ' ') || '定时发布')].filter(Boolean).join(' · ')}>
      <PostComposerValueSetting actual={boardId} onApply={setBoardId} title="发布板块" icon="board" value={boards.find((board) => board.id === boardId)?.name || '请选择'} forceOpen={Boolean(errors.boardId)}>
      {(pending, propose) => (
      <div className="min-w-0">
        <ComposerChoiceList label="发布板块" options={boards.map((board) => ({ value: board.id, label: board.name }))} value={pending} onChange={propose} />
        {errors.boardId ? <p className="mt-2 text-sm font-bold text-red-600">{errors.boardId}</p> : null}
      </div>
      )}
      </PostComposerValueSetting>
      <PostComposerValueSetting actual={expiryType} onApply={(value) => { setDraftExpiryNotice(null); setExpiryType(value) }} title="限时发布" icon="expiry" value={POST_EXPIRY_OPTIONS.find((option) => option.value === expiryType)?.label || '不限时'}>
      {(pending, propose) => (
      <div className="min-w-0">
        <ComposerChoiceList label="限时发布" options={[{ value: '', label: '普通帖子（永久）' }, ...POST_EXPIRY_OPTIONS]} value={pending} onChange={propose} disabled={!draftReady} />
        {!draftReady ? <span className="mt-1 block text-xs font-bold text-amber-600" role="status">正在恢复草稿，恢复完成后才能选择限时发布；草稿不会覆盖你已做的选择。</span> : null}
        {draftExpiryNotice ? <span className="mt-1 block text-xs font-bold text-amber-600" role="status">{draftExpiryNotice}</span> : null}
        <span className="mt-1 block text-xs font-bold text-slate-400">普通用户帖子从审核通过公开时开始计算；编辑不能延长时限。</span>
      </div>
      )}
      </PostComposerValueSetting>
      <PostComposerValueSetting actual={visibility} onApply={setVisibility} title="可见范围" icon="visibility" value={visibility === 'PRIVATE' ? '仅自己可见' : '公开可见'} forceOpen={Boolean(!errors.boardId && errors.visibility)}>
      {(pending, propose) => (
      <fieldset className="min-w-0 space-y-3">
        <legend className="sr-only">可见范围</legend>
        <div className="flex flex-wrap gap-5">
          <label className="inline-flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
            <input type="radio" name="visibility" value="PUBLIC" checked={pending === 'PUBLIC'} onChange={() => propose('PUBLIC')} disabled={!draftReady} />
            公开可见
          </label>
          <label className="inline-flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
            <input type="radio" name="visibility" value="PRIVATE" checked={pending === 'PRIVATE'} onChange={() => propose('PRIVATE')} disabled={!draftReady} />
            仅自己可见
          </label>
        </div>
        <span className="block text-xs font-bold text-slate-400">仅自己可见不会出现在广场、搜索、话题、推荐、热门、收藏或他人主页；恢复公开后按现有审核规则重新审核。</span>
        {errors.visibility ? <span className="block text-xs font-bold text-red-600">{errors.visibility}</span> : null}
      </fieldset>
      )}
      </PostComposerValueSetting>
      <PostComposerValueSetting actual={{ mode: publishMode, date: scheduledPublishLocal }} onApply={({ mode, date }) => { setPublishMode(mode); setScheduledPublishLocal(date); if (date !== scheduledPublishLocal) setErrors((current) => { const next = { ...current }; delete next.scheduledPublishAt; return next }) }} title="发布时间" icon="schedule" value={publishMode === 'SCHEDULED' ? (scheduledPublishLocal ? scheduledPublishLocal.replace('T', ' ') : '定时发布') : '立即发布'} forceOpen={Boolean(!errors.boardId && !errors.visibility && errors.scheduledPublishAt)}>
      {(pending, propose) => (
      <fieldset className="min-w-0 space-y-3">
        <legend className="sr-only">发布时间</legend>
        <div className="flex flex-wrap gap-5">
          <label className="inline-flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
            <input type="radio" name="publishMode" value="IMMEDIATE" checked={pending.mode === 'IMMEDIATE'} onChange={() => propose({ ...pending, mode: 'IMMEDIATE' })} disabled={!draftReady} />
            立即发布
          </label>
          <label className="inline-flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
            <input type="radio" name="publishMode" value="SCHEDULED" checked={pending.mode === 'SCHEDULED'} onChange={() => propose({ ...pending, mode: 'SCHEDULED' })} disabled={!draftReady} />
            定时发布
          </label>
        </div>
        {pending.mode === 'SCHEDULED' ? (
          <label className="block max-w-sm">
            <span className="text-sm font-bold text-slate-700 dark:text-slate-200">计划发布时间（北京时间）</span>
            <input
              type="datetime-local"
              step={60}
              min={minimumScheduledLocal}
              max={maximumScheduledLocal}
              value={pending.date}
              onChange={(event) => propose({ ...pending, date: event.target.value })}
              className={composerControl}
              disabled={!scheduleWindowAvailable || !draftReady}
              required
            />
            <span className="mt-1 block text-xs font-bold text-slate-400">
              审核通过后，在计划时间自动公开；至少提前 30 分钟。{canScheduleNextDay ? '管理员可预约北京时间当天或第二天。' : '普通用户只能预约北京时间当天。'}
            </span>
            {!scheduleWindowAvailable ? <span className="mt-2 block text-sm font-bold text-red-600" role="alert">当天剩余时间不足 30 分钟，当前没有符合条件的可预约时间。</span> : null}
            {liveScheduleValidationError ? <span className="mt-2 block text-sm font-bold text-red-600" role="alert">{getScheduledPostValidationMessage(liveScheduleValidationError)}</span> : null}
            {errors.scheduledPublishAt ? <span className="mt-2 block text-sm font-bold text-red-600">{errors.scheduledPublishAt}</span> : null}
          </label>
        ) : null}
      </fieldset>
      )}
      </PostComposerValueSetting>
      </PostComposerSettings>
      {pendingSticker ? (
        <div className="post-composer-footer mb-3 flex items-center gap-3 rounded-xl border border-brand-100 bg-sky-50 px-3 py-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={publicImageVariantUrl(pendingSticker.url, 'thumb-sm') || pendingSticker.url} alt={pendingSticker.name || '表情'} className="h-10 w-10 rounded-lg bg-white object-contain" />
          <span className="text-sm font-bold text-slate-600">已选择表情，点击发布发送</span>
          <button type="button" onClick={() => setPendingSticker(null)} className="ml-auto text-sm font-black text-slate-400 hover:text-red-500">移除</button>
        </div>
      ) : null}
      </div>
      <MobilePostActionBar workflow={workflow} hasMedia={hasWorkflowMedia} onNext={nextWorkflowStep} disabled={!draftReady || isSubmitting || isExplicitSaving}>
        <button type="button" onClick={() => void openPostPreview()} disabled={!draftReady || isSubmitting || isExplicitSaving || (!hasDraftContent && !imagesUploading)} className="post-composer-header-secondary">预览</button>
        <button type="submit" disabled={isSubmitting || isExplicitSaving || imagesUploading || editorMediaBusy || waitingToSubmit || !draftReady} className={composerSubmit}>{isSubmitting ? '发布中…' : waitingToSubmit ? '上传后提交' : '发布'}</button>
      </MobilePostActionBar>
    </form>
  )
}
