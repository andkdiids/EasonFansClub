'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ActivityDetailView } from '@/components/activities/ActivityDetailView'
import { ActivityImageUploader, uploadActivityImage, type ActivityImageSelection, type ActivityImageUploadStatus } from '@/components/activities/ActivityImageUploader'
import { ActivityStatusBadge } from '@/components/activities/ActivityCard'
import { ActivityLotteryEntry } from '@/components/activities/ActivityLotteryEntry'
import { ActivityRegistrationFormDesigner, type ActivityQuestionDraft } from '@/components/activities/ActivityRegistrationFormDesigner'
import { ActivityRegistrationManager } from '@/components/activities/ActivityRegistrationManager'
import { TopicActivityFormDesigner } from '@/components/activities/TopicActivityFormDesigner'
import { TopicActivityV2Editor } from '@/components/activities/TopicActivityV2Editor'
import { AnnualMemoirEditor } from '@/components/activities/AnnualMemoirEditor'
import { TopicActivityWizard } from '@/components/activities/TopicActivityWizard'
import { TopicActivityFormSubmissionManager } from './TopicActivityFormSubmissionManager'
import { TOPIC_ACTIVITY_FORM_VERSION, type TopicActivityFormSchema } from '@/lib/topic-activity-form'
import { ActivityTargetedNotificationPanel } from './ActivityTargetedNotificationPanel'
import { activityDisplayStatusLabels, activityTypeLabels, activityTypeValues, getActivityDisplayStatus, type ActivityStatusValue, type ActivityTypeValue, type ActivityVerificationModeValue, type ActivityView } from '@/lib/activity'
import { formatBeijingDateTimeInput } from '@/lib/registration-availability'
import { activityAdminSections, belongsToActivityAdminSection, type ActivityAdminSection } from '@/lib/activity-admin-section'

type ActivityForm = {
  title: string
  subtitle: string
  description: string
  type: ActivityTypeValue
  coverUrl: string | null
  bannerUrl: string | null
  locationName: string
  locationAddress: string
  onlineUrl: string
  startsAt: string
  endsAt: string
  registrationStartAt: string
  registrationEndAt: string
  registrationFee: string
  allowReregistration: boolean
  feeDescription: string
  linkedMaterialId: string
  verificationMode: ActivityVerificationModeValue
  signupLimit: string
  organizer: string
  contactInfo: string
  isFeatured: boolean
  isPinned: boolean
  pinToPlaza: boolean
  participationRule: string
  participationMode: 'COMMENT' | 'FORM' | 'BOTH'
  allowImageAttachments: boolean
  formSchema: TopicActivityFormSchema
  rewardGrantMode: 'IMMEDIATE' | 'SCHEDULED'
  rewardGrantAt: string
  rewardPoints: string
  rewardBadgeIds: string[]
  sortOrder: string
}

type ActivityMaterialOption = {
  id: string
  title: string
  stockRemaining: number
  stockTotal: number
  status: string
  isCurrent?: boolean
}

type ActivityCancellationPreview = {
  unverifiedActiveCount: number
  unverifiedActivePaidFeeTotal: number
}

type ActivityStatusResponse = {
  message?: string
  activity?: ActivityView
  cancellation?: {
    registrationsCancelled: number
    refundedCount: number
    refundedAmount: number
    lotteriesCancelled: number
  } | null
}

type ActivityManagementSection = 'registrations' | 'notifications'

const emptyForm: ActivityForm = {
  title: '', subtitle: '', description: '', type: 'OTHER', coverUrl: null, bannerUrl: null, locationName: '', locationAddress: '', onlineUrl: '',
  startsAt: '', endsAt: '', registrationStartAt: '', registrationEndAt: '', registrationFee: '0', allowReregistration: false, feeDescription: '', linkedMaterialId: '', verificationMode: 'NONE', signupLimit: '', organizer: '', contactInfo: '', isFeatured: false, isPinned: false, pinToPlaza: false, participationRule: '', participationMode: 'COMMENT', allowImageAttachments: false, formSchema: { version: TOPIC_ACTIVITY_FORM_VERSION, fields: [] }, rewardGrantMode: 'IMMEDIATE', rewardGrantAt: '', rewardPoints: '', rewardBadgeIds: [], sortOrder: '0',
}
const emptySelection: ActivityImageSelection = { file: null, removed: false }

function dateInput(value: string | null) {
  return value ? formatBeijingDateTimeInput(new Date(value)) : ''
}

function dateToBeijingIso(value: string) {
  if (!value) return null
  const date = new Date(`${value}:00+08:00`)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function formFromActivity(activity: ActivityView): ActivityForm {
  return {
    title: activity.title,
    subtitle: activity.subtitle || '',
    description: activity.description,
    type: activity.type,
    coverUrl: activity.coverUrl,
    bannerUrl: activity.bannerUrl,
    locationName: activity.locationName || '',
    locationAddress: activity.locationAddress || '',
    onlineUrl: activity.onlineUrl || '',
    startsAt: dateInput(activity.startsAt),
    endsAt: dateInput(activity.endsAt),
    registrationStartAt: dateInput(activity.registrationStartAt),
    registrationEndAt: dateInput(activity.registrationEndAt),
    registrationFee: String(activity.registrationFee || 0),
    allowReregistration: activity.allowReregistration === true,
    feeDescription: activity.feeDescription || '',
    linkedMaterialId: activity.linkedMaterial?.id || '',
    verificationMode: activity.verificationMode || 'NONE',
    signupLimit: activity.signupLimit === null ? '' : String(activity.signupLimit),
    organizer: activity.organizer || '',
    contactInfo: activity.contactInfo || '',
    isFeatured: activity.isFeatured,
    isPinned: activity.isPinned,
    pinToPlaza: activity.pinToPlaza,
    participationRule: activity.participationRule || '',
    participationMode: activity.participationMode || 'COMMENT',
    allowImageAttachments: activity.allowImageAttachments || false,
    formSchema: { version: TOPIC_ACTIVITY_FORM_VERSION, fields: [] },
    rewardGrantMode: activity.rewardGrantMode,
    rewardGrantAt: dateInput(activity.rewardGrantAt),
    rewardPoints: activity.rewardPoints === null ? '' : String(activity.rewardPoints),
    rewardBadgeIds: activity.rewardBadgeIds || [],
    sortOrder: String(activity.sortOrder),
  }
}

function statusLabel(status: ActivityStatusValue) {
  return status === 'DRAFT' ? activityDisplayStatusLabels.DRAFT : status === 'CANCELLED' ? activityDisplayStatusLabels.CANCELLED : '已发布'
}

function publishValidationMessage(form: ActivityForm) {
  if (!form.title.trim()) return '请填写活动标题'
  if (!form.type) return '请选择活动类型'
  if (!form.startsAt) return '请选择活动开始时间'
  if (!form.endsAt) return '请选择活动结束时间'
  if (!form.description.trim()) return '请填写活动说明'
  if (form.type === 'TOPIC_ACTIVITY') {
    if (!form.participationRule.trim()) return '请填写话题活动参与方式'
    if ((form.participationMode === 'FORM' || form.participationMode === 'BOTH') && form.formSchema.fields.length === 0) return '表单参与至少需要配置一个字段'
    if (form.rewardGrantMode === 'SCHEDULED' && !form.rewardGrantAt) return '请设置统一发奖时间'
    if (form.rewardPoints && (!Number.isSafeInteger(Number(form.rewardPoints)) || Number(form.rewardPoints) < 1)) return '挂号费奖励必须是正整数'
  }
  return ''
}

function toPreview(form: ActivityForm, id: string | null, status: ActivityStatusValue): ActivityView {
  const startsAt = form.startsAt ? new Date(`${form.startsAt}:00+08:00`).toISOString() : null
  const endsAt = form.endsAt ? new Date(`${form.endsAt}:00+08:00`).toISOString() : null
  return {
    id: id || 'preview', title: form.title || '未命名活动', subtitle: form.subtitle || null, description: form.description,
    type: form.type, status, displayStatus: getActivityDisplayStatus({ status, startsAt, endsAt }), coverUrl: form.coverUrl, bannerUrl: form.bannerUrl,
    locationName: form.locationName || null, locationAddress: form.locationAddress || null, onlineUrl: form.onlineUrl || null,
    pointsReward: null, registrationFee: Number(form.registrationFee) || 0, allowReregistration: form.allowReregistration, feeDescription: form.feeDescription || null, linkedMaterial: null, signupLimit: form.signupLimit ? Number(form.signupLimit) : null, signupCount: 0, startsAt, endsAt,
    registrationStartAt: form.registrationStartAt ? new Date(`${form.registrationStartAt}:00+08:00`).toISOString() : null,
    registrationEndAt: form.registrationEndAt ? new Date(`${form.registrationEndAt}:00+08:00`).toISOString() : null,
    verificationMode: form.verificationMode,
    organizer: form.organizer || null, contactInfo: form.contactInfo || null, isFeatured: form.isFeatured, isPinned: form.isPinned,
    pinToPlaza: form.pinToPlaza, activityPostId: null, participationRule: form.participationRule || null, participationMode: form.participationMode, allowImageAttachments: form.allowImageAttachments, rewardGrantMode: form.rewardGrantMode, rewardGrantAt: dateToBeijingIso(form.rewardGrantAt), rewardPoints: form.rewardPoints ? Number(form.rewardPoints) : null, rewardBadgeCount: form.rewardBadgeIds.length, rewardBadgeIds: form.rewardBadgeIds,
    sortOrder: Number(form.sortOrder) || 0, viewCount: 0, publishedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
}

export function ActivityAdminManager({ initialActivities, annualMemoirs = {}, initialDrafts = false }: Readonly<{
  initialActivities: ActivityView[]
  annualMemoirs?: Record<string, { year: number; enabled: boolean }>
  initialDrafts?: boolean
}>) {
  const [activities, setActivities] = useState(initialActivities)
  const annualIds = Object.keys(annualMemoirs)
  const [annualCreate, setAnnualCreate] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [createFormOpen, setCreateFormOpen] = useState(false)
  const [topicWizardOpen, setTopicWizardOpen] = useState(false)
  const [topicWizardActivityId, setTopicWizardActivityId] = useState<string | null>(null)
  const [form, setForm] = useState<ActivityForm>(emptyForm)
  const [registrationQuestions, setRegistrationQuestions] = useState<ActivityQuestionDraft[]>([])
  const [rewardBadgeId, setRewardBadgeId] = useState('')
  const [badgeGrantAt, setBadgeGrantAt] = useState('')
  // 活动头像框奖励：与勋章奖励并列的独立配置，发放走统一头像框服务。
  const [frameRewardId, setFrameRewardId] = useState('')
  const [frameValidityType, setFrameValidityType] = useState<'PERMANENT' | 'DAYS' | 'FIXED_DATE'>('PERMANENT')
  const [frameValidityDays, setFrameValidityDays] = useState('30')
  const [frameExpiresAt, setFrameExpiresAt] = useState('')
  const [frameAllowRepeat, setFrameAllowRepeat] = useState(false)
  const [frameGrantAt, setFrameGrantAt] = useState('')
  const [frameOptions, setFrameOptions] = useState<Array<{ id: string; name: string; status: string }>>([])
  const [badgeOptions, setBadgeOptions] = useState<Array<{ id: string; name: string; seriesName: string | null }>>([])
  const [badgeSearch, setBadgeSearch] = useState('')
  const [materialOptions, setMaterialOptions] = useState<ActivityMaterialOption[]>([])
  const [loadingActivityConfig, setLoadingActivityConfig] = useState(false)
  const [coverSelection, setCoverSelection] = useState<ActivityImageSelection>(emptySelection)
  const [bannerSelection, setBannerSelection] = useState<ActivityImageSelection>(emptySelection)
  const [coverStatus, setCoverStatus] = useState<ActivityImageUploadStatus>('idle')
  const [bannerStatus, setBannerStatus] = useState<ActivityImageUploadStatus>('idle')
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [actionLoading, setActionLoading] = useState(false)
  const [confirmAction, setConfirmAction] = useState<{ kind: 'cancel' | 'delete' | 'reconcile'; id: string } | null>(null)
  const [cancelSummary, setCancelSummary] = useState<ActivityCancellationPreview | null>(null)
  const [cancelSummaryLoading, setCancelSummaryLoading] = useState(false)
  const [cancelSummaryError, setCancelSummaryError] = useState('')
  const [registrationRefreshSignal, setRegistrationRefreshSignal] = useState(0)
  const [registrationActivityId, setRegistrationActivityId] = useState<string | null>(null)
  const [notificationActivityId, setNotificationActivityId] = useState<string | null>(null)
  const [formSubmissionActivityId, setFormSubmissionActivityId] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<ActivityAdminSection>(initialDrafts ? 'DRAFT' : 'CURRENT')
  const [typeFilter, setTypeFilter] = useState<'ALL' | ActivityTypeValue>('ALL')
  const [focusManagementSection, setFocusManagementSection] = useState<{ activityId: string; section: ActivityManagementSection } | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const activityFormRef = useRef<HTMLFormElement>(null)
  const activityTitleInputRef = useRef<HTMLInputElement>(null)
  const activityListRef = useRef<HTMLElement>(null)
  const topicWizardOpenerRef = useRef<HTMLElement | null>(null)
  const managementSectionRefs = useRef<Record<string, HTMLDivElement | null>>({})

  useEffect(() => {
    if (topicWizardOpen) return
    const opener = topicWizardOpenerRef.current
    topicWizardOpenerRef.current = null
    if (opener?.isConnected) opener.focus({ preventScroll: true })
  }, [topicWizardOpen])

  useEffect(() => {
    void fetch('/api/admin/activities/badges', { credentials: 'same-origin', cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (Array.isArray(data?.badges)) setBadgeOptions(data.badges) })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    const query = editingId ? `?activityId=${encodeURIComponent(editingId)}` : ''
    void fetch(`/api/admin/activities/materials${query}`, { credentials: 'same-origin', cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (Array.isArray(data?.materials)) setMaterialOptions(data.materials) })
      .catch(() => undefined)
  }, [editingId])

  // 头像框奖励选项：仅加载一次，活动编辑弹窗内直接复用。
  useEffect(() => {
    void fetch('/api/admin/avatar-frames', { credentials: 'same-origin', cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (Array.isArray(data?.frames)) {
          setFrameOptions(data.frames.map((frame: { id: string; name: string; status: string }) => ({ id: frame.id, name: frame.name, status: frame.status })))
        }
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    if (confirmAction?.kind !== 'cancel') {
      setCancelSummary(null)
      setCancelSummaryLoading(false)
      setCancelSummaryError('')
      return
    }
    let disposed = false
    setCancelSummary(null)
    setCancelSummaryError('')
    setCancelSummaryLoading(true)
    void fetch(`/api/admin/activities/${encodeURIComponent(confirmAction.id)}/registrations?status=ACTIVE`, { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok) throw new Error(data?.message || '有效报名数据加载失败')
        if (!disposed) setCancelSummary({ unverifiedActiveCount: Number(data?.summary?.unverifiedActiveCount) || 0, unverifiedActivePaidFeeTotal: Number(data?.summary?.unverifiedActivePaidFeeTotal) || 0 })
      })
      .catch((previewError) => {
        if (!disposed) setCancelSummaryError(previewError instanceof Error ? previewError.message : '有效报名数据加载失败')
      })
      .finally(() => {
        if (!disposed) setCancelSummaryLoading(false)
      })
    return () => { disposed = true }
  }, [confirmAction])

  useEffect(() => {
    if (!focusManagementSection) return
    const frame = window.requestAnimationFrame(() => {
      const key = `${focusManagementSection.activityId}:${focusManagementSection.section}`
      const target = managementSectionRefs.current[key]
      if (!target) return
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setFocusManagementSection(null)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [focusManagementSection, registrationActivityId, notificationActivityId, formSubmissionActivityId])

  const editingActivity = editingId ? activities.find((item) => item.id === editingId) || null : null
  const visibleActivities = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    return activities.filter((activity) => {
      if (!belongsToActivityAdminSection(activity, statusFilter)) return false
      if (typeFilter !== 'ALL' && activity.type !== typeFilter) return false
      return !normalizedQuery || `${activity.title}\n${activity.subtitle || ''}\n${activity.description}\n${activity.locationName || ''}\n${activity.organizer || ''}`.toLowerCase().includes(normalizedQuery)
    })
  }, [activities, query, statusFilter, typeFilter])
  const visibleTopicBadges = useMemo(() => {
    const normalizedSearch = badgeSearch.trim().toLocaleLowerCase()
    if (!normalizedSearch) return badgeOptions
    return badgeOptions.filter((badge) => `${badge.name} ${badge.seriesName || ''}`.toLocaleLowerCase().includes(normalizedSearch))
  }, [badgeOptions, badgeSearch])

  function reset() {
    setAnnualCreate(false)
    setEditingId(null)
    setCreateFormOpen(false)
    setForm(emptyForm)
    setRegistrationQuestions([])
    setRewardBadgeId('')
    setBadgeGrantAt('')
    setFrameRewardId('')
    setFrameValidityType('PERMANENT')
    setFrameValidityDays('30')
    setFrameExpiresAt('')
    setFrameAllowRepeat(false)
    setFrameGrantAt('')
    setCoverSelection(emptySelection)
    setBannerSelection(emptySelection)
    setCoverStatus('idle')
    setBannerStatus('idle')
    setPreviewOpen(false)
  }

  function rememberTopicWizardOpener() {
    if (topicWizardOpen) return
    topicWizardOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }

  async function edit(activity: ActivityView) {
    rememberTopicWizardOpener()
    setEditingId(activity.id)
    setCreateFormOpen(true)
    setForm(formFromActivity(activity))
    setRegistrationQuestions([])
    setRewardBadgeId('')
    setBadgeGrantAt('')
    setCoverSelection(emptySelection)
    setBannerSelection(emptySelection)
    setCoverStatus('idle')
    setBannerStatus('idle')
    setPreviewOpen(false)
    setError('')
    setLoadingActivityConfig(true)
    try {
      const [activityResponse, badgeResponse] = await Promise.all([
        fetch(`/api/admin/activities/${activity.id}`, { credentials: 'same-origin', cache: 'no-store' }),
        fetch('/api/admin/activities/badges', { credentials: 'same-origin', cache: 'no-store' }),
      ])
      const detail = await activityResponse.json().catch(() => null)
      const badgeData = await badgeResponse.json().catch(() => null)
      if (activityResponse.ok) {
        setRegistrationQuestions(Array.isArray(detail?.registrationQuestions) ? detail.registrationQuestions.map((question: ActivityQuestionDraft) => ({ ...question, placeholder: question.placeholder || '', options: Array.isArray(question.options) ? question.options : [] })) : [])
        setForm((current) => ({ ...current, participationMode: ['COMMENT', 'FORM', 'BOTH'].includes(detail?.activity?.participationMode) ? detail.activity.participationMode : current.participationMode, allowImageAttachments: detail?.activity?.allowImageAttachments === true, formSchema: detail?.formSchema && Array.isArray(detail.formSchema.fields) ? detail.formSchema as TopicActivityFormSchema : { version: TOPIC_ACTIVITY_FORM_VERSION, fields: [] } }))
        setRewardBadgeId(typeof detail?.activityReward?.badgeId === 'string' ? detail.activityReward.badgeId : '')
        setBadgeGrantAt(dateInput(typeof detail?.activityReward?.badgeGrantAt === 'string' ? detail.activityReward.badgeGrantAt : null))
        const frameReward = detail?.avatarFrameReward
        setFrameRewardId(typeof frameReward?.avatarFrameId === 'string' ? frameReward.avatarFrameId : '')
        setFrameValidityType(['PERMANENT', 'DAYS', 'FIXED_DATE'].includes(frameReward?.validityType) ? frameReward.validityType : 'PERMANENT')
        setFrameValidityDays(frameReward?.validityDays ? String(frameReward.validityDays) : '30')
        setFrameExpiresAt(dateInput(typeof frameReward?.expiresAt === 'string' ? frameReward.expiresAt : null))
        setFrameAllowRepeat(frameReward?.allowRepeat === true)
        setFrameGrantAt(dateInput(typeof frameReward?.grantAt === 'string' ? frameReward.grantAt : null))
      }
      if (badgeResponse.ok) setBadgeOptions(Array.isArray(badgeData?.badges) ? badgeData.badges : [])
    } catch {
      setError('活动报名配置加载失败，请稍后重试')
    } finally {
      setLoadingActivityConfig(false)
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  async function openWizardEditor(activityId: string) {
    const response = await fetch(`/api/admin/activities/${encodeURIComponent(activityId)}`, { credentials: 'same-origin', cache: 'no-store' })
    const detail = await response.json().catch(() => null)
    if (!response.ok || detail?.activity?.id !== activityId || detail.activity.type !== 'TOPIC_ACTIVITY' || !['DRAFT', 'PUBLISHED'].includes(detail.activity.status)) throw new Error('活动编辑入口核验失败')
    const activity = detail.activity as ActivityView
    setActivities((current) => current.some((item) => item.id === activityId) ? current.map((item) => item.id === activityId ? activity : item) : [activity, ...current])
    setEditingId(null); setCreateFormOpen(false); setTopicWizardActivityId(activityId); setTopicWizardOpen(true)
  }

  async function refreshWizardActivity(activityId: string) {
    const response = await fetch(`/api/admin/activities/${encodeURIComponent(activityId)}`, { credentials: 'same-origin', cache: 'no-store' })
    const detail = await response.json().catch(() => null)
    if (!response.ok || detail?.activity?.id !== activityId || detail.activity.type !== 'TOPIC_ACTIVITY') throw new Error('活动列表回读失败')
    const activity = detail.activity as ActivityView
    setActivities((current) => current.some((item) => item.id === activityId) ? current.map((item) => item.id === activityId ? activity : item) : [activity, ...current])
  }

  function openSimpleTopicEditor(activity: ActivityView) {
    if (saving || actionLoading || editingId || createFormOpen) return
    rememberTopicWizardOpener()
    setTopicWizardActivityId(activity.id)
    setTopicWizardOpen(true)
  }

  function openTopicCreator() {
    if (saving || editingId || createFormOpen) return
    rememberTopicWizardOpener()
    setTopicWizardActivityId(null)
    setTopicWizardOpen(true)
  }

  function closeTopicWizard() {
    setTopicWizardOpen(false)
    setTopicWizardActivityId(null)
  }

  function toggleCreateForm() {
    if (editingId || saving) return
    const nextOpen = !createFormOpen
    setCreateFormOpen(nextOpen)
    if (!nextOpen) return
    window.requestAnimationFrame(() => {
      activityFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      activityTitleInputRef.current?.focus({ preventScroll: true })
    })
  }

  function openManagementSection(activityId: string, section: ActivityManagementSection) {
    if (section === 'registrations') {
      setNotificationActivityId(null)
      setRegistrationActivityId(activityId)
    } else {
      setRegistrationActivityId(null)
      setNotificationActivityId(activityId)
    }
    setFocusManagementSection({ activityId, section })
  }

  function focusActivityList() {
    window.requestAnimationFrame(() => {
      activityListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  function changeForm<K extends keyof ActivityForm>(key: K, value: ActivityForm[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  function handleImageSelection(kind: 'cover' | 'banner', selection: ActivityImageSelection) {
    if (kind === 'cover') setCoverSelection(selection)
    else setBannerSelection(selection)
    setError('')
  }

  async function save(desiredStatus: ActivityStatusValue, event?: FormEvent<HTMLFormElement>, options: Readonly<{ keepEditing?: boolean }> = {}): Promise<ActivityView | null> {
    event?.preventDefault()
    if (savingRef.current) return null
    if (desiredStatus === 'PUBLISHED') {
      const validationMessage = publishValidationMessage(form)
      if (validationMessage) {
        setError(validationMessage)
        setMessage('')
        return null
      }
    }
    savingRef.current = true
    setSaving(true)
    setMessage('')
    setError('')
    const creating = !editingId
    try {
      let coverUrl = form.coverUrl
      let bannerUrl = form.bannerUrl
      if (coverSelection.removed) coverUrl = null
      if (bannerSelection.removed) bannerUrl = null
      if (coverSelection.file) {
        setCoverStatus('uploading')
        coverUrl = await uploadActivityImage(coverSelection.file)
        setCoverStatus('success')
      }
      if (bannerSelection.file) {
        setBannerStatus('uploading')
        bannerUrl = await uploadActivityImage(bannerSelection.file)
        setBannerStatus('success')
      }
      const payload = {
        ...form,
        coverUrl,
        bannerUrl,
        status: desiredStatus,
        signupLimit: form.signupLimit === '' ? null : form.signupLimit,
        sortOrder: form.sortOrder || '0',
        registrationQuestions,
        activityReward: rewardBadgeId ? { badgeId: rewardBadgeId, enabled: true, badgeGrantAt: dateToBeijingIso(badgeGrantAt) } : null,
        avatarFrameReward: frameRewardId ? {
          avatarFrameId: frameRewardId,
          enabled: true,
          validityType: frameValidityType,
          validityDays: frameValidityType === 'DAYS' ? Number(frameValidityDays) : null,
          expiresAt: frameValidityType === 'FIXED_DATE' ? dateToBeijingIso(frameExpiresAt) : null,
          allowRepeat: frameAllowRepeat,
          grantAt: dateToBeijingIso(frameGrantAt),
        } : null,
      }
      const response = await fetch(editingId ? `/api/admin/activities/${editingId}` : '/api/admin/activities', {
        method: editingId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(payload),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) { setError(data?.message || '保存活动失败'); return null }
      const nextActivity = data?.activity as ActivityView
      if (!nextActivity) { setError('保存结果无效，请刷新后重试'); return null }
      setActivities((current) => editingId ? current.map((item) => item.id === editingId ? nextActivity : item) : [nextActivity, ...current])
      setMessage(options.keepEditing ? '活动草稿已保存，现在可以添加抽奖' : desiredStatus === 'PUBLISHED' ? '活动已保存并发布' : editingId ? '活动已保存' : '草稿已保存')
      if (options.keepEditing) {
        setEditingId(nextActivity.id)
        setForm(formFromActivity(nextActivity))
        setCoverSelection(emptySelection)
        setBannerSelection(emptySelection)
        setCoverStatus('idle')
        setBannerStatus('idle')
        setPreviewOpen(false)
      } else {
        reset()
        if (creating) focusActivityList()
      }
      return nextActivity
    } catch (saveError) {
      if (coverSelection.file) setCoverStatus('error')
      if (bannerSelection.file) setBannerStatus('error')
      setError(saveError instanceof Error ? saveError.message : '保存活动失败，请稍后重试')
      return null
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  async function updateStatus(id: string, status: ActivityStatusValue): Promise<ActivityStatusResponse | null> {
    if (actionLoading || saving) return null
    setActionLoading(true)
    setMessage('')
    setError('')
    try {
      const response = await fetch(`/api/admin/activities/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ status }) })
      const data = await response.json().catch(() => null) as ActivityStatusResponse | null
      if (!response.ok) { setError(data?.message || '更新活动状态失败'); return null }
      if (!data?.activity) { setError('活动状态更新结果无效，请刷新后重试'); return null }
      setActivities((current) => current.map((item) => item.id === id ? data.activity as ActivityView : item))
      setRegistrationRefreshSignal((value) => value + 1)
      if (status === 'CANCELLED' && data.cancellation) {
        setMessage(`活动已取消：自动取消未核销报名 ${data.cancellation.registrationsCancelled} 人，退款 ${data.cancellation.refundedCount} 笔，共 ${data.cancellation.refundedAmount} 挂号费；已核销报名保留`)
      } else {
        setMessage(status === 'PUBLISHED' ? '活动已发布' : status === 'DRAFT' ? '活动已撤下并保存为草稿' : '活动已取消')
      }
      return data
    } catch (statusError) {
      setError(statusError instanceof Error ? statusError.message : '更新活动状态失败')
      return null
    } finally {
      setActionLoading(false)
    }
  }

  async function deleteActivity(id: string) {
    if (actionLoading || saving) return
    setActionLoading(true)
    setMessage('')
    setError('')
    try {
      const response = await fetch(`/api/admin/activities/${id}`, { method: 'DELETE', credentials: 'same-origin' })
      const data = await response.json().catch(() => null)
      if (!response.ok) { setError(data?.message || '删除活动失败'); return }
      setActivities((current) => current.filter((item) => item.id !== id))
      if (editingId === id) reset()
      setMessage('草稿已删除')
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '删除活动失败')
    } finally {
      setActionLoading(false)
      setConfirmAction(null)
    }
  }

  async function confirmActionNow() {
    if (!confirmAction) return
    if (confirmAction.kind === 'delete') await deleteActivity(confirmAction.id)
    else if (confirmAction.kind === 'cancel') {
      const result = await updateStatus(confirmAction.id, 'CANCELLED')
      if (result) {
        setConfirmAction(null)
        setCancelSummary(null)
      }
    } else {
      setActionLoading(true)
      setMessage('')
      setError('')
      try {
        const response = await fetch(`/api/admin/activities/${encodeURIComponent(confirmAction.id)}/reconcile-topic-submissions`, { method: 'POST', credentials: 'same-origin' })
        const data = await response.json().catch(() => null)
        if (!response.ok) throw new Error(data?.message || '修复历史参与记录失败')
        setMessage(`已检查 ${Number(data?.scanned) || 0} 条评论，补建 ${Number(data?.created) || 0} 条参与记录${data?.hasMore ? '；仍有数据，可再次执行' : ''}`)
      } catch (repairError) {
        setError(repairError instanceof Error ? repairError.message : '修复历史参与记录失败')
      } finally {
        setActionLoading(false)
        setConfirmAction(null)
      }
    }
  }

  const preview = toPreview(form, editingId, editingActivity?.status || 'DRAFT')
  const confirmActivity = confirmAction ? activities.find((activity) => activity.id === confirmAction.id) || null : null
  const topicCancelWarning = confirmActivity?.type === 'TOPIC_ACTIVITY'
    ? '话题活动取消后，广场活动主帖会立即软删除且不可访问；该活动不再计入累计参与次数，未发奖励会取消，已发奖励不会追回。提交和审核历史保留用于后台审计。'
    : ''
  const cancelDescription = cancelSummaryLoading
    ? '正在读取当前有效报名人数和预计退款金额，请稍候。'
      : cancelSummaryError
      ? `${cancelSummaryError} 请关闭弹窗后重试。`
      : cancelSummary
        ? `此操作不可撤销。取消后活动将立即停止，所有未核销有效报名会自动取消并按实际支付金额退款，相关二维码失效，本活动抽奖不再开奖或兑奖。当前未核销有效报名：${cancelSummary.unverifiedActiveCount} 人；预计退款：${cancelSummary.unverifiedActivePaidFeeTotal} 挂号费。已核销报名不会取消或退款，报名历史不会删除。${topicCancelWarning ? `\n\n${topicCancelWarning}` : ''}`
        : `取消后活动将立即停止，并自动处理未核销报名、退款、二维码和抽奖状态；已核销报名会保留。${topicCancelWarning ? `\n\n${topicCancelWarning}` : ''}`

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-sky-100 bg-white/90 px-5 py-4 shadow-sm dark:border-slate-700 dark:bg-slate-900/90 sm:px-6">
        <div>
          <p className="text-xs font-black tracking-[0.18em] text-sky-700 dark:text-sky-300">活动管理操作</p>
          <p className="mt-1 text-sm font-bold text-slate-500 dark:text-slate-400">先查看活动列表，需要时再打开创建或编辑表单。</p>
        </div>
        <div className="flex flex-wrap gap-2">
        <button type="button" onClick={openTopicCreator} disabled={saving || Boolean(editingId) || createFormOpen} aria-expanded={topicWizardOpen} aria-controls="topic-activity-wizard" className="min-h-11 rounded-sm border border-brand-700 px-4 py-2 text-sm font-black text-brand-700 disabled:opacity-50">创建话题活动</button>
        <button type="button" onClick={toggleCreateForm} disabled={saving || Boolean(editingId) || topicWizardOpen} aria-expanded={createFormOpen || Boolean(editingId)} aria-controls="activity-admin-form" className="min-h-11 rounded-full bg-brand-700 px-5 py-2 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50">
          {editingId ? '编辑中' : createFormOpen ? '收起创建' : '创建活动'}
        </button>
        </div>
      </div>

      <div id="topic-activity-wizard"><TopicActivityWizard key={topicWizardActivityId || 'create'} open={topicWizardOpen} mode={topicWizardActivityId ? 'EDIT' : 'CREATE'} activityId={topicWizardActivityId} onClose={closeTopicWizard} badgeOptions={badgeOptions} onOpenEditor={openWizardEditor} onActivitySaved={refreshWizardActivity} /></div>

      {(createFormOpen || editingId) && (editingId ? annualIds.includes(editingId) : annualCreate) ? <div id="activity-admin-form" className="rounded-[28px] border border-sky-100 p-5 sm:p-7">
        {!editingId && <label>活动类型<select className="ml-2 min-h-10" value="ANNUAL_MEMOIR" onChange={(event) => { setAnnualCreate(false); changeForm('type', event.target.value as ActivityTypeValue) }}>
          {activityTypeValues.map((item) => <option key={item} value={item}>{activityTypeLabels[item]}</option>)}
          <option value="ANNUAL_MEMOIR">年度活动</option>
        </select></label>}
        {editingId && <button type="button" onClick={reset}>关闭编辑</button>}
        <AnnualMemoirEditor key={editingId ?? 'create'} activity={editingActivity ?? undefined} badges={badgeOptions}
          onSaved={(id, activity) => {
            if (activity) setActivities((rows) => rows.some((row) => row.id === id) ? rows.map((row) => row.id === id ? activity : row) : [activity, ...rows])
            setEditingId(id)
            setAnnualCreate(false)
          }} />
      </div> : createFormOpen || editingId ? <form ref={activityFormRef} id="activity-admin-form" noValidate onSubmit={(event) => void save(editingActivity?.status || 'DRAFT', event)} className="scroll-mt-24 rounded-[28px] border border-sky-100 bg-white/90 p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900/90 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-xs font-black tracking-[0.18em] text-sky-700 dark:text-sky-300">{editingId ? '编辑活动' : '新建活动'}</p><h2 className="mt-1 text-2xl font-black text-brand-950 dark:text-slate-100">{editingId ? editingActivity?.title || '活动编辑' : '创建活动草稿'}</h2></div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setPreviewOpen((value) => !value)} disabled={saving} className="rounded-full bg-sky-50 px-4 py-2 text-sm font-black text-brand-700 disabled:opacity-50 dark:bg-slate-800 dark:text-sky-200">{previewOpen ? '收起预览' : '预览活动'}</button>
            {editingId ? <button type="button" onClick={reset} disabled={saving} className="rounded-full border border-sky-100 px-4 py-2 text-sm font-black text-slate-600 disabled:opacity-50 dark:border-slate-600 dark:text-slate-300">取消编辑</button> : null}
          </div>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">标题<input ref={activityTitleInputRef} aria-required="true" maxLength={160} value={form.title} onChange={(event) => changeForm('title', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 outline-none focus:border-sky-400 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">副标题<input maxLength={300} value={form.subtitle} onChange={(event) => changeForm('subtitle', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 outline-none focus:border-sky-400 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">活动类型<select aria-required="true" value={form.type} onChange={(event) => { if (event.target.value === 'ANNUAL_MEMOIR') { setAnnualCreate(true); return }; const type = event.target.value as ActivityTypeValue; if (!editingId) setForm((current) => ({ ...current, type, pinToPlaza: type === 'TOPIC_ACTIVITY' })); else changeForm('type', type) }} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100">{activityTypeValues.map((item) => <option key={item} value={item}>{activityTypeLabels[item]}</option>)}{!editingId && <option value="ANNUAL_MEMOIR">年度活动</option>}</select></label>
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">开始时间<input aria-required="true" type="datetime-local" value={form.startsAt} onChange={(event) => changeForm('startsAt', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">结束时间<input aria-required="true" type="datetime-local" value={form.endsAt} onChange={(event) => changeForm('endsAt', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
        </div>
        <label className="mt-4 block text-sm font-black text-slate-700 dark:text-slate-200">活动说明<textarea aria-required="true" rows={7} maxLength={20000} value={form.description} onChange={(event) => changeForm('description', event.target.value)} className="mt-1 w-full rounded-xl border border-sky-100 bg-white px-3 py-3 font-bold leading-6 text-slate-800 outline-none focus:border-sky-400 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
        {form.type === 'TOPIC_ACTIVITY' ? <section className="mt-4 space-y-4 rounded-2xl border border-sky-100 p-4 dark:border-slate-700" aria-label="话题活动设置">
          <h3 className="font-black text-brand-950 dark:text-slate-100">话题活动设置</h3>
          <label className="block text-sm font-black text-slate-700 dark:text-slate-200">参与说明<textarea rows={3} maxLength={2000} value={form.participationRule} onChange={(event) => changeForm('participationRule', event.target.value)} placeholder="说明参与者需要在活动主帖下提交什么内容" className="mt-1 w-full rounded-xl border border-sky-100 bg-white px-3 py-2 font-bold leading-6 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
          <label className="block text-sm font-black text-slate-700 dark:text-slate-200">参与方式<select value={form.participationMode} onChange={(event) => changeForm('participationMode', event.target.value as ActivityForm['participationMode'])} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"><option value="COMMENT">评论审核</option><option value="FORM">先填表单后发评论审核</option><option value="BOTH">表单与评论，评论为最终凭证</option></select></label>
          <div className="grid gap-4 sm:grid-cols-2">
            {form.participationMode !== 'COMMENT' ? <label className="block text-sm font-black text-[var(--foreground)]">表单提交后何时允许评论？<select value={form.formSchema.commentPolicy?.gateMode || 'AFTER_FORM_SUBMIT'} onChange={(event) => changeForm('formSchema', { ...form.formSchema, commentPolicy: { gateMode: event.target.value as 'AFTER_FORM_SUBMIT' | 'AFTER_ADMIN_REPLY', commentLimit: form.formSchema.commentPolicy?.commentLimit || 'MULTIPLE' } })} className="mt-1 min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3"><option value="AFTER_FORM_SUBMIT">提交表单后立即允许评论</option><option value="AFTER_ADMIN_REPLY">管理员回复表单后才允许评论</option></select></label> : null}
            <label className="block text-sm font-black text-[var(--foreground)]">参与评论次数<select value={form.formSchema.commentPolicy?.commentLimit || 'MULTIPLE'} onChange={(event) => changeForm('formSchema', { ...form.formSchema, commentPolicy: { gateMode: form.formSchema.commentPolicy?.gateMode || 'AFTER_FORM_SUBMIT', commentLimit: event.target.value as 'MULTIPLE' | 'SINGLE' } })} className="mt-1 min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3"><option value="MULTIPLE">不限次数</option><option value="SINGLE">每位用户仅可评论一次</option></select><span className="mt-1 block text-xs font-normal leading-5 text-[var(--foreground-muted)]">一次机会以发送为准，删除或撤回不会恢复；楼中楼回复不计入。</span></label>
          </div>
          {form.participationMode !== 'COMMENT' ? <p className="text-xs leading-6 text-[var(--foreground-muted)]">活动配置表单后，参与者必须先提交表单；表单只收集资料，评论通过审核后才计入活动和奖励。</p> : null}
          {form.participationMode !== 'COMMENT' ? <TopicActivityFormDesigner schema={form.formSchema} allowImages={form.allowImageAttachments} onSchemaChange={(formSchema) => changeForm('formSchema', formSchema)} onAllowImagesChange={(allowImageAttachments) => changeForm('allowImageAttachments', allowImageAttachments)} /> : null}
          <div className="grid gap-4 md:grid-cols-2">
            <label className="text-sm font-black text-slate-700 dark:text-slate-200">奖励挂号费<input type="number" min="1" step="1" value={form.rewardPoints} onChange={(event) => changeForm('rewardPoints', event.target.value)} placeholder="可选" className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
            <fieldset className="text-sm font-black text-slate-700 dark:text-slate-200"><legend>奖励勋章（可搜索多选）</legend><input aria-label="搜索勋章名称或系列" value={badgeSearch} onChange={(event) => setBadgeSearch(event.target.value)} placeholder="搜索勋章或系列" className="mt-1 min-h-10 w-full rounded-xl border border-sky-100 bg-white px-3 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /><div className="mt-2 flex flex-wrap gap-2">{form.rewardBadgeIds.map((id) => { const badge = badgeOptions.find((item) => item.id === id); return badge ? <button key={id} type="button" onClick={() => changeForm('rewardBadgeIds', form.rewardBadgeIds.filter((value) => value !== id))} className="rounded-full bg-sky-100 px-3 py-1 text-xs font-bold text-sky-900 dark:bg-slate-700 dark:text-slate-100">{badge.name} ×</button> : null })}</div><div className="mt-2 max-h-44 overflow-y-auto rounded-xl border border-sky-100 p-2 dark:border-slate-600">{visibleTopicBadges.map((badge) => <label key={badge.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm font-bold hover:bg-sky-50 dark:hover:bg-slate-800"><input type="checkbox" checked={form.rewardBadgeIds.includes(badge.id)} onChange={(event) => changeForm('rewardBadgeIds', event.target.checked ? [...form.rewardBadgeIds, badge.id] : form.rewardBadgeIds.filter((id) => id !== badge.id))} /><span>{badge.name}{badge.seriesName ? <span className="ml-2 text-xs font-medium text-slate-500">{badge.seriesName}</span> : null}</span></label>)}{visibleTopicBadges.length === 0 ? <p className="px-2 py-3 text-xs font-medium text-slate-500">没有匹配的勋章。</p> : null}</div></fieldset>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="text-sm font-black text-slate-700 dark:text-slate-200">奖励发放方式<select value={form.rewardGrantMode} onChange={(event) => changeForm('rewardGrantMode', event.target.value as ActivityForm['rewardGrantMode'])} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"><option value="IMMEDIATE">审核通过后立即发放</option><option value="SCHEDULED">指定时间统一发放</option></select></label>
            {form.rewardGrantMode === 'SCHEDULED' ? <label className="text-sm font-black text-slate-700 dark:text-slate-200">统一发奖时间（北京时间）<input type="datetime-local" value={form.rewardGrantAt} onChange={(event) => changeForm('rewardGrantAt', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label> : null}
          <fieldset className="md:col-span-2 text-sm font-black text-slate-700 dark:text-slate-200" data-activity-frame-reward="true">
            <legend>奖励头像框（可选）</legend>
            <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">头像框在参与者完成核销（或无需核销的活动结束后）由统一发放服务发放，仅报名不会提前发放。</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="text-[11px] font-bold">选择头像框
                <select value={frameRewardId} onChange={(event) => setFrameRewardId(event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" data-activity-frame-select="true">
                  <option value="">不发放头像框</option>
                  {frameOptions.filter((frame) => frame.status === 'ACTIVE' || frame.id === frameRewardId).map((frame) => <option key={frame.id} value={frame.id}>{frame.name}{frame.status === 'ACTIVE' ? '' : '（已停用）'}</option>)}
                </select>
              </label>
              <label className="text-[11px] font-bold">有效期模式
                <select value={frameValidityType} onChange={(event) => setFrameValidityType(event.target.value as 'PERMANENT' | 'DAYS' | 'FIXED_DATE')} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950">
                  <option value="PERMANENT">永久有效</option>
                  <option value="DAYS">获得后 N 天</option>
                  <option value="FIXED_DATE">统一截止时间</option>
                </select>
              </label>
              {frameValidityType === 'DAYS' ? <label className="text-[11px] font-bold">有效天数<input type="number" min={1} max={3650} value={frameValidityDays} onChange={(event) => setFrameValidityDays(event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" /></label> : null}
              {frameValidityType === 'FIXED_DATE' ? <label className="text-[11px] font-bold">截止时间（北京时间）<input type="datetime-local" value={frameExpiresAt} onChange={(event) => setFrameExpiresAt(event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" /></label> : null}
              <label className="text-[11px] font-bold">统一发放时间（可选）<input type="datetime-local" value={frameGrantAt} onChange={(event) => setFrameGrantAt(event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" /></label>
              <label className="flex items-center gap-2 text-[11px] font-bold">
                <input type="checkbox" checked={frameAllowRepeat} onChange={(event) => setFrameAllowRepeat(event.target.checked)} />
                允许重复获得（每次核销各发放一次，用于续期）
              </label>
            </div>
          </fieldset>
          </div>
        </section> : null}
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <ActivityImageUploader label="卡片封面" initialUrl={form.coverUrl} disabled={saving} status={coverStatus} onSelectionChange={(selection) => handleImageSelection('cover', selection)} />
          <ActivityImageUploader label="详情横幅（可选）" initialUrl={form.bannerUrl} disabled={saving} status={bannerStatus} onSelectionChange={(selection) => handleImageSelection('banner', selection)} />
        </div>
        {form.type !== 'TOPIC_ACTIVITY' ? <><div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">活动地点<input value={form.locationName} onChange={(event) => changeForm('locationName', event.target.value)} placeholder="可选" className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">详细地址<input value={form.locationAddress} onChange={(event) => changeForm('locationAddress', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">线上活动链接<input type="url" value={form.onlineUrl} onChange={(event) => changeForm('onlineUrl', event.target.value)} placeholder="可选，仅作为活动资料" className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">报名名额<input type="number" min="0" value={form.signupLimit} onChange={(event) => changeForm('signupLimit', event.target.value)} placeholder="留空表示不限" className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
           <label className="text-sm font-black text-slate-700 dark:text-slate-200">报名开始时间<input type="datetime-local" value={form.registrationStartAt} onChange={(event) => changeForm('registrationStartAt', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
           <label className="text-sm font-black text-slate-700 dark:text-slate-200">报名结束时间<input type="datetime-local" value={form.registrationEndAt} onChange={(event) => changeForm('registrationEndAt', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">报名挂号费<input type="number" min="0" value={form.registrationFee} onChange={(event) => changeForm('registrationFee', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /><span className="mt-1 block text-xs font-bold text-slate-500">填 0 表示免费报名。</span></label>
          <label className="flex items-center gap-2 text-sm font-black text-slate-700 dark:text-slate-200"><input type="checkbox" checked={form.allowReregistration} onChange={(event) => changeForm('allowReregistration', event.target.checked)} />允许取消后重新报名</label>
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">费用说明<textarea value={form.feeDescription} onChange={(event) => changeForm('feeDescription', event.target.value)} placeholder="可选；未填写时前台显示基础费用说明" className="mt-1 min-h-24 w-full rounded-xl border border-sky-100 bg-white px-3 py-2 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" maxLength={2000} /></label>
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">绑定活动物料<select value={form.linkedMaterialId} onChange={(event) => changeForm('linkedMaterialId', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"><option value="">不绑定物料</option>{materialOptions.map((material) => <option key={material.id} value={material.id}>{material.title} · 剩余 {material.stockRemaining}/{material.stockTotal}{material.isCurrent ? ' · 当前绑定' : ''}</option>)}</select><span className="mt-1 block text-xs font-bold text-slate-500">只能选择已设置“需报名指定活动”的物料；报名费用包含这份物料。</span></label>
           <label className="text-sm font-black text-slate-700 dark:text-slate-200">主办方<input value={form.organizer} onChange={(event) => changeForm('organizer', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">联系方式<input value={form.contactInfo} onChange={(event) => changeForm('contactInfo', event.target.value)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /></label>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="text-sm font-black text-slate-700 dark:text-slate-200">现场核销方式<select value={form.verificationMode} onChange={(event) => changeForm('verificationMode', event.target.value as ActivityVerificationModeValue)} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"><option value="NONE">不启用核销</option><option value="MANUAL">管理员手动核销</option><option value="QR">扫码核销</option></select></label>
          <div className="space-y-3"><label className="text-sm font-black text-slate-700 dark:text-slate-200">活动参与勋章（可选）<select aria-label="活动参与勋章（可选）" value={rewardBadgeId} onChange={(event) => { setRewardBadgeId(event.target.value); if (!event.target.value) setBadgeGrantAt('') }} disabled={loadingActivityConfig} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 disabled:opacity-60 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"><option value="">不设置活动勋章</option>{badgeOptions.map((badge) => <option key={badge.id} value={badge.id}>{badge.name}</option>)}</select></label><p className="text-xs font-bold leading-5 text-slate-500">不启用核销时，活动结束后向有效报名用户发放；启用现场核销时，仅向有效核销用户发放。</p>{rewardBadgeId ? <label className="block text-sm font-black text-slate-700 dark:text-slate-200">自动发放时间（北京时间）<input type="datetime-local" value={badgeGrantAt} onChange={(event) => setBadgeGrantAt(event.target.value)} disabled={loadingActivityConfig} className="mt-1 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-bold text-slate-800 disabled:opacity-60 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /><span className="mt-1 block text-xs font-bold text-slate-500">新配置必须填写，精确到分钟；旧版未设置时间的活动留空可继续沿用原奖励发放方式。</span></label> : null}</div>
        </div>
        <div className="mt-4"><ActivityRegistrationFormDesigner questions={registrationQuestions} onChange={setRegistrationQuestions} /></div>
         <div className="mt-4"><ActivityLotteryEntry activityId={editingId} activityTitle={form.title || '未命名活动'} activityEndAt={dateToBeijingIso(form.endsAt)} disabled={saving} onPrepareActivity={async () => {
           if (!form.endsAt.trim()) {
             setMessage('')
             setError('请先设置活动结束时间，再添加自动抽奖。')
             return false
           }
          return Boolean(await save('DRAFT', undefined, { keepEditing: true }))
        }} /></div>
        </> : null}
        {form.type === 'TOPIC_ACTIVITY' && editingId ? <TopicActivityV2Editor activityId={editingId} disabled={saving || loadingActivityConfig} /> : null}
        <div className="mt-4 flex flex-wrap items-center gap-5 rounded-xl bg-sky-50/70 p-3 dark:bg-slate-800/70">
          <label className="flex items-center gap-2 text-sm font-black text-slate-700 dark:text-slate-200"><input type="checkbox" checked={form.isFeatured} onChange={(event) => changeForm('isFeatured', event.target.checked)} />精选</label>
          <label className="flex items-center gap-2 text-sm font-black text-slate-700 dark:text-slate-200"><input type="checkbox" checked={form.isPinned} onChange={(event) => changeForm('isPinned', event.target.checked)} />置顶</label>
          <label className="flex items-center gap-2 text-sm font-black text-slate-700 dark:text-slate-200"><input type="checkbox" checked={form.pinToPlaza} onChange={(event) => changeForm('pinToPlaza', event.target.checked)} />置顶到 E院广场</label>
          <label className="flex items-center gap-2 text-sm font-black text-slate-700 dark:text-slate-200">排序值<input type="number" value={form.sortOrder} onChange={(event) => changeForm('sortOrder', event.target.value)} className="min-h-9 w-24 rounded-lg border border-sky-100 bg-white px-2 dark:border-slate-600 dark:bg-slate-950" /></label>
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="submit" disabled={saving} className="min-h-11 rounded-full bg-brand-950 px-5 py-2 text-sm font-black text-white disabled:opacity-50">{saving ? '保存中…' : editingId ? '保存修改' : '保存草稿'}</button>
          {editingActivity?.status !== 'CANCELLED' ? <button type="button" onClick={() => void save('PUBLISHED')} disabled={saving} className="min-h-11 rounded-full bg-emerald-600 px-5 py-2 text-sm font-black text-white disabled:opacity-50">{editingId ? '保存并发布' : '保存并发布活动'}</button> : null}
        </div>
      </form> : null}

      {previewOpen ? <section className="rounded-[28px] border border-sky-100 bg-sky-50/60 p-4 dark:border-slate-700 dark:bg-slate-950/60 sm:p-6"><div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-xl font-black text-brand-950 dark:text-slate-100">活动预览</h2><span className="text-xs font-bold text-slate-500">预览不会改变线上状态</span></div><ActivityDetailView activity={preview} preview /></section> : null}
      {message ? <p role="status" className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-black text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200">{message}</p> : null}
      {error ? <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-black text-red-700 dark:bg-red-950/40 dark:text-red-200">{error}</p> : null}

      <section ref={activityListRef} id="activity-list" inert={topicWizardOpen} className={`scroll-mt-24 rounded-[28px] border border-sky-100 bg-white/90 p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900/90 sm:p-7 ${topicWizardOpen ? 'opacity-60' : ''}`}>
        <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-black tracking-[0.18em] text-sky-700 dark:text-sky-300">活动列表</p><h2 className="mt-1 text-2xl font-black text-brand-950 dark:text-slate-100">全部活动</h2></div><span className="text-sm font-black text-slate-500">共 {visibleActivities.length} 条</span></div>
        <div role="tablist" aria-label="活动管理状态" className="mt-4 flex flex-wrap gap-2">{activityAdminSections.map((section) => <button key={section.id} type="button" role="tab" aria-selected={statusFilter === section.id} onClick={() => setStatusFilter(section.id)} className={`min-h-10 border px-4 text-sm font-bold ${statusFilter === section.id ? 'border-[var(--primary)] bg-[var(--navigation-active)] text-[var(--primary)]' : 'border-[var(--border)]'}`}>{section.label}</button>)}</div>
        {statusFilter === 'CANCELLED' ? <p className="mt-3 text-sm text-[var(--foreground-muted)]">已取消活动保留参与、审核和奖励历史。当前不提供永久删除，避免级联删除历史数据。</p> : null}
        <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_11rem]"><input aria-label="搜索活动" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索活动" className="min-h-11 rounded-xl border border-sky-100 bg-white px-3 text-sm font-bold dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100" /><select aria-label="活动类型" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as 'ALL' | ActivityTypeValue)} className="min-h-11 rounded-xl border border-sky-100 bg-white px-3 text-sm font-bold dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"><option value="ALL">全部类型</option>{activityTypeValues.map((item) => <option key={item} value={item}>{activityTypeLabels[item]}</option>)}</select></div>
        <div className="mt-5 divide-y divide-sky-100 dark:divide-slate-700">
          {visibleActivities.map((activity) => <article key={activity.id} className="grid gap-4 py-5 md:grid-cols-[minmax(0,1fr)_auto]"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><ActivityStatusBadge activity={activity} /><span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-black text-brand-700 dark:bg-slate-800 dark:text-sky-200">{statusLabel(activity.status)}</span><span className="text-xs font-bold text-slate-400">{annualMemoirs[activity.id] ? annualMemoirs[activity.id].year + ' 年度活动 · ' + (activity.status === 'DRAFT' ? '未公开草稿' : activity.status === 'PUBLISHED' && annualMemoirs[activity.id].enabled ? '正式生效' : '未生效') : activityTypeLabels[activity.type]}</span></div><h3 className="mt-3 break-words text-xl font-black text-brand-950 dark:text-slate-100">{activity.title || '未命名活动'}</h3>{activity.subtitle ? <p className="mt-1 text-sm font-bold text-slate-500 dark:text-slate-400">{activity.subtitle}</p> : null}<p className="mt-2 line-clamp-2 whitespace-pre-wrap text-sm leading-6 text-slate-600 dark:text-slate-300">{activity.description || '暂无说明'}</p><p className="mt-2 text-xs font-bold text-slate-400">浏览 {activity.viewCount} 次{activity.startsAt ? ` · ${dateInput(activity.startsAt).replace('T', ' ')}` : ''}</p></div><div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-start"><button type="button" onClick={() => annualIds.includes(activity.id) ? window.location.assign(`/admin/activities/${activity.id}/annual-memoir-edit`) : activity.type === 'TOPIC_ACTIVITY' ? openSimpleTopicEditor(activity) : void edit(activity)} disabled={saving || actionLoading || Boolean(editingId) || createFormOpen} className="rounded-full bg-sky-50 px-4 py-2 text-sm font-black text-brand-700 disabled:opacity-50 dark:bg-slate-800 dark:text-sky-200">{annualIds.includes(activity.id) ? '编辑年度活动' : '编辑'}</button>{annualIds.includes(activity.id) && <Link className="rounded-full border px-4 py-2 text-sm font-bold" href={`/admin/activities/${activity.id}/annual-memoir-preview`}>打开只读预览</Link>}{activity.type === 'TOPIC_ACTIVITY' ? <>{!annualIds.includes(activity.id) && <button type="button" onClick={() => void edit(activity)} disabled={saving || actionLoading || Boolean(editingId) || createFormOpen} className="rounded-full border border-slate-300 px-4 py-2 text-sm font-black text-slate-600 disabled:opacity-50 dark:border-slate-600 dark:text-slate-300">高级设置</button>}{activity.activityPostId ? <Link href={`/posts/${activity.activityPostId}?topicStatus=PENDING`} target="_blank" className="rounded-full border border-emerald-700 px-4 py-2 text-center text-sm font-black text-emerald-700 dark:text-emerald-300">审核参与评论</Link> : <span className="px-3 py-2 text-xs font-bold text-slate-400">活动主帖待创建</span>}{activity.status !== 'CANCELLED' ? <button type="button" onClick={() => setConfirmAction({ kind: 'reconcile', id: activity.id })} disabled={saving || actionLoading} className="rounded-full border border-amber-600 px-4 py-2 text-sm font-black text-amber-700 disabled:opacity-50 dark:text-amber-300">修复历史参与记录</button> : null}</> : <button type="button" onClick={() => openManagementSection(activity.id, 'registrations')} disabled={saving || actionLoading} className="rounded-full border border-emerald-700 px-4 py-2 text-sm font-black text-emerald-700 disabled:opacity-50 dark:text-emerald-300">报名管理</button>}<button type="button" onClick={() => openManagementSection(activity.id, 'notifications')} disabled={saving || actionLoading} className="rounded-full border border-violet-700 px-4 py-2 text-sm font-black text-violet-700 disabled:opacity-50 dark:text-violet-300">发送通知</button>{activity.status !== 'DRAFT' ? <Link href={`/activities/${activity.id}`} target="_blank" className="rounded-full border border-sky-100 px-4 py-2 text-center text-sm font-black text-slate-600 dark:border-slate-600 dark:text-slate-300">查看前台</Link> : null}{activity.status === 'DRAFT' ? <button type="button" onClick={() => void updateStatus(activity.id, 'PUBLISHED')} disabled={saving || actionLoading} className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-black text-white disabled:opacity-50">发布</button> : null}{activity.status === 'PUBLISHED' ? <button type="button" onClick={() => void updateStatus(activity.id, 'DRAFT')} disabled={saving || actionLoading} className="rounded-full bg-sky-50 px-4 py-2 text-sm font-black text-brand-700 disabled:opacity-50 dark:bg-slate-800 dark:text-sky-200">撤下</button> : null}{activity.status !== 'CANCELLED' ? <button type="button" onClick={() => setConfirmAction({ kind: 'cancel', id: activity.id })} disabled={saving || actionLoading} className="rounded-full bg-red-50 px-4 py-2 text-sm font-black text-red-700 disabled:opacity-50 dark:bg-red-950/40 dark:text-red-200">取消活动</button> : null}{activity.status === 'DRAFT' && activity.type !== 'TOPIC_ACTIVITY' ? <button type="button" onClick={() => setConfirmAction({ kind: 'delete', id: activity.id })} disabled={saving || actionLoading} className="rounded-full bg-red-50 px-4 py-2 text-sm font-black text-red-700 disabled:opacity-50 dark:bg-red-950/40 dark:text-red-200">删除</button> : null}</div></article>)}
          {!visibleActivities.length ? <p className="py-8 text-center text-sm font-bold text-slate-500">暂无符合条件的活动。</p> : null}
        </div>
      </section>
      {visibleActivities.some((activity) => activity.type === 'TOPIC_ACTIVITY') ? <section className="rounded-2xl border border-emerald-100 bg-white p-4 dark:border-slate-700 dark:bg-slate-900"><h2 className="font-black text-slate-900 dark:text-slate-100">话题活动表单提交</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">查看提交内容并直接回复用户。</p><div className="mt-3 flex flex-wrap gap-2">{visibleActivities.filter((activity) => activity.type === 'TOPIC_ACTIVITY').map((activity) => <button key={activity.id} type="button" onClick={() => setFormSubmissionActivityId((current) => current === activity.id ? null : activity.id)} className="rounded-full border border-emerald-200 px-3 py-2 text-sm font-bold text-emerald-800 dark:border-slate-600 dark:text-emerald-200">{activity.title} · 表单提交管理</button>)}</div></section> : null}
      {registrationActivityId ? <div ref={(node) => { managementSectionRefs.current[`${registrationActivityId}:registrations`] = node }} className="scroll-mt-24"><ActivityRegistrationManager activityId={registrationActivityId} activityTitle={activities.find((activity) => activity.id === registrationActivityId)?.title || '活动报名'} verificationMode={activities.find((activity) => activity.id === registrationActivityId)?.verificationMode || 'NONE'} refreshSignal={registrationRefreshSignal} onClose={() => setRegistrationActivityId(null)} /></div> : null}
      {notificationActivityId ? <div ref={(node) => { managementSectionRefs.current[`${notificationActivityId}:notifications`] = node }} className="scroll-mt-24"><ActivityTargetedNotificationPanel activityId={notificationActivityId} activityTitle={activities.find((activity) => activity.id === notificationActivityId)?.title || '活动通知'} onClose={() => setNotificationActivityId(null)} /></div> : null}
      {formSubmissionActivityId ? <TopicActivityFormSubmissionManager activityId={formSubmissionActivityId} onClose={() => setFormSubmissionActivityId(null)} /> : null}
      <ConfirmDialog open={Boolean(confirmAction)} title={confirmAction?.kind === 'delete' ? '删除活动？' : confirmAction?.kind === 'reconcile' ? '修复历史参与记录？' : '确认取消活动？'} description={confirmAction?.kind === 'delete' ? '删除后将无法恢复。只有没有发布、报名或其他关联数据的草稿可以删除。' : confirmAction?.kind === 'reconcile' ? '只检查活动时间范围内的一级评论，为缺少记录的评论幂等补建待审核参与记录；不会自动审核或发放奖励。' : cancelDescription} confirmLabel={confirmAction?.kind === 'delete' ? '确认删除' : confirmAction?.kind === 'reconcile' ? '确认检查并补建' : '确认取消活动'} loading={actionLoading || (confirmAction?.kind === 'cancel' && cancelSummaryLoading)} confirmDisabled={confirmAction?.kind === 'cancel' && !cancelSummary} onConfirm={() => void confirmActionNow()} onCancel={() => { if (!actionLoading && !cancelSummaryLoading) setConfirmAction(null) }} />
    </>
  )
}
