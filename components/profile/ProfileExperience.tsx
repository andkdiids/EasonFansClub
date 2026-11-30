'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ProfileBackgroundImage } from '@/components/ProfileBackgroundImage'
import { ProfileWall } from '@/components/ProfileWall'
import { PublicUserModules } from '@/components/PublicUserModules'
import { SafeAvatar } from '@/components/SafeAvatar'
import { UserDisplayName } from '@/components/UserDisplayName'
import { FriendProfileActions } from '@/components/FriendProfileActions'
import { ProfileBackgroundLikeControl } from '@/components/ProfileBackgroundLikeControl'
import { postDetailHref } from '@/lib/post-navigation'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { formatUid } from '@/lib/uid'
import type { EquippedBadgeView } from '@/lib/badge-types'
import type { ProfileBackgroundTransform } from '@/lib/profile-background'
import type { ProfileRecordPreference } from '@/lib/profile-record-sections'
import type { UserPrivacySettings } from '@/lib/user-privacy'
import type { PublicProfileModuleKey } from '@/lib/user-privacy-types'
import type { GrowthSummary } from '@/lib/growth'
import type { ProfileBackgroundLikeSummary } from '@/lib/profile-background-likes'

export type ProfileTabKey = 'works' | 'collection' | 'wall'
export type WorksTabKey = 'posts' | 'salon' | 'music'
export type CollectionTabKey = 'badges' | 'achievements' | 'albums' | 'favorites'

export type ProfileExperienceProfile = {
  id: string
  uid: number
  displayName: string
  bio: string
  avatarUrl: string | null
  backgroundUrl: string | null
  backgroundDesktopTransform?: ProfileBackgroundTransform | null
  backgroundMobileTransform?: ProfileBackgroundTransform | null
  locationLabel: string | null
  ipRegion: string | null
  genderLabel?: string | null
  createdAt: Date
  followingCount: number
  followersCount: number
  wallVisibility: 'PUBLIC' | 'FRIENDS' | 'CLOSED'
  publicLiveCount: number
  equippedBadges?: EquippedBadgeView[]
  equippedBadge: EquippedBadgeView | null
  privacy: UserPrivacySettings
  recordPreferences?: readonly ProfileRecordPreference[]
}

export type ProfileExperienceRelationship = {
  isSelf: boolean
  isFriend: boolean
  isBlocked: boolean
  isFollowed: boolean
  hasViewer: boolean
  friendStatus: 'NONE' | 'PENDING' | 'FRIEND' | 'RECEIVED'
  initialRemark: string | null
}

type PostGroup = { id: string; name: string; sortOrder?: number }
type PostCard = {
  id: string
  title: string
  content: string
  createdAt: string
  isProfilePinned: boolean
  mediaCount: number
  hasLivePhoto: boolean
  media: Array<{ id: string; type: string; coverUrl: string }>
}
type PostPage = { items: PostCard[]; pagination?: { page: number; totalPages: number; total: number }; groups?: PostGroup[] }

const TABS: Array<{ key: ProfileTabKey; label: string }> = [
  { key: 'works', label: '作品' },
  { key: 'collection', label: '收藏馆' },
  { key: 'wall', label: '留言墙' },
]

const WORKS_TABS: Array<{ key: WorksTabKey; label: string }> = [
  { key: 'posts', label: '帖子' },
  { key: 'salon', label: '沙龙' },
  { key: 'music', label: '贝多芬与我' },
]

const COLLECTION_TABS: Array<{ key: CollectionTabKey; label: string; module: PublicProfileModuleKey }> = [
  { key: 'badges', label: '勋章', module: 'badges' },
  { key: 'achievements', label: '成就', module: 'achievements' },
  { key: 'albums', label: '专辑', module: 'albums' },
  { key: 'favorites', label: '收藏', module: 'favorites' },
]

/** 与 App 一致：作品封面固定 3:4 的竖向画幅。 */
const COVER_RATIO = '3 / 4'

function formatAdmission(createdAt: Date) {
  const dateFmt = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
  const keyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
  const parts = Object.fromEntries(dateFmt.formatToParts(createdAt).map((part) => [part.type, part.value]))
  const today = keyFmt.format(new Date())
  const admission = keyFmt.format(createdAt)
  const days = Math.max(1, Math.floor((Date.parse(`${today}T00:00:00+08:00`) - Date.parse(`${admission}T00:00:00+08:00`)) / 86_400_000) + 1)
  return { date: `${parts.year}/${parts.month}/${parts.day}`, days }
}

function roleLabel(isSelf: boolean) {
  return isSelf ? '我的主页' : '个人主页'
}

export function ProfileExperience({
  profile,
  growth,
  relationship,
  initialTab,
  initialWorksTab = 'posts',
  initialCollectionTab = 'badges',
  initialPostsPage = 1,
  initialGroupId = '',
  wallFocusId,
  backgroundLikeSummary,
  initialBackgroundLikeListOpen = false,
  remarkEditor,
  canEditProfile,
}: {
  profile: ProfileExperienceProfile
  growth: GrowthSummary
  relationship: ProfileExperienceRelationship
  initialTab?: ProfileTabKey
  initialWorksTab?: WorksTabKey
  initialCollectionTab?: CollectionTabKey
  initialPostsPage?: number
  initialGroupId?: string
  wallFocusId?: string
  backgroundLikeSummary: ProfileBackgroundLikeSummary
  initialBackgroundLikeListOpen?: boolean
  remarkEditor?: ReactNode
  canEditProfile: boolean
}) {
  const { isSelf, isFriend, isBlocked, hasViewer, friendStatus } = relationship
  const admission = formatAdmission(profile.createdAt)
  const [tab, setTab] = useState<ProfileTabKey>(initialTab || 'works')
  const [worksTab, setWorksTab] = useState<WorksTabKey>(initialWorksTab)
  const [collectionTab, setCollectionTab] = useState<CollectionTabKey>(initialCollectionTab)
  const [visited, setVisited] = useState<ProfileTabKey[]>([initialTab || 'works'])
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false)
  const [avatarPreviewOpen, setAvatarPreviewOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [wallAutoFocus, setWallAutoFocus] = useState(Boolean(wallFocusId))
  const rootRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const scrollMemory = useRef<Record<string, number>>({})
  const tabRef = useRef<ProfileTabKey>(tab)
  tabRef.current = tab

  // 留言墙可见性 = wallVisibility（PUBLIC/FRIENDS/CLOSED）+ 打卡消息隐私开关；
  // 服务端在 /api/profile-wall 上有同样的门控，这里只决定是否先渲染关闭态。
  const canViewWall = isSelf
    || (profile.wallVisibility === 'PUBLIC' && profile.privacy.showCheckInMessages !== false)
    || (profile.wallVisibility === 'FRIENDS' && isFriend && !isBlocked && profile.privacy.showCheckInMessages !== false)
  const publicAvatar = publicImageVariantUrl(profile.avatarUrl, 'avatar-md') || profile.avatarUrl
  const publicCover = publicImageVariantUrl(profile.backgroundUrl, 'large') || profile.backgroundUrl
  const joined = `${admission.date} 入院 · ${admission.days} 天`

  const selectTab = useCallback((next: ProfileTabKey, options: { scroll?: boolean } = {}) => {
    if (next === tabRef.current) return
    scrollMemory.current[tabRef.current] = window.scrollY
    setTab(next)
    setVisited((current) => (current.includes(next) ? current : [...current, next]))
    try {
      const url = new URL(window.location.href)
      if (next === 'works') url.searchParams.delete('tab')
      else url.searchParams.set('tab', next)
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    } catch { /* 历史记录不可写时不影响切换 */ }
    if (options.scroll === false) return
    window.requestAnimationFrame(() => {
      const remembered = scrollMemory.current[next]
      const barTop = tabsRef.current?.getBoundingClientRect().top ?? 0
      const headerOffset = (tabsRef.current?.offsetTop ?? 0) - 8
      if (remembered !== undefined && barTop < 80) window.scrollTo({ top: remembered, behavior: 'auto' })
      else if (barTop < 80) window.scrollTo({ top: Math.max(0, headerOffset), behavior: 'auto' })
    })
  }, [])

  const goWallAndCompose = useCallback(() => {
    setWallAutoFocus(true)
    selectTab('wall')
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        document.querySelector<HTMLElement>('[data-profile-wall-compose]')?.click()
        document.querySelector<HTMLTextAreaElement>('[data-profile-wall-compose]')?.scrollIntoView({ block: 'center' })
      }, 80)
    })
  }, [selectTab])

  // 横滑切换：只在明确横向且超过阈值时吞掉手势，纵向滚动完全不受影响。
  useEffect(() => {
    const node = pagerRef.current
    if (!node || typeof window === 'undefined') return undefined
    let tracking = false
    let locked: 'h' | 'v' | null = null
    let startX = 0
    let startY = 0
    let deltaX = 0
    const reset = () => {
      tracking = false
      locked = null
      deltaX = 0
      node.style.removeProperty('--profile-drag')
      node.removeAttribute('data-dragging')
    }
    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return reset()
      const target = event.target as HTMLElement | null
      // 轮播、勋章墙、图片预览、输入框等自身横向交互优先。
      if (target?.closest('[data-no-swipe],input,textarea,select,[contenteditable="true"],dialog')) return reset()
      tracking = true
      locked = null
      deltaX = 0
      startX = event.touches[0].clientX
      startY = event.touches[0].clientY
    }
    const onMove = (event: TouchEvent) => {
      if (!tracking || event.touches.length !== 1) return
      const dx = event.touches[0].clientX - startX
      const dy = event.touches[0].clientY - startY
      if (!locked) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
        // 方向锁：横向明显大于纵向才归为横滑，斜向/纵向一律交给页面滚动。
        locked = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'h' : 'v'
      }
      if (locked !== 'h') return
      if (Math.sign(dx) !== Math.sign(deltaX) && deltaX !== 0) {
        // 中途反向：重新以当前点为起点，避免累计出错误方向。
        startX = event.touches[0].clientX
        deltaX = 0
        return
      }
      deltaX = dx
      const atEdge = (dx > 0 && tabRef.current === TABS[0].key) || (dx < 0 && tabRef.current === TABS[TABS.length - 1].key)
      const applied = Math.max(-96, Math.min(96, dx * (atEdge ? 0.25 : 0.55)))
      node.style.setProperty('--profile-drag', `${applied}px`)
      node.setAttribute('data-dragging', 'true')
      if (event.cancelable) event.preventDefault()
    }
    const onEnd = () => {
      if (locked === 'h') {
        const index = TABS.findIndex((item) => item.key === tabRef.current)
        if (deltaX <= -60 && index < TABS.length - 1) selectTab(TABS[index + 1].key)
        else if (deltaX >= 60 && index > 0) selectTab(TABS[index - 1].key)
      }
      reset()
    }
    node.addEventListener('touchstart', onStart, { passive: true })
    node.addEventListener('touchmove', onMove, { passive: false })
    node.addEventListener('touchend', onEnd)
    node.addEventListener('touchcancel', onEnd)
    return () => {
      node.removeEventListener('touchstart', onStart)
      node.removeEventListener('touchmove', onMove)
      node.removeEventListener('touchend', onEnd)
      node.removeEventListener('touchcancel', onEnd)
    }
  }, [selectTab])

  useEffect(() => {
    if (!avatarMenuOpen && !moreOpen) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setAvatarMenuOpen(false)
      setMoreOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [avatarMenuOpen, moreOpen])

  const openEditor = useCallback((section?: 'avatar') => {
    setAvatarMenuOpen(false)
    if (canEditProfile) {
      window.dispatchEvent(new CustomEvent('ecfc-open-profile-editor', { detail: { section } }))
      return
    }
    window.location.assign('/profile?edit=1')
  }, [canEditProfile])

  const onAvatarClick = () => {
    if (isSelf) setAvatarMenuOpen(true)
    else if (publicAvatar) setAvatarPreviewOpen(true)
  }

  const tabIndex = TABS.findIndex((item) => item.key === tab)
  const collectionModule = COLLECTION_TABS.find((item) => item.key === collectionTab)?.module || 'badges'

  return (
    <div className="profile-v2" ref={rootRef} data-own-profile={isSelf ? 'true' : 'false'}>
      <div className="profile-v2-topbar">
        <Link href="/forum" className="profile-v2-topbar-button" aria-label="返回" scroll={false}>‹</Link>
        <span className="profile-v2-topbar-title">{roleLabel(isSelf)}</span>
        <div className="profile-v2-topbar-actions">
          <button type="button" className="profile-v2-topbar-button" aria-label="更多操作" aria-expanded={moreOpen} onClick={() => setMoreOpen((value) => !value)}>···</button>
        </div>
      </div>

      <header className={`profile-v2-cover${publicCover ? '' : ' is-default'}`}>
        {publicCover ? (
          <ProfileBackgroundImage
            sourceUrl={publicCover}
            desktopTransform={profile.backgroundDesktopTransform}
            mobileTransform={profile.backgroundMobileTransform}
          />
        ) : null}
        <div className="profile-v2-cover-shade" aria-hidden />
        {publicCover && backgroundLikeSummary ? (
          <div className="profile-v2-cover-like">
            <ProfileBackgroundLikeControl
              profileOwnerId={profile.id}
              isSelf={isSelf}
              hasViewer={hasViewer}
              canInteract={!isBlocked}
              initialSummary={backgroundLikeSummary}
              initialListOpen={initialBackgroundLikeListOpen}
            />
          </div>
        ) : null}

        <div className="profile-v2-identity">
          <button
            type="button"
            className="profile-v2-avatar"
            onClick={onAvatarClick}
            aria-label={isSelf ? '头像操作' : '查看头像'}
            aria-haspopup={isSelf ? 'menu' : 'dialog'}
          >
            <SafeAvatar src={publicAvatar} name={profile.displayName} uid={profile.uid} className="profile-v2-avatar-image" />
          </button>

          <div className="profile-v2-name-row">
            <h1 className="profile-v2-name">
              <UserDisplayName name={profile.displayName} uid={profile.uid} badges={profile.equippedBadges} badge={profile.equippedBadge} maxDisplay={7} showBadgeName={false} badgeInteraction={isSelf ? 'static' : 'interactive'} compact />
            </h1>
          </div>

          <div className="profile-v2-meta">
            <span className="profile-v2-uid">UID {formatUid(profile.uid)}</span>
            <span className="profile-v2-level">{growth.levelName}</span>
            {profile.genderLabel ? <span className="profile-v2-meta-item" data-profile-gender>性别 {profile.genderLabel}</span> : null}
            {profile.locationLabel ? <span className="profile-v2-meta-item" data-profile-region>{profile.locationLabel}</span> : null}
            {profile.ipRegion ? <span className="profile-v2-meta-item" data-profile-ip>IP {profile.ipRegion}</span> : null}
            <span className="profile-v2-meta-item">{joined}</span>
          </div>

          <div className="profile-v2-stats">
            <Link className="profile-v2-stat" href={`/user/${formatUid(profile.uid)}/connections?tab=following`}>
              <strong>{profile.followingCount}</strong><span>关注</span>
            </Link>
            <Link className="profile-v2-stat" href={`/user/${formatUid(profile.uid)}/connections?tab=followers`}>
              <strong>{profile.followersCount}</strong><span>粉丝</span>
            </Link>
          </div>

          {profile.bio.trim() ? <p className="profile-v2-bio">{profile.bio}</p> : null}

          <div className="profile-v2-growth">
            <div className="profile-v2-growth-label">
              <span>成长经验</span>
              <span>{growth.experience} / {growth.nextRequiredExp ?? growth.experience} EXP</span>
            </div>
            <div className="profile-v2-growth-track">
              <i style={{ width: `${Math.max(0, Math.min(100, growth.progressPercent))}%` }} />
            </div>
          </div>

          {/* 自己的主页不再显示独立「编辑资料」按钮：入口在头像菜单与右上角更多菜单。 */}
          {!isSelf ? (
          <div className="profile-v2-actions">
            <FriendProfileActions
                targetUserId={profile.id}
                targetUid={profile.uid}
                publicLiveCount={profile.publicLiveCount}
                hasViewer={hasViewer}
                initialIsFriend={isFriend}
                initialIsBlocked={isBlocked}
                initialIsFollowed={relationship.isFollowed}
                friendStatus={friendStatus}
                onMessageWall={goWallAndCompose}
              />
          </div>
          ) : null}
          {remarkEditor && isFriend && !isBlocked ? <div className="profile-v2-remark">{remarkEditor}</div> : null}
        </div>
      </header>

      <div className="profile-v2-tabs" ref={tabsRef} role="tablist" aria-label="个人主页板块">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={`profile-v2-tab${tab === item.key ? ' is-active' : ''}`}
            onClick={() => selectTab(item.key)}
          >
            {item.label}
          </button>
        ))}
        <span className="profile-v2-tabs-indicator" style={{ transform: `translateX(${tabIndex * 100}%)` }} aria-hidden />
      </div>

      <div
        className="profile-v2-pager"
        ref={pagerRef}
        style={{ ['--profile-panel-index' as string]: String(tabIndex) }}
      >
        {visited.includes('works') ? (
          <section className="profile-v2-panel" data-panel="works" hidden={tab !== 'works'} aria-hidden={tab !== 'works'}>
            <div className="profile-v2-subtabs" role="tablist" aria-label="作品分类">
              {WORKS_TABS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={worksTab === item.key}
                  className={`profile-v2-subtab${worksTab === item.key ? ' is-active' : ''}`}
                  onClick={() => setWorksTab(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {worksTab === 'posts' ? (
              <PostsGrid uid={formatUid(profile.uid)} isSelf={isSelf} initialPage={initialPostsPage} initialGroupId={initialGroupId} />
            ) : worksTab === 'salon' ? (
              <div data-no-swipe>
                <PublicUserModules uid={formatUid(profile.uid)} isSelf={isSelf} visibleModules={['salon']} initialModule="salon" hideTabBar />
              </div>
            ) : (
              <MusicWorks uid={formatUid(profile.uid)} />
            )}
          </section>
        ) : null}

        {visited.includes('collection') ? (
          <section className="profile-v2-panel" data-panel="collection" hidden={tab !== 'collection'} aria-hidden={tab !== 'collection'}>
            <div className="profile-v2-subtabs" role="tablist" aria-label="收藏馆分类">
              {COLLECTION_TABS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={collectionTab === item.key}
                  className={`profile-v2-subtab${collectionTab === item.key ? ' is-active' : ''}`}
                  onClick={() => setCollectionTab(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div data-no-swipe>
              <PublicUserModules
                key={collectionTab}
                uid={formatUid(profile.uid)}
                isSelf={isSelf}
                visibleModules={[collectionModule]}
                initialModule={COLLECTION_TABS.find((item) => item.key === collectionTab)!.module}
                hideTabBar
              />
            </div>
          </section>
        ) : null}

        {/* 留言墙保留旧锚点 id：好友操作条与外部链接仍可通过 #profile-wall 定位。 */}
        {visited.includes('wall') ? (
          <section id="profile-wall" className="profile-v2-panel min-w-0 scroll-mt-24" data-panel="wall" hidden={tab !== 'wall'} aria-hidden={tab !== 'wall'}>
            {canViewWall ? (
              <ProfileWall receiverUid={profile.uid} isOwner={isSelf} focusId={wallFocusId} compact focusComposer={wallAutoFocus} />
            ) : (
              <p className="profile-v2-wall-closed">
                {profile.wallVisibility === 'FRIENDS' ? '该成员的留言墙仅对好友展示。' : '该成员暂未开放留言墙展示。'}
              </p>
            )}
          </section>
        ) : null}
      </div>

      {avatarMenuOpen ? (
        <AvatarActionSheet
          isSelf={isSelf}
          canChangeAvatar={canEditProfile}
          onClose={() => setAvatarMenuOpen(false)}
          onEdit={() => openEditor()}
          onChangeAvatar={() => openEditor('avatar')}
        />
      ) : null}

      {avatarPreviewOpen && publicAvatar ? (
        <div className="profile-v2-preview" role="dialog" aria-modal="true" aria-label="头像预览" onClick={() => setAvatarPreviewOpen(false)}>
          <img src={publicAvatar} alt={profile.displayName} />
          <button type="button" onClick={() => setAvatarPreviewOpen(false)} aria-label="关闭头像预览">×</button>
        </div>
      ) : null}

      {moreOpen ? (
        <MoreMenu
          isSelf={isSelf}
          hasViewer={hasViewer}
          uid={formatUid(profile.uid)}
          onClose={() => setMoreOpen(false)}
          onCompose={goWallAndCompose}
        />
      ) : null}
    </div>
  )
}

function AvatarActionSheet({ isSelf, canChangeAvatar, onClose, onEdit, onChangeAvatar }: {
  isSelf: boolean
  canChangeAvatar: boolean
  onClose: () => void
  onEdit: () => void
  onChangeAvatar: () => void
}) {
  return (
    <div className="profile-v2-sheet-layer" role="dialog" aria-modal="true" aria-label="头像操作" onClick={onClose}>
      <div className="profile-v2-sheet" onClick={(event) => event.stopPropagation()}>
        <p className="profile-v2-sheet-title">头像</p>
        {isSelf && canChangeAvatar ? (
          <>
            <button type="button" onClick={onEdit}>编辑资料</button>
            <button type="button" onClick={onChangeAvatar}>更换头像</button>
          </>
        ) : null}
        <button type="button" className="is-cancel" onClick={onClose}>取消</button>
      </div>
    </div>
  )
}

function MoreMenu({ isSelf, hasViewer, uid, onClose, onCompose }: {
  isSelf: boolean
  hasViewer: boolean
  uid: string
  onClose: () => void
  onCompose: () => void
}) {
  const [copied, setCopied] = useState(false)
  const share = async () => {
    const url = `${window.location.origin}/user/${uid}`
    try {
      if (navigator.share) await navigator.share({ title: '私家E院 个人主页', url })
      else {
        await navigator.clipboard.writeText(url)
        setCopied(true)
      }
    } catch { /* 用户取消分享 */ }
  }
  return (
    <div className="profile-v2-menu-layer" role="dialog" aria-modal="true" aria-label="更多操作" onClick={onClose}>
      <div className="profile-v2-menu" onClick={(event) => event.stopPropagation()}>
        <button type="button" onClick={() => { void share() }}>{copied ? '链接已复制' : '分享主页'}</button>
        {isSelf ? <Link href={`/user/${uid}`} onClick={onClose}>查看公开主页</Link> : null}
        {isSelf ? <Link href="/profile?edit=1" onClick={onClose}>编辑资料</Link> : null}
        {isSelf ? <Link href="/me/history" onClick={onClose}>最近足迹</Link> : null}
        {isSelf ? <Link href="/profile/stickers" onClick={onClose}>我的表情包</Link> : null}
        {isSelf ? <Link href="/music/live/me" onClick={onClose}>我的现场</Link> : null}
        {!isSelf && hasViewer ? <button type="button" onClick={() => { onClose(); onCompose() }}>去留言</button> : null}
        <button type="button" className="is-cancel" onClick={onClose}>取消</button>
      </div>
    </div>
  )
}

function PostsGrid({ uid, isSelf, initialPage = 1, initialGroupId = '' }: { uid: string; isSelf: boolean; initialPage?: number; initialGroupId?: string }) {
  const [page, setPage] = useState(initialPage)
  const [groupId, setGroupId] = useState(initialGroupId)
  const [state, setState] = useState<{ loading: boolean; failed: boolean; items: PostCard[]; pagination?: PostPage['pagination']; groups: PostGroup[] }>({
    loading: true, failed: false, items: [], groups: [],
  })
  const requestId = useRef(0)

  useEffect(() => {
    const current = ++requestId.current
    setState((previous) => ({ ...previous, loading: true, failed: false }))
    const query = new URLSearchParams({ module: 'posts', postsPage: String(page) })
    if (groupId) query.set('groupId', groupId)
    fetch(`/api/users/${uid}/public-modules?${query.toString()}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('load failed')
        return await response.json() as PostPage
      })
      .then((data) => {
        // 快速切换分组/翻页时，旧请求不得覆盖新状态。
        if (current !== requestId.current) return
        setState({ loading: false, failed: false, items: data.items || [], pagination: data.pagination, groups: data.groups || [] })
      })
      .catch(() => {
        if (current !== requestId.current) return
        setState((previous) => ({ ...previous, loading: false, failed: true }))
      })
  }, [groupId, page, uid])

  const groups = useMemo(() => state.groups || [], [state.groups])

  return (
    <div className="profile-v2-works">
      {groups.length ? (
        <div className="profile-v2-chips" data-no-swipe>
          <button type="button" className={groupId ? '' : 'is-active'} onClick={() => { setPage(1); setGroupId('') }}>全部</button>
          {groups.map((group) => (
            <button key={group.id} type="button" className={groupId === group.id ? 'is-active' : ''} onClick={() => { setPage(1); setGroupId(group.id) }}>{group.name}</button>
          ))}
        </div>
      ) : null}

      {state.loading && !state.items.length ? <p className="profile-v2-placeholder">正在加载作品…</p> : null}
      {state.failed && !state.items.length ? <p className="profile-v2-placeholder">作品加载失败，请稍后重试。</p> : null}
      {!state.loading && !state.failed && !state.items.length ? <p className="profile-v2-placeholder">还没有发布作品</p> : null}

      <div className="profile-v2-grid">
        {state.items.map((post) => {
          const cover = post.media[0]?.coverUrl
          const multi = post.mediaCount > 1
          return (
            <Link key={post.id} href={postDetailHref(post.id, `/user/${uid}`)} className="profile-v2-cell" aria-label={post.title || '文字作品'}>
              {cover ? (
                <img src={cover} alt="" className="profile-v2-cell-image" loading="lazy" style={{ aspectRatio: COVER_RATIO }} />
              ) : (
                <span className="profile-v2-cell-text" style={{ aspectRatio: COVER_RATIO }}>
                  <span>{post.title || post.content.slice(0, 60) || '无标题作品'}</span>
                </span>
              )}
              <span className="profile-v2-cell-badges">
                {post.isProfilePinned ? <i className="is-pin" title="置顶">置顶</i> : null}
                {post.hasLivePhoto ? <i className="is-live">LIVE</i> : null}
                {multi ? <i className="is-multi" aria-label={`${post.mediaCount} 张图片`}>⧉</i> : null}
              </span>
            </Link>
          )
        })}
      </div>

      {state.pagination && state.pagination.totalPages > 1 ? (
        <div className="profile-v2-more">
          {page > 1 ? <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))}>上一页</button> : null}
          <span>{state.pagination.page} / {state.pagination.totalPages}</span>
          {page < state.pagination.totalPages ? <button type="button" onClick={() => setPage((value) => value + 1)}>下一页</button> : null}
        </div>
      ) : null}
      {isSelf && groups.length ? <p className="profile-v2-hint">分组与置顶来自现有作品管理，操作入口在帖子详情页。</p> : null}
    </div>
  )
}

type ConcertRow = {
  id: string
  mood: string | null
  concert: { id: string; title: string; concertDate: string; city: string | null; venue: string | null; tourName: string | null }
  photos: string[]
}

function MusicWorks({ uid }: { uid: string }) {
  const [state, setState] = useState<{ loading: boolean; failed: boolean; items: ConcertRow[] }>({ loading: true, failed: false, items: [] })
  useEffect(() => {
    let alive = true
    setState({ loading: true, failed: false, items: [] })
    fetch(`/api/music/live/users/${uid}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('load failed')
        return await response.json() as { records?: ConcertRow[] }
      })
      .then((data) => { if (alive) setState({ loading: false, failed: false, items: data.records || [] }) })
      .catch(() => { if (alive) setState({ loading: false, failed: true, items: [] }) })
    return () => { alive = false }
  }, [uid])

  if (state.loading) return <p className="profile-v2-placeholder">正在加载…</p>
  if (state.failed) return <p className="profile-v2-placeholder">现场记录暂不可见</p>
  if (!state.items.length) return <p className="profile-v2-placeholder">还没有现场记录</p>
  return (
    <div className="profile-v2-grid is-music">
      {state.items.map((row) => (
        <Link key={row.id} href={`/music/live/concerts/${row.concert.id}`} className="profile-v2-cell">
          {row.photos[0]
            ? <img src={row.photos[0]} alt="" className="profile-v2-cell-image" loading="lazy" style={{ aspectRatio: COVER_RATIO }} />
            : <span className="profile-v2-cell-text" style={{ aspectRatio: COVER_RATIO }}><span>{row.concert.title}</span></span>}
          <span className="profile-v2-cell-caption">{row.concert.title}</span>
        </Link>
      ))}
    </div>
  )
}
