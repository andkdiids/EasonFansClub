'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { ContentImageUploader, type ContentImageUploaderHandle } from '@/components/ContentImageUploader'
import { LivePhotoSurface } from '@/components/live-photo/LivePhotoSurface'
import { RichTextEditor } from '@/components/posts/RichTextEditor'
import { PostTopicPicker } from '@/components/posts/PostTopicPicker'
import { MAX_CONTENT_IMAGES } from '@/lib/content-images'
import { FORUM_DISCOVERY_SESSION_PREFIX, notifyForumDiscoveryFeedChanged } from '@/lib/forum-discovery-session'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { validateRichPostContent, type RichTextContent } from '@/lib/rich-text'

export type ExistingMedia = { id: string; url: string; broken: boolean; livePhotoId?: string | null }
export type EditableBoard = { id: string; name: string; slug: string }
export type ExistingTopic = { id: string; name: string }

function removePendingPostFromDiscoverySessions(postId: string) {
  try {
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index)
      if (!key?.startsWith(FORUM_DISCOVERY_SESSION_PREFIX)) continue
      const raw = window.sessionStorage.getItem(key)
      if (!raw) continue
      const session = JSON.parse(raw) as { posts?: Array<{ id?: string }>; [key: string]: unknown }
      if (!Array.isArray(session.posts)) continue
      const posts = session.posts.filter((post) => post?.id !== postId)
      if (posts.length === session.posts.length) continue
      window.sessionStorage.setItem(key, JSON.stringify({ ...session, posts }))
    }
  } catch {
    // The server-side moderation filter remains authoritative when storage is unavailable.
  }
}

export function PostEditForm({
  postId,
  detailHref,
  initialTitle,
  initialContent,
  initialRichContent,
  initialBoardId,
  initialVisibility = 'PUBLIC',
  boards,
  initialMedia,
  initialTopics,
}: Readonly<{
  postId: string
  detailHref: string
  initialTitle: string
  initialContent: string
  initialRichContent?: unknown | null
  initialBoardId: string
  initialVisibility?: 'PUBLIC' | 'PRIVATE'
  boards: EditableBoard[]
  initialMedia: ExistingMedia[]
  initialTopics: ExistingTopic[]
}>) {
  const router = useRouter()
  const imagesUploaderRef = useRef<ContentImageUploaderHandle>(null)
  const [title, setTitle] = useState(initialTitle)
  const [content, setContent] = useState(initialContent)
  const [richContent, setRichContent] = useState<RichTextContent | null>(() => {
    const result = validateRichPostContent(initialRichContent)
    return result.valid ? result.value : null
  })
  const [boardId, setBoardId] = useState(initialBoardId)
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>(initialVisibility)
  const [media, setMedia] = useState(initialMedia.map((item) => ({ ...item, removed: false })))
  const [addImageUrls, setAddImageUrls] = useState<string[]>([])
  const [topicNames, setTopicNames] = useState(initialTopics.map((topic) => topic.name))
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [imagesUploading, setImagesUploading] = useState(false)

  const keptCount = media.filter((item) => !item.removed).length
  const totalImages = keptCount + addImageUrls.length
  const canAddMore = totalImages < MAX_CONTENT_IMAGES

  function toggleRemove(id: string) {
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

  function removeAdded(index: number) {
    setAddImageUrls((prev) => prev.filter((_, i) => i !== index))
  }

  function addPastedImagesToAttachments(files: File[]) {
    if (imagesUploaderRef.current) {
      imagesUploaderRef.current.addFiles(files)
      return
    }
    setError(`最多只能添加 ${MAX_CONTENT_IMAGES} 张图片。`)
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (imagesUploading) {
      setError('图片仍在处理中，请等待上传完成后再保存。')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const keepMediaIds = media.filter((item) => !item.removed).map((item) => item.id)
      const basePayload = { title, content, richContent, boardId, visibility, keepMediaIds, addImageUrls }
      const requestBody = topicNames.length || initialTopics.length
        ? JSON.stringify({ ...basePayload, topicNames })
        : JSON.stringify({ title, content, richContent, boardId, visibility, keepMediaIds, addImageUrls })
      const response = await fetch(`/api/posts/${postId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data?.message || '保存失败，请稍后重试')
      }
      if (data?.moderationStatus === 'PENDING') removePendingPostFromDiscoverySessions(postId)
      // 帖子改分区后，旧分区/新分区/全部列表的 feed 快照必须立即失效：
      // 服务端已把单一真实字段 boardId 更新为新分区（动态查询恒读库），真正残留
      // 旧帖的是客户端 sessionStorage 会话快照；在此统一广播并清理，避免返回旧
      // 分区列表时仍显示这篇帖子。
      if (boardId !== initialBoardId) {
        const slugOf = (id: string) => boards.find((board) => board.id === id)?.slug ?? null
        notifyForumDiscoveryFeedChanged({
          postId,
          boardFrom: slugOf(initialBoardId),
          boardTo: slugOf(boardId),
        })
      }
      // Replace the editor entry so browser/system back returns to the
      // original plaza source instead of reopening the editor.
      router.replace(detailHref)
      router.refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5 rounded-2xl border border-sky-100 bg-white/85 p-7 shadow-sm">
      <h1 className="text-2xl font-black text-brand-950">编辑帖子</h1>
      {error ? <p className="rounded-lg bg-red-50 px-4 py-3 text-sm font-black text-red-600">{error}</p> : null}

      <label className="block">
        <span className="text-sm font-black text-slate-700">标题</span>
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          className="mt-2 w-full rounded-lg border border-sky-100 px-4 py-2"
          placeholder="请输入帖子标题"
        />
      </label>

      <label className="block">
        <span className="text-sm font-black text-slate-700">分类 / 分区</span>
        <select value={boardId} onChange={(event) => setBoardId(event.target.value)} className="mt-2 w-full rounded-lg border border-sky-100 px-4 py-2">
          {boards.map((board) => <option key={board.id} value={board.id}>{board.name}</option>)}
        </select>
      </label>

      <fieldset className="space-y-2 border border-sky-100 p-4">
        <legend className="px-1 text-sm font-black text-slate-700">可见范围</legend>
        <label className="mr-5 inline-flex items-center gap-2 text-sm font-bold text-slate-700">
          <input type="radio" name="edit-visibility" value="PUBLIC" checked={visibility === 'PUBLIC'} onChange={() => setVisibility('PUBLIC')} />
          公开可见
        </label>
        <label className="inline-flex items-center gap-2 text-sm font-bold text-slate-700">
          <input type="radio" name="edit-visibility" value="PRIVATE" checked={visibility === 'PRIVATE'} onChange={() => setVisibility('PRIVATE')} />
          仅自己可见
        </label>
        <span className="block text-xs font-bold text-slate-400">恢复公开后，普通用户帖子会重新进入审核；仅自己可见不会从广场、搜索和他人主页泄露。</span>
      </fieldset>

      <div className="block">
        <span className="text-sm font-black text-slate-700">正文</span>
        <div className="mt-2">
          <RichTextEditor
            initialContent={initialContent}
            initialRichContent={initialRichContent}
            onChange={(nextRichContent, plainText) => {
              setRichContent(nextRichContent)
              setContent(plainText)
            }}
            pasteImagesToAttachments
            onPasteImagesToAttachments={addPastedImagesToAttachments}
          />
        </div>
      </div>

      <PostTopicPicker value={topicNames} onChange={setTopicNames} error={error && error.includes('话题') ? error : undefined} />

      <section className="space-y-3">
        <span className="text-sm font-black text-slate-700">图片（{totalImages}/{MAX_CONTENT_IMAGES}）</span>

        {media.length ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {media.map((item) => (
              <div
                key={item.id}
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
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={publicImageVariantUrl(item.url, 'thumb-md') || item.url} alt="帖子图片" className="h-28 w-full object-cover" loading="lazy" />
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

        {addImageUrls.length ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {addImageUrls.map((url, index) => (
              <div key={url} className="relative overflow-hidden rounded-xl border border-brand-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={publicImageVariantUrl(url, 'thumb-md') || url} alt="新上传图片" className="h-28 w-full object-cover" loading="lazy" />
                <button
                  type="button"
                  onClick={() => removeAdded(index)}
                  className="absolute right-1 top-1 rounded-full bg-slate-950/80 px-2 py-1 text-xs font-black text-white"
                >
                  删除
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {canAddMore ? (
          <ContentImageUploader
            ref={imagesUploaderRef}
            value={addImageUrls}
            onChange={setAddImageUrls}
            existingCount={keptCount}
            onBusyChange={setImagesUploading}
          />
        ) : (
          <p className="text-sm font-bold text-slate-500">已达到图片数量上限，删除部分图片后可继续上传。</p>
        )}
      </section>

      <div className="flex items-center justify-between gap-3 border-t border-sky-100 pt-5">
        <Link
          href={detailHref}
          className="rounded-lg border border-slate-200 px-5 py-3 text-sm font-black text-slate-600 transition hover:bg-slate-50"
        >
          取消
        </Link>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-brand-700 px-6 py-3 text-sm font-black text-white disabled:opacity-60"
        >
          {submitting ? '保存中...' : '保存修改'}
        </button>
      </div>
    </form>
  )
}
