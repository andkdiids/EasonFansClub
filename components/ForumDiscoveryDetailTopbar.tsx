'use client'

import { useRouter } from 'next/navigation'
import { canGoBackToPostSource, preparePostSourceReplacement } from '@/lib/post-return-visit'
import { useState, type ReactNode } from 'react'
import type { ShareCardData } from '@/lib/share-card'
import { PostManagementMenu } from '@/components/PostActions'
import { ShareButton } from '@/components/share/ShareButton'

export type PostDetailAuthorBarManagement = Readonly<{
  postId: string
  isPinned: boolean
  isFeatured: boolean
  initialIsProfilePinned?: boolean
  initialVisibility?: 'PUBLIC' | 'PRIVATE'
  canManage: boolean
  canProfilePin?: boolean
  canDelete: boolean
  canEdit: boolean
  returnTo?: string | null
  redirectTo?: string
}>

export type PostDetailAuthorBarShare = Readonly<{
  title: string
  text: string
  data: ShareCardData
}>

/**
 * Immersive post-detail header: back, the author identity, and one paper-plane
 * entry that owns sharing plus every action the viewer may perform.
 *
 * The site-wide navigation and the old separate back/share bars are hidden for
 * this page in `app/globals.css`, so this header is the only chrome above the
 * article. It stays sticky so those actions remain reachable while reading.
 */
export function ForumDiscoveryDetailTopbar({
  author,
  share = null,
  management = null,
  backHref,
  fallbackHref = '/forum',
}: Readonly<{
  author?: ReactNode
  share?: PostDetailAuthorBarShare | null
  management?: PostDetailAuthorBarManagement | null
  backHref?: string
  fallbackHref?: string
}>) {
  const router = useRouter()
  const [shareOpen, setShareOpen] = useState(false)

  function goBack() {
    if (canGoBackToPostSource()) router.back()
    else {
      const capturedSource = preparePostSourceReplacement()
      if (capturedSource) router.replace(capturedSource, { scroll: false })
      else router.replace(backHref || fallbackHref)
    }
  }

  return (
    <header className="forum-discovery-detail-topbar post-detail-author-bar">
      <button type="button" onClick={goBack} className="forum-discovery-detail-back" aria-label="返回上一页">‹</button>
      <div className="post-detail-author-identity">{author}</div>
      {share || management ? (
        <div className="post-detail-author-actions">
          <PostManagementMenu
            postId={management?.postId ?? ''}
            initialIsPinned={management?.isPinned ?? false}
            initialIsFeatured={management?.isFeatured ?? false}
            initialIsProfilePinned={management?.initialIsProfilePinned ?? false}
            initialVisibility={management?.initialVisibility ?? 'PUBLIC'}
            canManage={management?.canManage ?? false}
            canProfilePin={management?.canProfilePin ?? false}
            canDelete={management?.canDelete ?? false}
            canEdit={management?.canEdit ?? false}
            returnTo={management?.returnTo ?? null}
            redirectTo={management?.redirectTo ?? '/forum'}
            trigger="paper-plane"
            leadingItem={share ? { label: '分享帖子', onSelect: () => setShareOpen(true) } : null}
          />
        </div>
      ) : null}
      {share ? (
        // The sheet itself is portalled by ShareButton, so the sticky header
        // can neither clip it nor let the bottom action bar cover it.
        <ShareButton
          data={share.data}
          linkTitle={share.title}
          linkText={share.text}
          hideTrigger
          open={shareOpen}
          onOpenChange={setShareOpen}
          ariaLabel="分享帖子"
        />
      ) : null}
    </header>
  )
}
