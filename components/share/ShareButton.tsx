'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { shareContent } from '@/lib/share'
import { canonicalShareUrl, createShareCardFilename, isTrustedShareCardHttpsUrl, shareCardApiPath, shareCardQrPayload, SHARE_CARD_MIME_TYPE, SHARE_CARD_WIDTH, type ShareCardData } from '@/lib/share-card'
import { generateShareCardImage, readGuardedVideoShareCardImage, type GeneratedShareCardImage } from '@/lib/share-card-image'
import { guardedVideoShareCardPath } from '@/lib/guarded-share-card-preview'
import { ShareCardPreview } from './ShareCardPreview'
import { PostShareSheet } from './PostShareSheet'
import { ShareMethodDialog } from './ShareMethodDialog'

type ShareCardApiResponse = Readonly<{
  url?: unknown
  width?: unknown
  height?: unknown
  mimeType?: unknown
  hash?: unknown
}>

class ShareCardNotShareableError extends Error {}
class ShareCardVideoCoverError extends Error {}

async function requestServerShareCard(data: ShareCardData): Promise<GeneratedShareCardImage | null> {
  const endpoint = shareCardApiPath(data)
  if (!endpoint) return null
  const response = await fetch(endpoint, { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
  if (response.status === 403 || response.status === 404) throw new ShareCardNotShareableError()
  if (!response.ok) {
    const failure = await response.json().catch(() => null) as {code?: string} | null
    if (failure?.code === 'VIDEO_SHARE_COVER_UNAVAILABLE') throw new ShareCardVideoCoverError('视频封面暂不可用，请重试。')
    throw new Error(`SHARE_CARD_API_${response.status}`)
  }
  const result = await response.json() as ShareCardApiResponse
  if (typeof result.url !== 'string' || !isTrustedShareCardHttpsUrl(result.url)) throw new Error('SHARE_CARD_API_URL_INVALID')
  if (result.mimeType !== SHARE_CARD_MIME_TYPE || result.width !== SHARE_CARD_WIDTH || typeof result.height !== 'number' || !Number.isSafeInteger(result.height) || result.height <= 0) throw new Error('SHARE_CARD_API_DIMENSIONS_INVALID')
  // Raw img requests cannot carry the authenticated document's account-view
  // assertion. Only an exact guarded video-card URL uses the fenced fetch.
  if (new URL(result.url).searchParams.has('video-card')) {
    try {
      const path = guardedVideoShareCardPath(result.url, data.type === 'post' ? data.contentId : undefined, result.hash)
      if (!path) throw new Error('VIDEO_SHARE_CARD_URL_INVALID')
      return await readGuardedVideoShareCardImage(path, data, result.height)
    } catch {
      // Do not fall back to a poster without the selected video cover.
      throw new ShareCardVideoCoverError('视频分享卡片暂时无法加载，请重试。')
    }
  }
  return {
    source: 'remote',
    blob: null,
    previewSrc: result.url,
    fileName: createShareCardFilename(data.title),
    width: SHARE_CARD_WIDTH,
    height: result.height,
    qrUrl: shareCardQrPayload(data.url),
  }
}

async function recordContentShare(contentId: string) {
  try {
    const rewardResponse = await fetch('/api/growth/actions/share', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contentId }),
    })
    const rewardData = await rewardResponse.json().catch(() => ({})) as { awardedAmount?: unknown }
    return rewardResponse.ok && Number.isSafeInteger(rewardData.awardedAmount) && Number(rewardData.awardedAmount) > 0
      ? Number(rewardData.awardedAmount)
      : 0
  } catch {
    // A successful share should not be turned into a failed share by a
    // best-effort reward refresh; the server remains idempotent.
    return 0
  }
}

async function copyText(value: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value)
    return
  }
  const textarea = document.createElement('textarea')
  textarea.value = value
  textarea.setAttribute('readonly', 'true')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  textarea.remove()
  if (!copied) throw new Error('COPY_FAILED')
}

export function ShareButton({ data, linkTitle, linkText, label = '分享', triggerClassName = '', messageClassName = '', ariaLabel, canSaveCard = data.canGenerateCard !== false, hideTrigger = false, open: controlledOpen, onOpenChange }: Readonly<{
  data: ShareCardData
  linkTitle?: string
  linkText?: string | null
  label?: string
  triggerClassName?: string
  messageClassName?: string
  ariaLabel?: string
  canSaveCard?: boolean
  /** Detail page: the paper-plane menu is the trigger, this only hosts the sheet. */
  hideTrigger?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
}>) {
  const [internalOpen, setInternalOpen] = useState(false)
  const methodOpen = controlledOpen ?? internalOpen
  const setMethodOpen = useCallback((next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }, [controlledOpen, onOpenChange])
  const [previewOpen, setPreviewOpen] = useState(false)
  const [cardStatus, setCardStatus] = useState<'generating' | 'ready' | 'error'>('generating')
  const [cardImage, setCardImage] = useState<GeneratedShareCardImage | null>(null)
  const [cardError, setCardError] = useState('')
  const [message, setMessage] = useState('')
  const generationId = useRef(0)
  const messageTimer = useRef<number | null>(null)

  const clearMessageTimer = useCallback(() => {
    if (messageTimer.current !== null) window.clearTimeout(messageTimer.current)
    messageTimer.current = null
  }, [])

  const announce = useCallback((value: string) => {
    clearMessageTimer()
    setMessage(value)
    messageTimer.current = window.setTimeout(() => setMessage(''), 2400)
  }, [clearMessageTimer])

  useEffect(() => () => {
    generationId.current += 1
    clearMessageTimer()
  }, [clearMessageTimer])

  function closePreview() {
    generationId.current += 1
    setPreviewOpen(false)
    setCardStatus('generating')
    setCardError('')
    setCardImage(null)
  }

  async function generateCard() {
    const currentGeneration = ++generationId.current
    setMethodOpen(false)
    setPreviewOpen(true)
    setCardStatus('generating')
    setCardError('')
    setCardImage(null)
    await new Promise<void>((resolve) => {
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(() => resolve())
      else window.setTimeout(resolve, 0)
    })
    try {
      let image: GeneratedShareCardImage | null = null
      try {
        image = await requestServerShareCard(data)
      } catch (error) {
        if (error instanceof ShareCardNotShareableError) {
          if (currentGeneration !== generationId.current) return
          setCardError('此内容暂不能生成公开分享卡片。')
          setCardStatus('error')
          return
        }
        if (error instanceof ShareCardVideoCoverError) throw error
        const values = [data.image, ...(data.imageCandidates || []).map(candidate => candidate.url)]
        if (data.type === 'post' && values.some(url => url && /(?:^|ecfc\.fans)\/api\/media\/post-video\/[a-f0-9-]{36}\/cover$/.test(url))) {
          throw new ShareCardVideoCoverError('视频封面暂不可用，请重试。')
        }
        // A temporary API/renderer/COS failure is intentionally handled by the
        // existing local renderer. The server remains the normal path.
      }
      if (!image) image = await generateShareCardImage(data)
      if (currentGeneration !== generationId.current) {
        return
      }
      setCardImage(image)
      setCardStatus('ready')
    } catch (error) {
      if (currentGeneration !== generationId.current) return
      setCardError(error instanceof Error ? error.message : '请稍后重试。')
      setCardStatus('error')
    }
  }

  async function shareLink() {
    setMethodOpen(false)
    try {
      // Existing post/activity/other content keeps the established current-page
      // link behavior. Material cards are also rendered in list views, so their
      // link must point to the material's stable detail URL.
      const sharePayload = data.type === 'material'
        ? {
            title: (linkTitle || data.title).trim(),
            text: linkText ?? data.description,
            url: canonicalShareUrl(data.url),
          }
        : {
            title: (linkTitle || data.title).trim(),
            text: linkText ?? data.description,
            url: window.location.href,
          }
      const result = await shareContent(sharePayload)
      const awardedAmount = await recordContentShare(data.contentId || data.url)
      const suffix = awardedAmount > 0 ? `，+${awardedAmount}挂号费` : ''
      announce(`${result === 'shared' ? '已打开分享面板' : '标题和链接已复制'}${suffix}`)
    } catch {
      announce('分享已取消')
    }
  }

  async function copyPostLink() {
    if (data.type !== 'post' && data.type !== 'material') return
    try {
      await copyText(canonicalShareUrl(data.url))
      setMethodOpen(false)
      const awardedAmount = await recordContentShare(data.contentId || data.url)
      const suffix = awardedAmount > 0 ? `，+${awardedAmount}挂号费` : ''
      announce(`链接已复制${suffix}`)
    } catch {
      announce('链接复制失败，请稍后重试')
    }
  }

  function onPostShareSuccess(displayName: string) {
    setMethodOpen(false)
    announce(`已分享给 ${displayName}`)
  }

  async function recordCardShare() {
    const awardedAmount = await recordContentShare(data.contentId || data.url)
    const suffix = awardedAmount > 0 ? `，+${awardedAmount}挂号费` : ''
    announce(`分享卡片已保存${suffix}`)
  }

  return (
    <span className="share-button-root">
      {hideTrigger ? null : (
        <button
          type="button"
          onClick={() => setMethodOpen(true)}
          className={triggerClassName}
          aria-label={ariaLabel || label}
          aria-haspopup="dialog"
          aria-expanded={methodOpen || previewOpen}
        >
          {label}
        </button>
      )}
      {message ? <span className={messageClassName || 'share-button-message'} role="status">{message}</span> : null}
      {data.type === 'post' ? (
        <PostShareSheet
          open={methodOpen}
          data={data}
          canSaveCard={canSaveCard}
          onClose={() => setMethodOpen(false)}
          onCreateCard={() => { void generateCard() }}
          onCopyLink={() => { void copyPostLink() }}
          onShareSuccess={onPostShareSuccess}
        />
      ) : data.type === 'material' ? (
        <PostShareSheet
          open={methodOpen}
          data={data}
          canSaveCard={canSaveCard}
          onClose={() => setMethodOpen(false)}
          onCreateCard={() => { void generateCard() }}
          onCopyLink={() => { void copyPostLink() }}
          onShareSuccess={onPostShareSuccess}
        />
      ) : (
        <ShareMethodDialog open={methodOpen} canSaveCard={canSaveCard} onClose={() => setMethodOpen(false)} onSaveCard={() => { void generateCard() }} onShareLink={() => { void shareLink() }} />
      )}
      {previewOpen ? <ShareCardPreview data={data} status={cardStatus} image={cardImage} error={cardError} onClose={closePreview} onRetry={() => { void generateCard() }} onImageError={() => { setCardImage(null); setCardError('分享卡片暂时无法加载，请重新生成。'); setCardStatus('error') }} onShareSuccess={() => { void recordCardShare() }} /> : null}
    </span>
  )
}
