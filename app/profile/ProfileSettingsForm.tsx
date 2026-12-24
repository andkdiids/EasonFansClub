'use client'

import { appendOriginalAvatarGif, detectAvatarInputMotion } from '@/lib/dynamic-avatar-input'

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type PointerEvent } from 'react'
import { useRouter } from 'next/navigation'
import { InternationalPhoneInput } from '@/components/InternationalPhoneInput'
import { SafeAvatar } from '@/components/SafeAvatar'
import { UserLocationPicker } from '@/components/UserLocationPicker'
import { profileImageUrl } from '@/lib/images'
import { validateNicknameValue } from '@/lib/login-account'
import { getPhoneInputParts, normalizePhoneNumber, type PhoneCountryCode } from '@/lib/phone-number'
import type { UserLocation } from '@/lib/user-location'
import { BIRTHDAY_ALREADY_SET, BIRTHDATE_SELF_EDIT_EXHAUSTED, isBirthdayConfigured } from '@/lib/birthday-immutability'
import { decideBirthdaySave, daysForBirthdayMonth, resetInvalidBirthdayDay, type BirthdayDraft } from '@/lib/birthday-profile-flow'
import { CUSTOM_GENDER_MAX_LENGTH, validateGenderInput, type GenderValue } from '@/lib/gender'
import type { NicknameChangeView } from '@/lib/nickname-change'
import { ProfileBackgroundEditor } from '@/components/ProfileBackgroundEditor'
import { profileBackgroundTransformFromFields, type ProfileBackgroundTransform } from '@/lib/profile-background'
import { createUUID } from '@/lib/utils/uuid'

// ProfileBackgroundEditor preserves the existing FormData contract: body.append('kind', 'background').

export type InitialProfile = {
  uid?: number
  nickname: string
  nicknameChange: NicknameChangeView
  nicknameViolation: boolean
  avatarUrl: string
  defaultAvatarOptions: Array<{ id: string; url: string }>
  backgroundUrl: string
  backgroundDesktopTransform?: ProfileBackgroundTransform | null
  backgroundMobileTransform?: ProfileBackgroundTransform | null
  bio: string
  gender: GenderValue | null
  customGender: string
  bioViolation: boolean
  location: UserLocation | null
  email: string
  phone: string
  emailVerifiedAt: string | null
  phoneVerifiedAt: string | null
  wallVisibility: ProfileWallVisibility
  birthMonth: number | null
  birthDay: number | null
  birthdaySetAt: string | null
  birthdateSelfEditCount: number
  canEditBirthdate: boolean
  birthdayPublic: boolean
  showBadgeActivity: boolean
  showBadgeProgressNotifications: boolean
}

type UploadKind = 'avatar'
type ProfileWallVisibility = 'PUBLIC' | 'FRIENDS' | 'CLOSED'

type ProfileFieldErrors = Record<string, string>

function extractProfileFieldErrors(data: unknown): ProfileFieldErrors {
  if (!data || typeof data !== 'object') return {}
  const value = data as { errors?: unknown; field?: unknown; message?: unknown; code?: unknown }
  const errors: ProfileFieldErrors = {}
  if (value.errors && typeof value.errors === 'object' && !Array.isArray(value.errors)) {
    for (const [field, message] of Object.entries(value.errors)) {
      if (typeof message === 'string' && message) errors[field] = message
    }
  }
  if (Object.keys(errors).length === 0 && typeof value.field === 'string' && typeof value.message === 'string') {
    errors[value.field] = value.message
  }
  if (Object.keys(errors).length === 0 && typeof value.message === 'string' && typeof value.code === 'string') {
    const fieldByCode: Record<string, string> = {
      INVALID_NICKNAME: 'nickname',
      NICKNAME_REQUIRED: 'nickname',
      INVALID_EMAIL: 'email',
      EMAIL_TAKEN: 'email',
      EMAIL_VERIFICATION_REQUIRED: 'email',
      EMAIL_CODE_INVALID: 'code',
      EMAIL_CODE_EXPIRED: 'code',
      INVALID_EMAIL_CODE: 'code',
      INVALID_PHONE: 'phone',
      PHONE_TAKEN: 'phone',
      INVALID_GENDER: 'gender',
      INVALID_LOCATION: 'location',
      INVALID_BIRTHDAY: 'birthday',
      BIRTHDAY_ALREADY_SET: 'birthday',
      BIRTHDATE_SELF_EDIT_EXHAUSTED: 'birthday',
    }
    const field = fieldByCode[value.code]
    if (field) errors[field] = value.message
  }
  return errors
}

type CropState = {
  originalGif: boolean
  file: File
  url: string
  scale: number
  x: number
  y: number
  previewFrameWidth?: number
  naturalWidth?: number
  naturalHeight?: number
}

const maxAvatarSourceSize = 10 * 1024 * 1024
const allowedAvatarTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
const allowedAvatarExtensions = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif'])
const unsupportedAvatarExtensions = new Set(['heic', 'heif'])
const avatarProcessTimeoutMs = 12000
const avatarUploadTimeoutMs = 30000

function createCompatibleId() {
  return createUUID()
}

function fileExtension(fileName: string) {
  return fileName.split('.').pop()?.toLowerCase() || ''
}

function isAllowedAvatarFile(file: File) {
  return allowedAvatarTypes.has(file.type) || allowedAvatarExtensions.has(fileExtension(file.name))
}

function isUnsupportedAvatarFile(file: File) {
  return file.type === 'image/heic' || file.type === 'image/heif' || unsupportedAvatarExtensions.has(fileExtension(file.name))
}

async function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    const timer = window.setTimeout(() => {
      image.onload = null
      image.onerror = null
      reject(new Error('图片加载超时，请重新选择图片'))
    }, avatarProcessTimeoutMs)
    image.onload = () => {
      window.clearTimeout(timer)
      resolve(image)
    }
    image.onerror = () => {
      window.clearTimeout(timer)
      reject(new Error('图片加载失败，请重新选择图片'))
    }
    image.src = src
  })
}

function dataUrlToBlob(dataUrl: string) {
  const [header, data] = dataUrl.split(',')
  const mime = header.match(/^data:(.*?);base64$/)?.[1]
  if (!mime || !data) throw new Error('图片处理失败，请重新选择图片')

  const binary = window.atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new Blob([bytes], { type: mime })
}

async function canvasToBlobOfType(canvas: HTMLCanvasElement, type: 'image/webp' | 'image/jpeg') {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => {
      let settled = false
      const timer = window.setTimeout(() => {
        settled = true
        resolve(null)
      }, avatarProcessTimeoutMs)

      canvas.toBlob(
        (result) => {
          if (settled) return
          window.clearTimeout(timer)
          settled = true
          resolve(result)
        },
        type,
        0.85,
      )
    })

    if (blob?.size && blob.type === type) return blob
  }

  return null
}

function canvasToDataUrlBlobOfType(canvas: HTMLCanvasElement, type: 'image/jpeg') {
  const dataUrl = canvas.toDataURL(type, 0.85)
  if (!dataUrl.startsWith(`data:${type};base64,`)) return null

  const blob = dataUrlToBlob(dataUrl)
  if (!blob.size || blob.type !== type) return null
  return blob
}

async function canvasToBlobWithFallback(canvas: HTMLCanvasElement) {
  const webpBlob = await canvasToBlobOfType(canvas, 'image/webp')
  if (webpBlob) return { blob: webpBlob, type: 'image/webp' as const }

  const jpegBlob = (await canvasToBlobOfType(canvas, 'image/jpeg')) || canvasToDataUrlBlobOfType(canvas, 'image/jpeg')
  if (jpegBlob) return { blob: jpegBlob, type: 'image/jpeg' as const }

  throw new Error('图片处理失败，请重新选择 JPG、PNG 或 WebP 图片')
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    window.clearTimeout(timer)
  }
}

function maskPhone(phone: string) {
  if (!phone) return '未绑定'
  const normalized = normalizePhoneNumber(phone)
  if (!normalized) return phone
  return `${normalized.dialCode}${normalized.nationalNumber.slice(0, 3)}****${normalized.nationalNumber.slice(-4)}`
}

function maskEmail(email: string) {
  if (!email) return '未绑定'
  return email
}

function sameProfileValue(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function drawAvatarCrop(image: HTMLImageElement, crop: CropState, dimension: number) {
  const canvas = document.createElement('canvas')
  canvas.width = dimension
  canvas.height = dimension
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器暂时无法处理这张图片')

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, dimension, dimension)

  const baseScale = Math.max(dimension / image.naturalWidth, dimension / image.naturalHeight)
  const scale = baseScale * crop.scale
  const width = image.naturalWidth * scale
  const height = image.naturalHeight * scale
  const x = (dimension - width) / 2 + crop.x * dimension / 512
  const y = (dimension - height) / 2 + crop.y * dimension / 512
  ctx.drawImage(image, x, y, width, height)
  return canvas
}

async function cropAvatarToWebp(crop: CropState) {
  const canvas = drawAvatarCrop(await loadImage(crop.url), crop, 512)
  const output = await canvasToBlobWithFallback(canvas)
  if (!output.blob.size) throw new Error('图片处理失败，请重新选择 JPG、PNG 或 WebP 图片')

  const extension = output.type === 'image/webp' ? 'webp' : 'jpg'
  return { blob: output.blob, fileName: `avatar-${createCompatibleId()}.${extension}` }
}

export function ProfileSettingsForm({
  initialProfile,
  onCancel,
  onEditorStateChange,
}: {
  initialProfile: InitialProfile
  onCancel?: () => void
  onEditorStateChange?: (dirty: boolean, busy: boolean) => void
}) {
  const router = useRouter()
  const [form, setForm] = useState(initialProfile)
  const [savedForm, setSavedForm] = useState(initialProfile)
  const savingRef = useRef(false)
  const avatarUploadingRef = useRef(false)
  const setProfileForm = setForm
  // form.birthMonth / form.birthDay are draft selections only. Locking is
  // driven exclusively by this server-backed snapshot.
  const [persistedBirthday, setPersistedBirthday] = useState(() => ({
    birthMonth: initialProfile.birthMonth,
    birthDay: initialProfile.birthDay,
    birthdaySetAt: initialProfile.birthdaySetAt,
    birthdateSelfEditCount: initialProfile.birthdateSelfEditCount,
    canEditBirthdate: initialProfile.canEditBirthdate,
  }))
  const [birthdayConfirmation, setBirthdayConfirmation] = useState<BirthdayDraft | null>(null)
  const initialPhoneParts = getPhoneInputParts(initialProfile.phone)
  const [phoneCountry, setPhoneCountry] = useState<PhoneCountryCode>(initialPhoneParts.country)
  const [phoneValue, setPhoneValue] = useState(initialPhoneParts.value)
  const [nicknameChange, setNicknameChange] = useState(initialProfile.nicknameChange)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldErrors>({})
  const [uploading, setUploading] = useState<UploadKind | null>(null)
  const [backgroundUploading, setBackgroundUploading] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  // Avatar/background uploads are persisted by their upload endpoint before
  // the profile form is submitted. Keep their saved baseline separate so an
  // upload does not create a redundant profile PATCH or clear other drafts.
  const savedImageUrlsRef = useRef({
    avatarUrl: initialProfile.avatarUrl,
    backgroundUrl: initialProfile.backgroundUrl,
  })
  const [emailCode, setEmailCode] = useState('')
  const [emailCodeSent, setEmailCodeSent] = useState(false)
  const [emailSending, setEmailSending] = useState(false)
  const [emailVerifying, setEmailVerifying] = useState(false)
  const [emailCooldown, setEmailCooldown] = useState(0)
  const [crop, setCrop] = useState<CropState | null>(null)
  const [localCropPreview, setLocalCropPreview] = useState<{ url: string; source: string } | null>(null)
  const [cropAspect, setCropAspect] = useState(1)
  const dragRef = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null)
  const mountedRef = useRef(true)
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false)
  const [pendingDefaultAvatarUrl, setPendingDefaultAvatarUrl] = useState<string | null>(null)

  const normalizedDraftPhone = phoneValue.trim() ? normalizePhoneNumber(phoneValue, phoneCountry)?.e164 ?? null : ''
  const hasChanges = (
    (['nickname', 'bio', 'wallVisibility', 'gender', 'customGender', 'birthdayPublic', 'showBadgeActivity', 'showBadgeProgressNotifications'] as const)
      .some((key) => form[key] !== savedForm[key]) ||
    !sameProfileValue(form.location, savedForm.location) ||
    !sameProfileValue(form.backgroundDesktopTransform ?? null, savedForm.backgroundDesktopTransform ?? null) ||
    !sameProfileValue(form.backgroundMobileTransform ?? null, savedForm.backgroundMobileTransform ?? null) ||
    form.avatarUrl !== savedImageUrlsRef.current.avatarUrl || form.backgroundUrl !== savedImageUrlsRef.current.backgroundUrl ||
    form.birthMonth !== persistedBirthday.birthMonth || form.birthDay !== persistedBirthday.birthDay ||
    normalizedDraftPhone !== savedForm.phone
  )
  const emailDraft = form.email.trim().toLowerCase() !== savedForm.email.trim().toLowerCase()
  const busy = isSaving || uploading !== null || backgroundUploading || emailVerifying || emailSending
  const dirty = hasChanges || emailDraft || Boolean(crop || (avatarPickerOpen && pendingDefaultAvatarUrl && pendingDefaultAvatarUrl !== form.avatarUrl))
  const invalidName = form.nickname !== savedForm.nickname && !!validateNicknameValue(form.nickname).error
  const bioTooLong = form.bio.length > 300

  useEffect(() => onEditorStateChange?.(dirty, busy), [busy, dirty, onEditorStateChange])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (emailCooldown <= 0) return
    const timer = window.setInterval(() => {
      setEmailCooldown((current) => Math.max(0, current - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [emailCooldown])

  useEffect(() => {
    if (!crop || crop.originalGif) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void loadImage(crop.url).then((image) => {
        if (!cancelled) setLocalCropPreview({ url: drawAvatarCrop(image, crop, 160).toDataURL(), source: crop.url })
      }).catch(() => {})
    }, 90)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [crop])

  useEffect(() => {
    return () => {
      if (crop?.url) URL.revokeObjectURL(crop.url)
    }
  }, [crop?.url])

  function update<K extends keyof InitialProfile>(key: K, value: InitialProfile[K]) {
    setForm((current) => ({ ...current, [key]: value }))
    setMessage('')
    setFieldErrors((current) => {
      if (!current[key as string]) return current
      const next = { ...current }
      delete next[key as string]
      return next
    })
  }

  function updateEmailDraft(value: string) {
    const normalized = value.trim().toLowerCase()
    const initialEmail = savedForm.email.trim().toLowerCase()
    setForm((current) => ({
      ...current,
      email: value,
      emailVerifiedAt: normalized && normalized === initialEmail ? savedForm.emailVerifiedAt : null,
    }))
    setEmailCode('')
    setEmailCodeSent(false)
    setEmailCooldown(0)
    setFieldErrors((current) => {
      const next = { ...current }
      delete next.email
      delete next.code
      return next
    })
  }

  function updateBirthdayMonth(month: number | null) {
    setForm((current) => ({
      ...current,
      birthMonth: month,
      birthDay: resetInvalidBirthdayDay(month, current.birthDay),
    }))
    setFieldErrors((current) => {
      const next = { ...current }
      delete next.birthMonth
      delete next.birthDay
      delete next.birthday
      return next
    })
  }

  function openDefaultAvatarPicker() {
    const currentUrl = profileImageUrl(form.avatarUrl)
    const currentDefault = initialProfile.defaultAvatarOptions.find((item) => profileImageUrl(item.url) === currentUrl)
    setPendingDefaultAvatarUrl(currentDefault?.url || null)
    setAvatarPickerOpen(true)
  }

  function applyDefaultAvatar() {
    if (!pendingDefaultAvatarUrl) return
    if (pendingDefaultAvatarUrl === form.avatarUrl) { setAvatarPickerOpen(false); return }
    if (crop?.url) resetCrop()
    update('avatarUrl', pendingDefaultAvatarUrl)
    setAvatarPickerOpen(false)
    setMessage('已选择默认头像，点击“保存资料”后生效。')
    setError('')
  }

  function resetCrop() {
    if (crop?.url) URL.revokeObjectURL(crop.url)
    setCrop(null)
    setLocalCropPreview(null)
    dragRef.current = null
    if (avatarInputRef.current) avatarInputRef.current.value = ''
  }

  async function openAvatarCrop(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return

    setMessage('')
    setError('')

    if (isUnsupportedAvatarFile(file)) {
      setError('暂不支持 HEIC/HEIF 图片，请先在相册中导出为 JPG、PNG 或 WebP 后再上传。')
      event.target.value = ''
      return
    }

    if (!isAllowedAvatarFile(file)) {
      setError('头像仅支持 JPG、PNG 或 WebP。')
      event.target.value = ''
      return
    }

    if (file.size > maxAvatarSourceSize && !await (await import('@/lib/activity-gif-client')).profileLargeGifEligible(file,'avatar')) {
      setError('原始头像图片不能超过 10MB。')
      event.target.value = ''
      return
    }

    let motion: Awaited<ReturnType<typeof detectAvatarInputMotion>>
    try { motion = await detectAvatarInputMotion(file) } catch { setError('读取图片失败'); event.target.value = ''; return }
    if (event.target.files?.[0] !== file || !mountedRef.current) return
    if (motion === 'unsupported-motion') { setError('暂仅支持 GIF 动态头像，未转换原图'); event.target.value = ''; return }
    if (crop?.url) URL.revokeObjectURL(crop.url)
    setCropAspect(1)
    setCrop({ file, originalGif: motion === 'gif', url: URL.createObjectURL(file), scale: 1, x: 0, y: 0 })
  }

  function onCropPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!crop || crop.originalGif) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { x: event.clientX, y: event.clientY, startX: crop.x, startY: crop.y }
  }

  function onCropPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!crop || crop.originalGif || !drag) return
    const scaleToCanvas = 512 / Math.max(1, event.currentTarget.getBoundingClientRect().width)
    setCrop({ ...crop, x: drag.startX + (event.clientX - drag.x) * scaleToCanvas, y: drag.startY + (event.clientY - drag.y) * scaleToCanvas })
  }

  function onCropPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    dragRef.current = null
  }

  async function confirmAvatarUpload() {
    if (!crop || uploading || avatarUploadingRef.current) return
    avatarUploadingRef.current = true
    setUploading('avatar')
    setError('')
    setMessage('')

    try {
      const body = new FormData()
      if (crop.originalGif) appendOriginalAvatarGif(body, crop.file)
      else {
        const cropped = await cropAvatarToWebp(crop)
        body.append('file', cropped.blob, cropped.fileName)
      }
      body.append('kind', 'avatar')

      const original=crop.originalGif&&crop.file.size>maxAvatarSourceSize?await (await import('@/lib/activity-gif-client')).uploadLargeProfileGif(crop.file,'avatar'):null
      const response = original?new Response(JSON.stringify({url:original}),{status:200}):await fetchWithTimeout('/api/uploads/profile-image', { method: 'POST', body }, avatarUploadTimeoutMs)
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.message || '头像上传失败，请稍后再试')
      if (!data?.url) throw new Error('头像已上传，但资料更新失败')

      setForm((current) => ({ ...current, avatarUrl: data.url }))
      savedImageUrlsRef.current.avatarUrl = data.url
      setMessage('头像已更新，页面中的头像会使用新文件名立即刷新。')
      resetCrop()
      if (typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('profile-avatar-updated', { detail: { avatarUrl: data.url } }))
      }
      router.refresh()
    } catch (uploadError) {
      if (!mountedRef.current) return
      const message =
        uploadError instanceof DOMException && uploadError.name === 'AbortError'
          ? '头像上传超时，请稍后重试'
          : uploadError instanceof Error
            ? uploadError.message
            : '头像上传失败，请换一张图片再试'
      setError(message)
    } finally {
      avatarUploadingRef.current = false
      if (mountedRef.current) setUploading(null)
    }
  }

  async function refreshPersistedBirthday() {
    try {
      const response = await fetch('/api/users/me', { cache: 'no-store' })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.profile) return

      const nextBirthday = {
        birthMonth: typeof data.profile.birthMonth === 'number' ? data.profile.birthMonth : null,
        birthDay: typeof data.profile.birthDay === 'number' ? data.profile.birthDay : null,
        birthdaySetAt: typeof data.profile.birthdaySetAt === 'string' ? data.profile.birthdaySetAt : null,
        birthdateSelfEditCount: typeof data.profile.birthdateSelfEditCount === 'number' ? data.profile.birthdateSelfEditCount : 0,
        canEditBirthdate: typeof data.profile.canEditBirthdate === 'boolean' ? data.profile.canEditBirthdate : false,
      }
      setPersistedBirthday(nextBirthday)
      setForm((current) => ({ ...current, ...nextBirthday }))
    } catch {
      // Keep the original error visible if the follow-up refresh is unavailable.
    }
  }

  async function sendEmailVerificationCode() {
    if (emailSending || emailVerifying || emailCooldown > 0) return
    const email = form.email.trim()
    setMessage('')
    setError('')
    setFieldErrors((current) => {
      const next = { ...current }
      delete next.email
      delete next.code
      return next
    })
    setEmailSending(true)
    try {
      const response = await fetch('/api/users/me/email-verification/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setFieldErrors(extractProfileFieldErrors(data))
        setError(data?.message || '验证码邮件发送失败，请稍后重试')
        return
      }
      setEmailCodeSent(true)
      setEmailCooldown(60)
      setMessage('验证码已发送，请查收邮件。')
    } catch (sendError) {
      setError(sendError instanceof TypeError ? '网络连接中断，请稍后重试' : '验证码邮件发送失败，请稍后重试')
    } finally {
      if (mountedRef.current) setEmailSending(false)
    }
  }

  async function verifyEmailCode() {
    if (emailVerifying || emailSending) return
    const email = form.email.trim()
    setMessage('')
    setError('')
    setFieldErrors((current) => {
      const next = { ...current }
      delete next.email
      delete next.code
      return next
    })
    setEmailVerifying(true)
    try {
      const response = await fetch('/api/users/me/email-verification/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: emailCode }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setFieldErrors(extractProfileFieldErrors(data))
        setError(data?.message || '邮箱验证失败，请稍后重试')
        return
      }
      const verifiedEmail = typeof data?.profile?.email === 'string' ? data.profile.email : email
      setForm((current) => ({
        ...current,
        email: verifiedEmail,
        emailVerifiedAt: typeof data?.profile?.emailVerifiedAt === 'string' ? data.profile.emailVerifiedAt : new Date().toISOString(),
      }))
      setSavedForm((current) => ({ ...current, email: verifiedEmail }))
      setEmailCode('')
      setEmailCodeSent(false)
      setEmailCooldown(0)
      setMessage('邮箱绑定成功。')
      router.refresh()
    } catch (verifyError) {
      setError(verifyError instanceof TypeError ? '网络连接中断，请稍后重试' : '邮箱验证失败，请稍后重试')
    } finally {
      if (mountedRef.current) setEmailVerifying(false)
    }
  }

  async function saveProfile(birthdayToSave: BirthdayDraft | null, partialBirthdayDraft = false) {
    if (savingRef.current) return
    setMessage('')
    setError('')
    setFieldErrors({})

    const payload: Record<string, unknown> = {}
    const nicknamePayload = form.nickname !== savedForm.nickname
      ? { nickname: form.nickname }
      : {}
    Object.assign(payload, nicknamePayload)
    if (form.bio !== savedForm.bio) payload.bio = form.bio
    const locationPayload = !sameProfileValue(form.location, savedForm.location)
      ? { location: form.location }
      : {}
    Object.assign(payload, locationPayload)
    if (form.avatarUrl !== savedImageUrlsRef.current.avatarUrl) payload.avatarUrl = form.avatarUrl
    if (form.backgroundUrl !== savedImageUrlsRef.current.backgroundUrl) payload.backgroundUrl = form.backgroundUrl
    if (!sameProfileValue(form.backgroundDesktopTransform ?? null, savedForm.backgroundDesktopTransform ?? null)) {
      payload.backgroundDesktopTransform = form.backgroundDesktopTransform ?? null
    }
    if (!sameProfileValue(form.backgroundMobileTransform ?? null, savedForm.backgroundMobileTransform ?? null)) {
      payload.backgroundMobileTransform = form.backgroundMobileTransform ?? null
    }

    const rawPhone = phoneValue.trim()
    const normalizedPhone = rawPhone ? normalizePhoneNumber(rawPhone, phoneCountry) : null
    const nextPhone = normalizedPhone?.e164 || ''
    if (nextPhone !== savedForm.phone) {
      payload.phone = nextPhone
      payload.phoneCountry = normalizedPhone?.country || phoneCountry
    }
    if (form.wallVisibility !== savedForm.wallVisibility) payload.wallVisibility = form.wallVisibility
    if (form.gender !== savedForm.gender || form.customGender !== savedForm.customGender) {
      payload.gender = form.gender
      payload.customGender = form.gender === 'CUSTOM' ? form.customGender : ''
    }
    if (form.birthdayPublic !== savedForm.birthdayPublic) {
      Object.assign(payload, { birthdayPublic: Boolean(form.birthdayPublic) })
    }
    if (form.showBadgeActivity !== savedForm.showBadgeActivity) {
      Object.assign(payload, { showBadgeActivity: Boolean(form.showBadgeActivity) })
    }
    if (form.showBadgeProgressNotifications !== savedForm.showBadgeProgressNotifications) {
      payload.showBadgeProgressNotifications = Boolean(form.showBadgeProgressNotifications)
    }
    // 只有确认弹窗后才添加生日；未完成的 draft 永远不会进入请求。
    const birthdayPayload = birthdayToSave
      ? { birthMonth: birthdayToSave.month, birthDay: birthdayToSave.day }
      : {}
    Object.assign(payload, birthdayPayload)

    if (Object.keys(payload).length === 0) {
      setBirthdayConfirmation(null)
      if (partialBirthdayDraft) {
        setError('生日需要同时填写月份和日期。')
        return
      }
      // There is no PATCH, success, or forced close for an unchanged draft.
      return
    }

    savingRef.current = true
    setIsSaving(true)
    try {
      const response = await fetch('/api/users/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await response.json().catch(() => null)

      if (!response.ok) {
        setBirthdayConfirmation(null)
        if (data?.code === BIRTHDAY_ALREADY_SET || data?.code === BIRTHDATE_SELF_EDIT_EXHAUSTED) await refreshPersistedBirthday()
        setFieldErrors(extractProfileFieldErrors(data))
        setError(data?.message || '保存失败，请稍后再试')
        return
      }

      if (data?.nicknameChange) setNicknameChange(data.nicknameChange)
      if (data?.profile) {
        const nextBirthday = {
          birthMonth: typeof data.profile.birthMonth === 'number' ? data.profile.birthMonth : null,
          birthDay: typeof data.profile.birthDay === 'number' ? data.profile.birthDay : null,
          birthdaySetAt: typeof data.profile.birthdaySetAt === 'string' ? data.profile.birthdaySetAt : null,
          birthdateSelfEditCount: typeof data.profile.birthdateSelfEditCount === 'number' ? data.profile.birthdateSelfEditCount : persistedBirthday.birthdateSelfEditCount,
          canEditBirthdate: typeof data.profile.canEditBirthdate === 'boolean' ? data.profile.canEditBirthdate : persistedBirthday.canEditBirthdate,
        }
        setPersistedBirthday(nextBirthday)
        const current = form
        const nextForm: InitialProfile = {
          ...current,
          nickname: typeof data.profile.nickname === 'string' ? data.profile.nickname : current.nickname,
          nicknameViolation: typeof data.nicknameViolation === 'boolean' ? data.nicknameViolation : current.nicknameViolation,
          bio: typeof data.profile.bio === 'string' ? data.profile.bio : current.bio,
          avatarUrl: typeof data.profile.avatarUrl === 'string' ? data.profile.avatarUrl : current.avatarUrl,
          backgroundUrl: typeof data.profile.backgroundUrl === 'string' ? data.profile.backgroundUrl : current.backgroundUrl,
          backgroundDesktopTransform: profileBackgroundTransformFromFields(data.profile, 'desktop'),
          backgroundMobileTransform: profileBackgroundTransformFromFields(data.profile, 'mobile'),
          phone: data.profile.phone || '',
          phoneVerifiedAt: data.profile.phoneVerifiedAt || null,
          wallVisibility: data.profile.wallVisibility || current.wallVisibility,
          showBadgeActivity: typeof data.profile.showBadgeActivity === 'boolean' ? data.profile.showBadgeActivity : current.showBadgeActivity,
          showBadgeProgressNotifications: typeof data.profile.showBadgeProgressNotifications === 'boolean' ? data.profile.showBadgeProgressNotifications : current.showBadgeProgressNotifications,
          gender: data.profile.gender === 'MALE' || data.profile.gender === 'FEMALE' || data.profile.gender === 'CUSTOM' || data.profile.gender === 'PRIVATE' ? data.profile.gender : null,
          customGender: typeof data.profile.customGender === 'string' ? data.profile.customGender : '',
          location: data.profile.location || null,
          birthMonth: partialBirthdayDraft ? current.birthMonth : nextBirthday.birthMonth,
          birthDay: partialBirthdayDraft ? current.birthDay : nextBirthday.birthDay,
          birthdaySetAt: nextBirthday.birthdaySetAt || current.birthdaySetAt,
          birthdayPublic: typeof data.profile.birthdayPublic === 'boolean' ? data.profile.birthdayPublic : current.birthdayPublic,
        }
        setForm(nextForm)
        setSavedForm({ ...nextForm, email: savedForm.email })
        savedImageUrlsRef.current = { avatarUrl: nextForm.avatarUrl, backgroundUrl: nextForm.backgroundUrl }
        const nextPhone = nextForm.phone
        const nextPhoneParts = getPhoneInputParts(nextPhone, phoneCountry)
        setPhoneCountry(nextPhoneParts.country)
        setPhoneValue(nextPhoneParts.value)
      }
      setBirthdayConfirmation(null)
      if (typeof CustomEvent === 'function') {
        if (Array.isArray(data?.equippedBadges)) {
          const uid = typeof data?.profile?.uid === 'number' ? data.profile.uid : undefined
          const badgeDetail = {
            ...(uid === undefined ? {} : { uid }),
            equippedBadges: data.equippedBadges,
            equippedBadge: data.equippedBadges[0] || null,
          }
          window.dispatchEvent(new CustomEvent('eason-badge-updated', { detail: badgeDetail }))
          if (uid !== undefined) window.dispatchEvent(new CustomEvent('eason-badge-collection-updated', { detail: { uid } }))
        }
        window.dispatchEvent(new CustomEvent('profile-avatar-updated', {
          detail: { avatarUrl: data?.profile?.avatarUrl || form.avatarUrl },
        }))
        window.dispatchEvent(new CustomEvent('profile-updated', {
          detail: {
            nickname: data?.profile?.nickname || form.nickname,
            avatarUrl: data?.profile?.avatarUrl || form.avatarUrl,
          },
        }))
      }
      setMessage(partialBirthdayDraft
        ? '资料已保存。生日尚未完整设置，本次不会保存生日。'
        : data?.nicknameMessage || '资料已保存。')
      router.refresh()
    } catch (saveError) {
      setBirthdayConfirmation(null)
      setError(saveError instanceof TypeError ? '网络连接中断，请检查网络后重试' : saveError instanceof Error ? saveError.message : '保存失败，请稍后再试')
    } finally {
      savingRef.current = false
      if (mountedRef.current) setIsSaving(false)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savingRef.current || busy || crop || !hasChanges) return
    setFieldErrors({})
    if (bioTooLong) {
      setFieldErrors({ bio: '个人简介最多 300 字。' })
      setError('个人简介最多 300 字。')
      return
    }
    const genderChanged = form.gender !== savedForm.gender || form.customGender !== savedForm.customGender
    if (genderChanged) {
      const genderValidation = validateGenderInput(form.gender, form.customGender)
      if (genderValidation.error) {
        setFieldErrors({ [genderValidation.gender === 'CUSTOM' ? 'customGender' : 'gender']: genderValidation.error })
        setError(genderValidation.error)
        return
      }
    }
    const nicknameValidation = form.nickname !== savedForm.nickname
      ? validateNicknameValue(form.nickname)
      : null
    if (nicknameValidation?.error) {
      setFieldErrors({ nickname: nicknameValidation.error })
      setError(nicknameValidation.error)
      return
    }
    const rawPhone = phoneValue.trim()
    const normalizedPhone = rawPhone ? normalizePhoneNumber(rawPhone, phoneCountry) : null
    if (rawPhone && !normalizedPhone) {
      setFieldErrors({ phone: '手机号格式不正确' })
      setError('手机号格式不正确')
      return
    }

    const birthdayDecision = decideBirthdaySave(persistedBirthday, {
      month: form.birthMonth,
      day: form.birthDay,
    })
    if (birthdayDecision.kind === 'locked') {
      setFieldErrors({ birthday: '生日已修改过一次，无法再次自行修改生日。' })
      setError('生日已修改过一次，无法再次自行修改生日。')
      return
    }
    if (birthdayDecision.kind === 'incomplete') {
      await saveProfile(null, true)
      return
    }
    if (birthdayDecision.kind === 'confirm') {
      setBirthdayConfirmation(birthdayDecision.birthday)
      return
    }

    await saveProfile(null)
  }

  async function confirmBirthday() {
    if (!birthdayConfirmation || savingRef.current || busy) return
    await saveProfile(birthdayConfirmation)
  }

  function cancelBirthdayConfirmation() {
    if (isSaving) return
    setBirthdayConfirmation(null)
  }

  const avatarPreview = profileImageUrl(form.avatarUrl)
  const draftAvatarPreview = crop?.originalGif ? crop.url : crop && localCropPreview?.source === crop.url ? localCropPreview.url : avatarPreview
  const birthdayConfigured = isBirthdayConfigured(persistedBirthday)
  const birthdateSelfEditCount = persistedBirthday.birthdateSelfEditCount ?? 0
  const canEditBirthday = persistedBirthday.canEditBirthdate
  const birthdaySelectorFields = (
    <div className="grid gap-4 md:grid-cols-2">
      <label className="block rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
        <span className="text-sm font-black text-slate-700">月份</span>
        <select
          value={form.birthMonth ?? ''}
          onChange={(event) => updateBirthdayMonth(event.target.value ? Number(event.target.value) : null)}
          className="mt-3 w-full rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold outline-none"
        >
          <option value="">请选择月份</option>
          {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
            <option key={month} value={month}>{month}月</option>
          ))}
        </select>
        {fieldErrors.birthMonth ? <span className="mt-2 block text-xs font-black leading-5 text-rose-600">{fieldErrors.birthMonth}</span> : null}
      </label>
      <label className="block rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
        <span className="text-sm font-black text-slate-700">日期</span>
        <select
          value={form.birthDay ?? ''}
          onChange={(event) => update('birthDay', event.target.value ? Number(event.target.value) : null)}
          className="mt-3 w-full rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold outline-none"
        >
          <option value="">请选择日期</option>
          {Array.from({ length: daysForBirthdayMonth(form.birthMonth) }, (_, index) => index + 1).map((day) => (
            <option key={day} value={day}>{day}日</option>
          ))}
        </select>
        {fieldErrors.birthDay ? <span className="mt-2 block text-xs font-black leading-5 text-rose-600">{fieldErrors.birthDay}</span> : null}
      </label>
      {fieldErrors.birthday ? <p className="md:col-span-2 text-xs font-black leading-5 text-rose-600">{fieldErrors.birthday}</p> : null}
    </div>
  )

  return (
    <>
      <form onSubmit={handleSubmit} className="profile-settings-form profile-edit-form-v2">
        <div className="profile-edit-workspace">
          <aside className="profile-edit-sidebar" aria-label="个人资料即时预览">
            <div className="profile-edit-preview">
              <h3>主页预览</h3>
              <div className="profile-edit-preview-identity">
                <span className="profile-edit-preview-avatar">
                  <SafeAvatar key={draftAvatarPreview || 'initial'} src={draftAvatarPreview} uid={form.uid} name={form.nickname || '我的头像'} className="h-full w-full rounded-full" textClassName="text-2xl" />
                </span>
                <div className="profile-edit-preview-copy">
                  <strong data-profile-preview-name>{form.nickname.trim() || '未填写昵称'}</strong>
                  {typeof form.uid === 'number' ? <small>UID {form.uid}</small> : null}
                </div>
              </div>
              <p data-profile-preview-bio>{form.bio.trim() || '个人简介尚未填写。'}</p>
              <small>{dirty ? '预览含未保存内容' : '当前公开资料预览'}</small>
            </div>
            <nav className="profile-edit-section-nav" aria-label="编辑资料分区">
              {([['profile-basics', '基础资料'], ['profile-display', '留言墙显示'], ['profile-birthday', '生日纪念'], ['profile-contact', '账户验证']] as const).map(([id, label]) => (
                <button type="button" key={id} onClick={() => document.getElementById(id)?.scrollIntoView({ block: 'start' })}>{label}</button>
              ))}
            </nav>
          </aside>
          <fieldset className="profile-edit-fields" disabled={busy}>
            <legend className="sr-only">可编辑资料</legend>
        {(form.nicknameViolation || form.bioViolation) ? (
          <div className="rounded-sm border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-black leading-6 text-rose-700">
            你的资料包含违规内容，请修改后保存。
          </div>
        ) : null}

        <section id="profile-basics" className="space-y-4 rounded-none border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
          <div>
            <h3 className="text-lg font-black text-brand-950">基础资料</h3>
            <p className="mt-1 text-sm text-slate-500">头像、昵称、简介与其他个人信息。</p>
          </div>

          <label className="block">
            <span className="profile-edit-field-label"><span className="text-sm font-black text-slate-700">昵称</span><small aria-hidden="true">{form.nickname.length}/16</small></span>
            <input
              value={form.nickname}
              onChange={(event) => {
                update('nickname', event.target.value)
                const nicknameError = event.target.value === savedForm.nickname ? '' : validateNicknameValue(event.target.value).error || ''
                setFieldErrors((current) => ({ ...current, ...(nicknameError ? { nickname: nicknameError } : {}) }))
                setError(nicknameError)
              }}
              minLength={2}
              maxLength={16}
              className="mt-2 w-full rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold outline-none transition focus:border-[var(--primary)]"
              aria-label="昵称"
              aria-invalid={Boolean(fieldErrors.nickname || invalidName)}
              placeholder="请输入昵称"
            />
            {fieldErrors.nickname ? <span className="mt-2 block text-xs font-black leading-5 text-rose-600">{fieldErrors.nickname}</span> : null}
            <span className="mt-2 block text-xs font-bold leading-5 text-slate-500">
              用于个人主页展示、帖子显示、好友搜索。{nicknameChange.opportunityAvailable
                ? '本次修改成功后，30 天内无法再次修改。'
                : nicknameChange.canChange
                  ? '当前可以修改昵称。'
                  : nicknameChange.nextAllowedAt
                    ? `下次可修改：${new Date(nicknameChange.nextAllowedAt).toLocaleString('zh-CN')}`
                    : '当前暂时无法修改。'}
            </span>
          </label>
          <label className="block">
            <span className="profile-edit-field-label"><span className="text-sm font-black text-slate-700">个人简介</span><small aria-hidden="true">{form.bio.length}/300</small></span>
            <textarea
              value={form.bio}
              onChange={(event) => update('bio', event.target.value)}
              aria-label="个人简介"
              aria-invalid={Boolean(fieldErrors.bio || bioTooLong)}
              rows={4}
              maxLength={300}
              className="mt-2 w-full resize-none rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold leading-7 outline-none transition focus:border-[var(--primary)]"
              placeholder="写一点关于你的 Eason 故事"
            />
            {fieldErrors.bio ? <span className="mt-2 block text-xs font-black leading-5 text-rose-600">{fieldErrors.bio}</span> : null}
          </label>

          <div className="grid items-start gap-4 md:grid-cols-2">
            <div className="rounded-sm border border-[var(--border)] bg-[var(--surface)] p-4" data-profile-avatar-section>
              <p className="text-sm font-black text-slate-700">头像</p>
              <div className="mt-3 flex items-center gap-4">
                <span className="block h-20 w-20 shrink-0 overflow-hidden rounded-full border-2 border-slate-200 shadow">
                  <SafeAvatar src={avatarPreview} name={form.nickname} className="h-full w-full" textClassName="text-2xl" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => avatarInputRef.current?.click()} disabled={uploading !== null} className="rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2 text-sm font-black text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-60">
                      {uploading === 'avatar' ? '上传中...' : '上传头像'}
                    </button>
                    <button type="button" onClick={openDefaultAvatarPicker} disabled={uploading !== null} className="rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-black text-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-60">
                      默认头像图库
                    </button>
                  </div>
                  <p className="mt-2 text-xs font-bold leading-5 text-slate-500">自动裁剪为 512 × 512，优先 WebP，原图最大 10MB。</p>
                  <input ref={avatarInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,.gif,.heic,.heif" onChange={openAvatarCrop} className="hidden" />
                </div>
              </div>
              {avatarPickerOpen ? (
                <div className="mt-4 rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-3" role="dialog" aria-label="默认头像图库">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-black text-brand-950">默认头像图库</p>
                      <p className="mt-1 text-xs font-bold text-slate-500">头像来自网站当前启用的默认头像池。</p>
                    </div>
                    <button type="button" onClick={() => setAvatarPickerOpen(false)} className="rounded-sm border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-black text-[var(--foreground-muted)]">关闭</button>
                  </div>
                  {initialProfile.defaultAvatarOptions.length ? (
                    <>
                      <div className="mt-3 grid max-h-64 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4 md:grid-cols-6">
                        {initialProfile.defaultAvatarOptions.map((item) => {
                          const selected = pendingDefaultAvatarUrl === item.url
                          return (
                            <button
                              key={item.id}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => setPendingDefaultAvatarUrl(item.url)}
                              className={`aspect-square overflow-hidden rounded-full border-4 bg-white transition ${selected ? 'border-brand-700 ring-2 ring-brand-200' : 'border-white ring-1 ring-sky-100 hover:border-sky-200'}`}
                            >
                              <SafeAvatar src={profileImageUrl(item.url)} name="默认头像" className="h-full w-full" />
                            </button>
                          )
                        })}
                      </div>
                      <button type="button" onClick={applyDefaultAvatar} disabled={!pendingDefaultAvatarUrl} className="mt-3 min-h-10 w-full rounded-sm border border-[var(--primary)] bg-[var(--primary)] px-4 py-2 text-sm font-black text-[var(--primary-foreground)] disabled:cursor-not-allowed disabled:opacity-50">
                        使用此头像
                      </button>
                    </>
                  ) : (
                    <p className="mt-3 rounded-sm border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-sm font-bold leading-6 text-[var(--foreground-muted)]">暂无可用默认头像，请联系管理员先补充头像图库。</p>
                  )}
                </div>
              ) : null}
            </div>

            <div className="rounded-sm border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="text-sm font-black text-slate-700">个人病历背景图</p>
              <div className="mt-3">
                <ProfileBackgroundEditor
                  sourceUrl={form.backgroundUrl}
                  desktopTransform={form.backgroundDesktopTransform}
                  mobileTransform={form.backgroundMobileTransform}
                  disabled={isSaving || uploading !== null || backgroundUploading}
                  onUploadingChange={setBackgroundUploading}
                  onChange={(desktop, mobile) => {
                    setProfileForm((current) => ({
                      ...current,
                      backgroundDesktopTransform: desktop,
                      backgroundMobileTransform: mobile,
                    }))
                    setMessage('背景显示配置已更新，点击“保存资料”后生效。')
                    setError('')
                  }}
                  onUploaded={(url, desktop, mobile) => {
                    setProfileForm((current) => ({
                      ...current,
                      backgroundUrl: url,
                      backgroundDesktopTransform: desktop,
                      backgroundMobileTransform: mobile,
                    }))
                    savedImageUrlsRef.current.backgroundUrl = url
                    setMessage('背景图已上传，点击“保存资料”后保存两端显示配置。')
                    setError('')
                    router.refresh()
                  }}
                />
              </div>
            </div>
          </div>

          <fieldset className="rounded-sm border border-[var(--border)] bg-[var(--surface)] p-4">
            <legend className="px-1 text-sm font-black text-slate-700">性别</legend>
            <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="性别">
              {([
                ['MALE', '男'],
                ['FEMALE', '女'],
                ['CUSTOM', '自定义'],
                ['PRIVATE', '保密'],
              ] as const satisfies ReadonlyArray<readonly [GenderValue, string]>).map(([value, label]) => (
                <label key={value} className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-sm border px-3 py-2 text-sm font-black transition ${form.gender === value ? 'border-[var(--primary)] bg-[var(--navigation-active)] text-[var(--primary)]' : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'}`}>
                  <input
                    type="radio"
                    name="profile-gender"
                    value={value}
                    checked={form.gender === value}
                    onChange={() => update('gender', value)}
                    className="h-4 w-4 accent-sky-600"
                  />
                  {label}
                </label>
              ))}
            </div>
            {fieldErrors.gender ? <p className="mt-2 text-xs font-black leading-5 text-rose-600">{fieldErrors.gender}</p> : null}
            {form.gender === 'CUSTOM' ? (
              <label className="mt-3 block">
                <span className="text-xs font-black text-slate-500">自定义内容</span>
                <input
                  value={form.customGender}
                  onChange={(event) => update('customGender', event.target.value.replace(/[\r\n]+/gu, ' '))}
                  maxLength={CUSTOM_GENDER_MAX_LENGTH}
                  className="mt-2 w-full rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold outline-none transition focus:border-[var(--primary)]"
                  placeholder="例如：非二元、流动"
                />
                {fieldErrors.customGender ? <span className="mt-2 block text-xs font-black leading-5 text-rose-600">{fieldErrors.customGender}</span> : null}
                <span className="mt-1 block text-xs font-bold leading-5 text-slate-500">限 20 个字符，不可换行或使用 HTML 标记。</span>
              </label>
            ) : null}
          </fieldset>

          <label className="block">
            <span className="text-sm font-black text-slate-700">地区</span>
            <UserLocationPicker value={form.location} onChange={(value) => update('location', value)} />
            {fieldErrors.location ? <span className="mt-2 block text-xs font-black leading-5 text-rose-600">{fieldErrors.location}</span> : null}
            <span className="mt-2 block text-xs font-bold leading-5 text-slate-500">地区由你自行设置，与系统显示的 IP 属地无关。</span>
          </label>
          <label className="flex items-center justify-between gap-4 rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
            <span><span className="text-sm font-black text-slate-700">勋章获得动态</span><span className="mt-1 block text-xs font-bold leading-5 text-slate-500">开启后，明确设置为公开动态的稀有勋章才会出现在好友动态；个人勋章墙不受影响。</span></span>
            <input type="checkbox" checked={form.showBadgeActivity} onChange={(event) => update('showBadgeActivity', event.target.checked)} className="h-5 w-5 shrink-0 accent-sky-600" />
          </label>
          <label className="flex items-center justify-between gap-4 rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
            <span><span className="text-sm font-black text-slate-700">勋章进度提醒</span><span className="mt-1 block text-xs font-bold leading-5 text-slate-500">追踪中的勋章达到 25%、50%、75% 或 90% 时发送站内提醒；正式获得通知不受影响。</span></span>
            <input type="checkbox" checked={form.showBadgeProgressNotifications} onChange={(event) => update('showBadgeProgressNotifications', event.target.checked)} className="h-5 w-5 shrink-0 accent-sky-600" />
          </label>
        </section>

        <section id="profile-display" className="space-y-4 rounded-none border border-[var(--border)] bg-[var(--surface)] p-4">
          <div>
            <h3 className="mt-1 text-lg font-black text-brand-950">留言墙隐私</h3>
            <p className="mt-1 text-sm font-bold leading-6 text-slate-500">选择谁可以查看你的个人病历留言墙并发布留言。</p>
          </div>
          <label className="block rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
            <span className="text-sm font-black text-slate-700">留言墙可见范围</span>
            <select
              value={form.wallVisibility}
              onChange={(event) => update('wallVisibility', event.target.value as ProfileWallVisibility)}
              className="mt-3 w-full rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold outline-none"
            >
              <option value="PUBLIC">公开</option>
              <option value="FRIENDS">仅好友</option>
              <option value="CLOSED">关闭</option>
            </select>
            {fieldErrors.wallVisibility ? <span className="mt-2 block text-xs font-black leading-5 text-rose-600">{fieldErrors.wallVisibility}</span> : null}
          </label>
        </section>

        <section id="profile-birthday" className="space-y-4 rounded-none border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
          <div>
            <h3 className="mt-1 text-lg font-black text-brand-950">我的生日</h3>
            <p className="mt-1 text-sm font-bold leading-6 text-slate-500">生日仅用于「生日纪念」徽章与今日生日统计。</p>
            {birthdayConfigured ? <p className="mt-1 text-xs font-black text-slate-400">本人修改次数 {Math.min(1, Math.max(0, birthdateSelfEditCount))}/1</p> : null}
          </div>

          {birthdayConfigured && !canEditBirthday ? (
            <div className="rounded-sm border border-emerald-100 bg-emerald-50/70 p-4 text-sm font-bold leading-6 text-slate-600">
              <p className="text-xs font-black tracking-[0.14em] text-emerald-700">当前生日</p>
              <p className="mt-1 text-lg font-black text-brand-950">
                {persistedBirthday.birthMonth != null && persistedBirthday.birthDay != null ? `${persistedBirthday.birthMonth}月${persistedBirthday.birthDay}日` : '已设置'}
              </p>
              <p className="mt-1">生日已修改过一次，无法再次自行修改生日。</p>
            </div>
          ) : birthdayConfigured ? (
            <div className="space-y-4">
              <div className="rounded-sm border border-emerald-100 bg-emerald-50/70 p-4 text-sm font-bold leading-6 text-slate-600">
                <p className="text-xs font-black tracking-[0.14em] text-emerald-700">当前生日</p>
                <p className="mt-1 text-lg font-black text-brand-950">
                  {persistedBirthday.birthMonth != null && persistedBirthday.birthDay != null ? `${persistedBirthday.birthMonth}月${persistedBirthday.birthDay}日` : '已设置'}
                </p>
                <p className="mt-1">生日设置后仅可再修改一次，请确认信息正确。</p>
              </div>
              {birthdaySelectorFields}
              <div className="rounded-sm border border-amber-200 bg-amber-50 p-4 text-sm font-black leading-6 text-amber-900">
                生日仅可修改一次。此次修改成功后，将无法再次自行修改生日。
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {birthdaySelectorFields}
              <div className="rounded-sm border border-amber-200 bg-amber-50 p-4 text-sm font-black leading-6 text-amber-900">
                设置生日后仍可自行修改一次，请确认日期完整且准确。
              </div>
            </div>
          )}

          <label className="flex items-center justify-between rounded-sm border border-[var(--border)] bg-[var(--surface)] p-4">
            <span>
              <span className="text-sm font-black text-slate-700">生日公开</span>
              <span className="mt-1 block text-xs font-bold leading-5 text-slate-500">关闭「生日公开」后，不向其他用户展示生日日期，不影响生日纪念通知及相关规则。</span>
            </span>
            <input
              type="checkbox"
              checked={form.birthdayPublic}
              onChange={(event) => update('birthdayPublic', event.target.checked)}
              className="h-5 w-5 shrink-0 accent-sky-600"
            />
          </label>
        </section>

        <section id="profile-contact" className="space-y-4 rounded-none border border-[var(--border)] bg-[var(--surface)] p-4">
          <div>
            <h3 className="mt-1 text-lg font-black text-brand-950">账户安全</h3>
            <p className="mt-1 text-sm font-bold leading-6 text-slate-500">邮箱和手机号只在编辑资料中可见；修改邮箱后仍沿用现有验证规则。</p>
          </div>

          {!form.emailVerifiedAt ? (
            <p className="rounded-sm border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-black leading-6 text-amber-800">
              建议绑定并验证邮箱，提高账户安全性。未验证手机号不能用于找回密码或高风险操作验证。
            </p>
          ) : null}

          <div className="grid gap-4 md:grid-cols-2">
            <div className="block rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
              <span className="text-sm font-black text-slate-700">邮箱</span>
              <span className="mt-2 block text-sm font-black text-brand-950">{maskEmail(form.email)}</span>
              <span className={`mt-2 inline-flex rounded-sm border border-[var(--border)] px-3 py-1 text-xs font-black ${form.emailVerifiedAt ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                {form.email ? (form.emailVerifiedAt ? '已验证' : '未验证') : '未绑定'}
              </span>
              <input
                value={form.email}
                onChange={(event) => updateEmailDraft(event.target.value)}
                type="email"
                className="mt-3 w-full rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold outline-none"
                placeholder={form.email ? '更换邮箱' : '绑定邮箱'}
              />
              {form.email.trim() && !form.emailVerifiedAt ? (
                <>
                  <button
                    type="button"
                    onClick={sendEmailVerificationCode}
                    disabled={isSaving || emailSending || emailVerifying || emailCooldown > 0}
                    className="mt-3 w-full rounded-sm border border-sky-200 bg-sky-50 px-4 py-2 text-sm font-black text-sky-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {emailSending ? '发送中…' : emailCooldown > 0 ? `重新发送（${emailCooldown}s）` : emailCodeSent ? '重新发送验证码' : '发送验证码'}
                  </button>
                  {emailCodeSent ? (
                    <div className="mt-3 flex gap-2">
                      <input
                        value={emailCode}
                        onChange={(event) => setEmailCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        className="min-w-0 flex-1 rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold outline-none"
                        placeholder="6 位验证码"
                      />
                      <button
                        type="button"
                        onClick={verifyEmailCode}
                        disabled={isSaving || emailSending || emailVerifying || emailCode.length !== 6}
                        className="shrink-0 rounded-sm bg-brand-950 px-4 py-2 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {emailVerifying ? '验证中…' : '验证并绑定'}
                      </button>
                    </div>
                  ) : null}
                  {fieldErrors.code ? <span className="mt-2 block text-xs font-black leading-5 text-rose-600">{fieldErrors.code}</span> : null}
                </>
              ) : null}
              {fieldErrors.email ? <span className="mt-2 block text-xs font-black leading-5 text-rose-600">{fieldErrors.email}</span> : null}
            </div>

            <label className="block rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
              <span className="text-sm font-black text-slate-700">手机号</span>
              <span className="mt-2 block text-sm font-black text-brand-950">{maskPhone(form.phone)}</span>
              <span className="mt-2 inline-flex rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1 text-xs font-black text-[var(--foreground-muted)]">
                {form.phone ? (form.phoneVerifiedAt ? '已验证' : '未验证，仅作为已绑定登录标识') : '未绑定'}
              </span>
              <InternationalPhoneInput
                value={phoneValue}
                country={phoneCountry}
                onChange={(value) => {
                  setPhoneValue(value)
                  setFieldErrors((current) => {
                    if (!current.phone) return current
                    const next = { ...current }
                    delete next.phone
                    return next
                  })
                }}
                onCountryChange={(country) => {
                  setPhoneCountry(country)
                  setFieldErrors((current) => {
                    if (!current.phone) return current
                    const next = { ...current }
                    delete next.phone
                    return next
                  })
                }}
                disabled={isSaving || uploading !== null}
                placeholder={form.phone ? '更换手机号' : '绑定手机号'}
                containerClassName="profile-phone-input mt-3"
                countryContainerClassName="profile-phone-country"
                dropdownPlacement="top"
                inputClassName="text-sm"
              />
              {fieldErrors.phone ? <span className="mt-2 block text-xs font-black leading-5 text-rose-600">{fieldErrors.phone}</span> : null}
            </label>
          </div>
        </section>

          </fieldset>
        </div>
        <div className="profile-settings-actions profile-edit-actions">
        <div className="profile-edit-feedback" aria-live="polite">
          {message ? <p className="profile-edit-success">{message}</p> : null}
          {error ? <p className="profile-edit-error" role="alert">{error}</p> : null}
        </div>
          <span className="profile-edit-save-status" role="status">{isSaving ? '正在保存…' : dirty ? '有未保存的修改' : '没有待保存的修改'}</span>
          {onCancel ? (
            <button type="button" onClick={onCancel} disabled={isSaving || uploading !== null || backgroundUploading} className="flex-1 rounded-sm border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-black text-[var(--foreground)] transition hover:bg-[var(--surface-subtle)] disabled:cursor-not-allowed disabled:opacity-60">
              取消
            </button>
          ) : null}
          <button type="submit" disabled={busy || !hasChanges || invalidName || bioTooLong || Boolean(crop)} className="flex-1 rounded-sm border border-[var(--primary)] bg-[var(--primary)] px-5 py-3 text-sm font-black text-[var(--primary-foreground)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60">
            {isSaving ? '保存中...' : uploading || backgroundUploading ? '等待上传完成...' : '保存资料'}
          </button>
        </div>
      </form>

      {birthdayConfirmation ? (
        <div className="fixed inset-0 z-[var(--layer-dialog)] grid place-items-center bg-slate-950/55 px-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="birthday-confirm-title"
            onKeyDown={(event) => { if (event.key === 'Escape' && !isSaving) { event.stopPropagation(); cancelBirthdayConfirmation() } }}
            className="w-full max-w-md rounded-sm border border-[var(--border)] bg-[var(--surface-elevated)] p-6 shadow-none"
          >
            <h2 id="birthday-confirm-title" className="text-xl font-black text-brand-950">{birthdayConfigured ? '确认修改生日？' : '确认生日？'}</h2>
            <p className="mt-4 text-sm font-bold leading-6 text-slate-600">请确认你的生日为：</p>
            <p className="mt-1 text-2xl font-black text-brand-950">{birthdayConfirmation.month}月{birthdayConfirmation.day}日</p>
            <p className="mt-3 text-sm font-bold leading-6 text-slate-500">{birthdayConfigured ? '生日仅可修改一次。此次修改成功后，将无法再次自行修改生日。' : '生日设置后仅可再修改一次，请确认信息正确。'}</p>
            {birthdayConfigured ? <p className="mt-2 text-sm font-bold leading-6 text-slate-500">生日或星座勋章会根据新的生日重新计算。</p> : null}
            <div className="mt-6 flex gap-3">
              <button type="button" onClick={cancelBirthdayConfirmation} disabled={isSaving} className="flex-1 rounded-sm border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-black text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-60">
                取消
              </button>
              <button type="button" onClick={() => void confirmBirthday()} disabled={isSaving} className="flex-1 rounded-sm border border-[var(--primary)] bg-[var(--primary)] px-5 py-3 text-sm font-black text-[var(--primary-foreground)] disabled:cursor-not-allowed disabled:opacity-60">
                {isSaving ? '保存中...' : birthdayConfigured ? '确认修改' : '确认并保存'}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {crop ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 px-4">
          <section role="dialog" aria-modal="true" aria-labelledby="profile-avatar-crop-title" className="profile-avatar-crop w-full max-w-md rounded-sm p-5 shadow-none" onKeyDown={(event) => { if (event.key === 'Escape' && !uploading) { event.stopPropagation(); resetCrop() } }}>
            <h3 id="profile-avatar-crop-title" className="text-xl font-black text-brand-950">调整头像</h3>
            <p className="mt-1 text-sm font-bold text-slate-500">{crop.originalGif ? 'GIF 原样上传，头像区域居中显示，暂不支持动态裁剪。' : '拖动图片调整位置，使用滑块缩放。'}</p>
            <div
              className="profile-edit-crop-stage relative mx-auto mt-4 touch-none overflow-hidden rounded-full bg-sky-50"
              onPointerDown={onCropPointerDown}
              onPointerMove={onCropPointerMove}
              onPointerUp={onCropPointerUp}
              onPointerCancel={onCropPointerUp}
            >
              {/* A local Blob preview needs no image optimizer. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={crop.url}
                alt="头像裁剪"
                className="absolute max-w-none select-none"
                onLoad={(event) => { const image = event.currentTarget; if(image.naturalHeight) setCropAspect(image.naturalWidth / image.naturalHeight) }}
                style={{
                  width: `${100 * Math.max(1, cropAspect) * crop.scale}%`,
                  height: `${100 * Math.max(1, 1 / cropAspect) * crop.scale}%`,
                  left: `${50 + crop.x / 512 * 100}%`, top: `${50 + crop.y / 512 * 100}%`,
                  transform: 'translate(-50%,-50%)',
                }}
                draggable={false}
              />
              <div className="pointer-events-none absolute inset-0 rounded-full ring-4 ring-white/80" />
            </div>
            {!crop.originalGif ? <label className="mt-5 block">
              <span className="profile-edit-field-label"><span className="text-sm font-black text-slate-700">缩放</span><small>{Math.round(crop.scale * 100)}%</small></span>
              <input
                type="range"
                min="1"
                max="3"
                step="0.01"
                value={crop.scale}
                onChange={(event) => setCrop({ ...crop, scale: Number(event.target.value) })}
                className="mt-2 w-full"
              />
            </label> : null}
            <div className="profile-edit-crop-preview"><span className="profile-edit-crop-avatar"><SafeAvatar key={draftAvatarPreview || 'crop'} src={draftAvatarPreview} uid={form.uid} name="裁剪后头像和当前头像框" className="h-full w-full rounded-full" /></span><small>裁剪预览 · 确认上传后立即更新头像</small></div>
            {error ? <p className="profile-edit-error" role="alert">{error}</p> : null}
            {uploading ? <p className="profile-edit-uploading" role="status">正在上传头像，稍等片刻…</p> : null}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" disabled={Boolean(uploading)} className="profile-edit-pick-again" onClick={() => { if (avatarInputRef.current) { avatarInputRef.current.value = ''; avatarInputRef.current.click() } }}>重新选择</button>
              <button type="button" disabled={Boolean(uploading)} onClick={resetCrop} className="rounded-sm border border-[var(--border)] bg-[var(--surface)] px-5 py-2 text-sm font-black text-[var(--foreground)]">取消</button>
              <button type="button" onClick={confirmAvatarUpload} disabled={uploading === 'avatar'} className="rounded-sm border border-[var(--primary)] bg-[var(--primary)] px-5 py-2 text-sm font-black text-[var(--primary-foreground)] disabled:opacity-60">
                {uploading === 'avatar' ? '上传中...' : '确认并上传'}
              </button>
            </div>
          </section>
        </div>
      ) : null}

    </>
  )
}
