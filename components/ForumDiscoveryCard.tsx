'use client'

import { AccountMediaImage } from '@/components/WebAccountMedia'
import { PostMediaCoverImage } from '@/components/PostMediaCoverImage'
import { ForumVideoHoldPreview } from '@/components/posts/ForumVideoHoldPreview'
import { formatWebPostVideoDuration, postVideoSourcesFromCover } from '@/lib/web-post-video-references'

import Link from 'next/link'
import { memo, useState, type SyntheticEvent } from 'react'
import { LikeButton } from '@/components/PostActions'
import { ArtisticTextPostCover } from '@/components/ArtisticTextPostCover'
import { getForumDiscoveryCoverFit, getForumDiscoveryCoverRatio, type ForumDiscoveryPost } from '@/lib/forum-discovery'
import { postDetailHref } from '@/lib/post-navigation'
import { UserDisplayName } from '@/components/UserDisplayName'
import { PostProfileAvatar } from '@/components/PostProfileAvatar'
import { formatPostExpiry, isPostExpired } from '@/lib/post-lifecycle'
import { activityDateLabel } from '@/lib/activity'
import { LivePhotoSurface } from '@/components/live-photo/LivePhotoSurface'

// Size-less legacy posts settle once at decode. Warm navigation reuses the
// measurement without changing the URL, requesting another image, or reflowing again.
const legacyCoverRatios = new Map<string, number>()
const LEGACY_COVER_RATIO_LIMIT = 240

export function DiscoveryCover({ post, priority, onOpen, natural = false, enableHoldPreview = false }: Readonly<{ post: Pick<ForumDiscoveryPost, 'id' | 'title' | 'publishedAt' | 'cover' | 'isArtisticTextCover'>; priority: boolean; onOpen?: () => void; natural?: boolean; enableHoldPreview?: boolean }>) {
  const [fit, setFit] = useState<'cover' | 'contain'>(getForumDiscoveryCoverFit(post.cover?.width, post.cover?.height))
  const [failed, setFailed] = useState(false)
  const cover = post.cover
  const [decoded, setDecoded] = useState<{ url: string; ratio: number } | null>(null)
  const hasSize = Boolean(cover?.width && cover.height && cover.width > 0 && cover.height > 0)
  const cached = cover && (decoded?.url === cover.url ? decoded.ratio : legacyCoverRatios.get(cover.url))
  const coverStyle = natural ? { aspectRatio: (hasSize ? undefined : cached) ?? getForumDiscoveryCoverRatio(cover?.width, cover?.height) } : undefined
  function measureCover(event: SyntheticEvent<HTMLImageElement>) {
    const image = event.currentTarget
    if (!natural) {
      setFit(getForumDiscoveryCoverFit(image.naturalWidth, image.naturalHeight))
      return
    }
    if (!cover || hasSize || cached || !image.naturalWidth || !image.naturalHeight) return
    const ratio = getForumDiscoveryCoverRatio(image.naturalWidth, image.naturalHeight)
    legacyCoverRatios.set(cover.url, ratio)
    if (legacyCoverRatios.size > LEGACY_COVER_RATIO_LIMIT) {
      const oldest = legacyCoverRatios.keys().next().value
      if (oldest) legacyCoverRatios.delete(oldest)
    }
    setDecoded({ url: cover.url, ratio })
  }
  const coverFit = natural ? 'cover' : fit

  if (!cover && post.isArtisticTextCover) {
    return <ArtisticTextPostCover postId={post.id} title={post.title} publishedAt={post.publishedAt} priority={priority} />
  }

  if (!cover || failed) {
    return (
      <div className="forum-discovery-cover forum-discovery-text-cover" aria-label="文字封面">
        <span className={`forum-discovery-text-cover-title forum-discovery-text-cover-title-${post.title.length > 34 ? 'small' : post.title.length > 18 ? 'medium' : 'large'}`}>
          {post.title}
        </span>
      </div>
    )
  }

  if (cover.mediaType === 'LIVE_PHOTO' && cover.videoUrl) {
    return (
      <div className="forum-discovery-cover" style={coverStyle}>
        <LivePhotoSurface
          coverUrl={cover.url}
          videoUrl={cover.videoUrl}
          alt="帖子实况照片封面"
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
          imageClassName={`forum-discovery-cover-image is-${coverFit}`}
          onOpen={onOpen}
          onError={() => setFailed(true)}
        />
      </div>
    )
  }

  const webVideo = postVideoSourcesFromCover(cover.url)
  const duration = webVideo ? formatWebPostVideoDuration(cover.durationMs) : null
  const preview = (
    <>
      <PostMediaCoverImage
        candidates={[cover.url, ...(cover.candidates ?? [])]}
        fallback={null}
        alt=""
        className={`forum-discovery-cover-image is-${coverFit}`}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        onLoad={measureCover}
        onExhausted={() => setFailed(true)}
      />
      {((natural && cover.mediaType === 'VIDEO') || webVideo) ? <span className="xiaochenshu-video-marker" aria-label="视频">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.75 12 8 6 12.25z" fill="currentColor" /></svg>
      </span> : null}
      {duration && <span className="xiaochenshu-video-duration" aria-label={'视频时长 ' + duration}>{duration}</span>}
    </>
  )
  return enableHoldPreview && webVideo
    ? <ForumVideoHoldPreview source={webVideo.source} className="forum-discovery-cover" style={coverStyle} fit={coverFit}>{preview}</ForumVideoHoldPreview>
    : <div className="forum-discovery-cover" style={coverStyle}>{preview}</div>
}

export const ForumDiscoveryCard = memo(function ForumDiscoveryCard({ post, priority = false, returnTo = null, onOpen }: Readonly<{
  post: ForumDiscoveryPost
  priority?: boolean
  returnTo?: string | null
  onOpen: (postId: string) => void
}>) {
  return (
    <article className="forum-discovery-card" data-post-return-anchor data-post-id={post.id}>
      <Link href={postDetailHref(post.id, returnTo)} className="forum-discovery-card-link" onClick={(event) => { if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return; event.preventDefault(); onOpen(post.id) }}>
        <DiscoveryCover post={post} priority={priority} natural enableHoldPreview onOpen={() => onOpen(post.id)} />
        <div className="forum-discovery-card-body">
          <div className="forum-discovery-card-badges" aria-label="帖子标签">
            {post.isPinned ? <span>置顶</span> : null}
            {post.activityPinned ? <span>活动置顶</span> : null}
            {post.activity?.type === 'TOPIC_ACTIVITY' ? <span>话题活动</span> : null}
            {post.isFeatured ? <span>精华</span> : null}
            {post.board.name ? <span>{post.board.name}</span> : null}
            {post.expiresAt && !isPostExpired(post.expiresAt) ? <span>限时 · {formatPostExpiry(post.expiresAt)}</span> : null}
          </div>
          <h2>{post.title}</h2>
          {post.activity?.type === 'TOPIC_ACTIVITY' ? <div className="mt-1 space-y-0.5 text-[10px] font-bold text-[var(--foreground-muted)]" aria-label="话题活动信息">
            {post.activity.endsAt ? <p>截止 {activityDateLabel(post.activity.endsAt)}</p> : null}
            <p>奖励：{[post.activity.rewardPoints ? `${post.activity.rewardPoints} 挂号费` : null, post.activity.rewardBadgeCount ? `${post.activity.rewardBadgeCount} 枚勋章` : null].filter(Boolean).join(' · ') || '参与讨论'}</p>
          </div> : null}
        </div>
      </Link>
      <div className="forum-discovery-card-meta">
        <div className="forum-discovery-author">
          <PostProfileAvatar identity={{id:post.author.id,uid:post.author.uid,name:post.author.displayName,avatarUrl:post.author.avatarUrl}} className="forum-discovery-avatar">
            {post.author.avatarUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <AccountMediaImage src={post.author.avatarUrl} alt="" loading="lazy" />
            ) : post.author.displayName.slice(0, 1)}
          </PostProfileAvatar>
          <span title={post.author.displayName}><UserDisplayName name={post.author.displayName} uid={post.author.uid} postProfileCard={{id:post.author.id,uid:post.author.uid,name:post.author.displayName,avatarUrl:post.author.avatarUrl}} badges={post.author.equippedBadges} badge={post.author.equippedBadge} compact maxDisplay={4} /></span>
        </div>
        <LikeButton
          postId={post.id}
          initialLiked={post.likedByMe}
          initialCount={post.likeCount}
          refreshOnSuccess={false}
          className="forum-discovery-like-button"
        />
      </div>
    </article>
  )
})
