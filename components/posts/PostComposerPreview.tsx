'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DiscoveryCover } from '@/components/ForumDiscoveryCard'
import { SafeAvatar } from '@/components/SafeAvatar'
import { PostMediaCarousel, type PostMediaCarouselItem } from '@/components/PostMediaCarousel'
import { RichPostContent } from '@/components/posts/RichPostContent'
import { ComposerModal, composerSubmit } from '@/components/posts/PostComposerHeader'
import type { ComposerLocalPreviewAsset } from '@/components/ContentImageUploader'
import { composerMediaPositions } from '@/lib/composer-media-order'
import { contentImageSrc, splitContentImages } from '@/lib/content-images'
import { livePhotoIdFromMarker } from '@/lib/live-photo-markers'
import type { PostDraftPayload } from '@/lib/post-draft'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { hasEmbeddedTextCoverMedia } from '@/lib/text-post-artistic-cover'
import { useIsDesktopMediaQuery } from '@/lib/use-desktop-media-query'

export type ComposerPreviewAuthor = { uid?: number; nickname: string; avatarUrl?: string | null }

function PhoneFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [target, setTarget] = useState<HTMLElement | null>(null)
  function prepare() {
    const doc = frame.current?.contentDocument
    if (!doc || doc.head.dataset.ready) return
    doc.head.dataset.ready = 'true'
    doc.documentElement.className = document.documentElement.className
    const theme = document.documentElement.dataset.theme
    if (theme) doc.documentElement.dataset.theme = theme
    doc.body.className = document.body.className
    doc.body.style.margin = '0'
    doc.body.style.minWidth = '0'
    const base = doc.createElement('base')
    base.href = window.location.origin + '/'
    doc.head.append(base)
    for (const original of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')) {
      if (new URL(original.href).origin !== window.location.origin) continue
      const link = doc.createElement('link')
      link.rel = 'stylesheet'
      link.href = original.href
      doc.head.append(link)
    }
    const root = doc.getElementById('composer-preview-frame')
    if (root) setTarget(root)
  }

  return <div className="flex min-h-0 flex-1 justify-center overflow-hidden bg-[var(--surface-subtle)] p-2">
    <iframe ref={frame} title="390px 手机布局" sandbox="allow-same-origin" onLoad={prepare}
      srcDoc={'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="composer-preview-frame"></div></body></html>'}
      className="h-full min-h-0 w-full max-w-[390px] border-0 bg-[var(--background)]" />
    {target ? createPortal(children, target) : null}
  </div>
}

type PreviewMedia = PostMediaCarouselItem & { mediaType: 'IMAGE' | 'LIVE_PHOTO' | 'VIDEO' }

function PreviewPost({ payload, id, author, localMedia, view }: {
  payload: PostDraftPayload; id: string; author: ComposerPreviewAuthor;
  localMedia: ComposerLocalPreviewAsset[]; view: 'detail' | 'cover';
}) {
  const media = payload.imageUrls.map<PreviewMedia>((url, index) => {
    const liveId = livePhotoIdFromMarker(url)
    return { id: 'uploaded-' + index, url: contentImageSrc(url),
      mediaType: liveId ? 'LIVE_PHOTO' : 'IMAGE',
      videoUrl: liveId ? '/api/media/live-photo/' + liveId + '/video' : undefined }
  })
  for (const id of payload.videoAssetIds ?? []) {
    media.push({ id, url: '/api/media/post-video/' + id + '/cover', videoUrl: '/api/media/post-video/' + id + '/video', mediaType: 'VIDEO' })
  }
  if (payload.mediaOrder) {
    const positions = composerMediaPositions(payload.mediaOrder)
    const ordered = [...media]
    positions.images.forEach((position, index) => { media[position] = ordered[index] })
    positions.videos.forEach((position, index) => { media[position] = ordered[payload.imageUrls.length + index] })
  }
  const pending = localMedia.filter(item => Boolean(item.url))
  const items: PreviewMedia[] = [...media, ...pending.map<PreviewMedia>(item => ({ id: item.id, url: item.url, mediaType: 'IMAGE' }))]
  const inlineMedia = splitContentImages(payload.content).images
  const first = items[0]
  const firstSource = (inlineMedia[0] ? contentImageSrc(inlineMedia[0]) : null) || first?.url || payload.pendingSticker?.url
  const hasArtisticCover = !firstSource && !items.length && !inlineMedia.length && !payload.pendingSticker &&
    !hasEmbeddedTextCoverMedia(payload.content, payload.richContent)
  const draftTitle = payload.title.trim() || '未填写标题'
  const nickname = author.nickname || '当前用户'
  const preventNavigation = (event: React.MouseEvent) => {
    if ((event.target as Element | null)?.closest?.('a[href]')) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  if (view === 'cover') return <div onClickCapture={preventNavigation} className="mx-auto w-full max-w-[360px] p-4">
    <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
      <DiscoveryCover post={{ id, title: draftTitle, publishedAt: null, isArtisticTextCover: hasArtisticCover,
        cover: firstSource ? { url: firstSource, width: null, height: null, mediaType: first?.mediaType,
          videoUrl: first?.videoUrl ?? null } : null }}
        priority />
      <p className="px-3 pt-2 font-bold">{draftTitle}</p>
      <div className="flex items-center gap-2 px-3 pb-3 pt-1 text-sm">
        <span className="grid size-6 place-items-center"><SafeAvatar src={author.avatarUrl} name={nickname} uid={author.uid} showFrame /></span>{nickname}
      </div>
    </div>
    {pending.length ? <p className="mt-3 text-xs text-[var(--foreground-muted)]">含本机暂存图片。发布会检查上传结果。</p> : null}
  </div>
  return <main onClickCapture={preventNavigation}
    className="forum-discovery-detail-shell site-page-main flat-page mx-auto max-w-7xl space-y-6 px-5 py-8">
    <div className="flex items-center gap-3 px-4 pt-1">
      <span className="post-detail-author-avatar"><SafeAvatar src={author.avatarUrl} uid={author.uid} name={nickname} className="post-detail-author-avatar-image h-full w-full" showFrame /></span>
      <span className="font-bold">{nickname}</span>
    </div>
    <article className="post-detail-article border border-sky-100 bg-white/85 p-7">
      {payload.title.trim() ? <h1 className="post-detail-title text-4xl font-black leading-tight text-brand-950">{payload.title}</h1> : null}
      {items.length ? <PostMediaCarousel items={items} autoPlayLivePhoto={false} /> : null}
      {pending.length ? <ul className="space-y-1 pt-2 text-xs text-[var(--foreground-muted)]">
        {pending.map((item, index) => <li key={item.id}>第 {media.length + index + 1} 个附件：{item.status === 'failed' ? '上传失败' : '尚未上传完成'}{item.live ? '（实况）' : ''}</li>)}
      </ul> : null}
      <RichPostContent richContent={payload.richContent} fallbackContent={payload.content}
        className="mt-8 text-lg leading-9 text-slate-700 post-detail-body"
        enableSongPlayback={false} scopeKey={id} topics={payload.topicNames.map((name, index) => ({ id: 'preview-' + index, name }))} />
      {payload.pendingSticker ? <div className="post-detail-sticker mt-6">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={publicImageVariantUrl(payload.pendingSticker.url, 'thumb-md') || payload.pendingSticker.url}
          alt={payload.pendingSticker.name || '表情'} className="h-auto max-h-72 w-auto max-w-full rounded-xl bg-white object-contain" />
      </div> : null}
      {payload.topicNames.length ? <nav aria-label="帖子话题" className="mt-4 flex flex-wrap gap-3 text-sm font-black">
        {payload.topicNames.map(name => <span key={name} className="text-brand-700 underline underline-offset-2">#{name}</span>)}
      </nav> : null}
    </article>
  </main>
}

export function PostComposerPreview({ payload, postId, author, localMedia, onClose, onPublish, publishDisabled = false }: {
  payload: PostDraftPayload; postId: string; author: ComposerPreviewAuthor; localMedia: ComposerLocalPreviewAsset[];
  onClose: () => void; onPublish: () => void; publishDisabled?: boolean;
}) {
  const isDesktop = useIsDesktopMediaQuery()
  const [showPhone, setShowPhone] = useState(false)
  const [view, setView] = useState<'detail' | 'cover'>('detail')
  const shell = useRef<HTMLDivElement>(null)
  useEffect(() => { shell.current?.scrollTo(0, 0) }, [view, showPhone])
  const content = useMemo(() => <PreviewPost payload={payload} id={postId} author={author} localMedia={localMedia} view={view} />,
    [payload, postId, author, localMedia, view])
  const modeClass = 'rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm font-semibold aria-pressed:bg-[var(--navigation-active)]'
  return <ComposerModal name="post-preview" title="帖子预览" className="post-composer-preview-dialog" onClose={onClose}>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-1 pb-2">
      <p className="text-xs text-[var(--foreground-muted)]">尚未发布</p>
      <div className="flex flex-wrap gap-1.5" aria-label="预览内容">
        <button type="button" className={modeClass} aria-pressed={view === 'detail'} onClick={() => setView('detail')}>帖子详情</button>
        <button type="button" className={modeClass} aria-pressed={view === 'cover'} onClick={() => setView('cover')}>列表封面</button>
      </div>
      {isDesktop ? <div className="flex flex-wrap gap-1.5" aria-label="预览设备">
        <button type="button" className={modeClass} aria-pressed={!showPhone} onClick={() => setShowPhone(false)}>桌面端</button>
        <button type="button" className={modeClass} aria-pressed={showPhone} onClick={() => setShowPhone(true)}>移动端</button>
      </div> : null}
    </div>
    {isDesktop && showPhone ? <PhoneFrame>{content}</PhoneFrame>
      : <div ref={shell} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[var(--background)]">{content}</div>}
    <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-2">
      <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm font-semibold">返回编辑</button>
      <button type="button" onClick={onPublish} disabled={publishDisabled} className={composerSubmit}>发布</button>
    </div>
  </ComposerModal>
}
