'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { AdminPostActions, DeletePostButton, FavoriteButton, LikeButton } from '@/components/PostActions'
import { SafeAvatar } from '@/components/SafeAvatar'
import { PostProfileAvatar } from '@/components/PostProfileAvatar'
import { formatDate } from '@/lib/format'
import { profileImageUrl } from '@/lib/images'
import { formatUid } from '@/lib/uid'
import { UserDisplayName } from '@/components/UserDisplayName'
import type { EquippedBadgeView } from '@/lib/badge-types'
import { postDetailHref } from '@/lib/post-navigation'

type PostItem = {
  id: string
  title: string
  ipRegion?: string | null
  likeCount: number
  favoriteCount?: number
  replyCount: number
  viewCount: number
  isPinned: boolean
  isFeatured: boolean
  createdAt: Date | string
  updatedAt?: Date | string
  likedByMe?: boolean
  author: {
    id?: string
    uid?: number
    nickname: string
    avatarUrl?: string | null
    level: number
    equippedBadges?: EquippedBadgeView[]
    equippedBadge?: EquippedBadgeView | null
    profile?: { displayName: string | null; avatarUrl: string | null } | null
  }
  board: { name: string; slug: string }
  favorites?: Array<{ id: string }>
}

export function PostList({
  posts,
  canManage = false,
  currentUserId,
  emptyText = '暂时还没有帖子。',
  onBoardSelect,
  onPostOpen,
  returnTo = null,
  responsiveColumns = false,
  total,
}: Readonly<{ posts: PostItem[]; canManage?: boolean; currentUserId?: string; emptyText?: string; onBoardSelect?: (slug: string) => void; onPostOpen?: () => void; returnTo?: string | null; responsiveColumns?: boolean; total?: number }>) {
  const [visiblePosts, setVisiblePosts] = useState(posts)

  useEffect(() => setVisiblePosts(posts), [posts])

  if (visiblePosts.length === 0) {
    return (
      <div className="flat-empty-state">
        {emptyText}
      </div>
    )
  }

  return (
    <div className="post-list-flat" data-responsive-columns={responsiveColumns ? 'true' : 'false'}>
      <p aria-live="polite" className="post-list-count">
        共 {total ?? visiblePosts.length} 篇帖子
      </p>
      {visiblePosts.map((post) => {
        const authorName = post.author.nickname || 'E院用户'
        const authorAvatar = profileImageUrl(post.author.profile?.avatarUrl || post.author.avatarUrl)
        const isArchivedAuthor = post.author.uid === 0
        const canDelete = canManage || Boolean(currentUserId && post.author.id === currentUserId)
        return (
          <article key={post.id} data-post-id={post.id} className="post-list-item relative min-w-0">
            <Link href={postDetailHref(post.id, returnTo)} aria-label={`查看帖子：${post.title}`} onClick={onPostOpen} className="absolute inset-0 z-20 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500" />
            <div className="post-list-tags relative z-30 flex w-fit flex-wrap items-center gap-2">
              {post.isPinned ? <span className="rounded bg-red-50 px-2 py-1 text-xs font-black text-red-600">置顶</span> : null}
              {post.isFeatured ? <span className="rounded bg-amber-50 px-2 py-1 text-xs font-black text-amber-700">精华</span> : null}
              <Link href={`/forum?board=${encodeURIComponent(post.board.slug)}`} onClick={(event) => { event.stopPropagation(); if (onBoardSelect) { event.preventDefault(); onBoardSelect(post.board.slug) } }} className="rounded bg-sky-50 px-2 py-1 text-xs font-black text-brand-700">
                {post.board.name}
              </Link>
            </div>
            <h2 className="post-list-title pointer-events-none relative z-10 line-clamp-2">{post.title}</h2>
            <footer className="post-list-footer relative z-30 flex flex-wrap items-center gap-3">
              {post.author.uid !== undefined && !isArchivedAuthor ? (
                <span className="flex items-center gap-2 text-brand-950">
                  <PostProfileAvatar identity={post.author.id?{id:post.author.id,uid:post.author.uid,name:authorName,avatarUrl:authorAvatar}:undefined} className="avatar-frame-fit-slot shrink-0 grid h-7 w-7 place-items-center overflow-hidden rounded-full bg-brand-950 text-white">
                    <SafeAvatar src={authorAvatar} name={authorName} uid={post.author.uid} frameOutset={4} scene="feed" />
                  </PostProfileAvatar>
                  <span><UserDisplayName name={authorName} uid={post.author.uid} postProfileCard={post.author.id?{id:post.author.id,uid:post.author.uid,name:authorName,avatarUrl:authorAvatar}:undefined} badges={post.author.equippedBadges} badge={post.author.equippedBadge} compact /> · UID {formatUid(post.author.uid)} · Lv.{post.author.level}</span>
                </span>
              ) : post.author.uid !== undefined ? (
                <span className="flex items-center gap-2 text-brand-950">
                  <span className="grid h-7 w-7 place-items-center overflow-hidden rounded-full bg-slate-900 text-white">
                    {post.author.uid === 0 ? 'E' : formatUid(post.author.uid).slice(0, 1)}
                  </span>
                  <UserDisplayName name={authorName} uid={post.author.uid} badges={post.author.equippedBadges} badge={post.author.equippedBadge} compact />
                </span>
              ) : null}
              <span>{formatDate(post.createdAt instanceof Date ? post.createdAt : new Date(post.createdAt))}</span>
              <span>浏览 {post.viewCount}</span>
              <span>回复 {post.replyCount}</span>
              <LikeButton postId={post.id} initialLiked={Boolean(post.likedByMe)} initialCount={post.likeCount} />
              {post.favoriteCount !== undefined ? <FavoriteButton postId={post.id} initialFavorited={Boolean(post.favorites?.length)} initialCount={post.favoriteCount} /> : null}
            </footer>
            {canManage ? (
              <div className="relative z-30 mt-4 border-t border-sky-100 pt-4">
                <AdminPostActions
                  postId={post.id}
                  isPinned={post.isPinned}
                  isFeatured={post.isFeatured}
                  onDeleted={() => setVisiblePosts((current) => current.filter((item) => item.id !== post.id))}
                />
              </div>
            ) : canDelete ? (
              <div className="relative z-30 mt-4 border-t border-sky-100 pt-4">
                <DeletePostButton
                  postId={post.id}
                  onDeleted={() => setVisiblePosts((current) => current.filter((item) => item.id !== post.id))}
                />
              </div>
            ) : null}
          </article>
        )
      })}
    </div>
  )
}
