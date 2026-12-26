'use client'

import { useEffect, useState } from 'react'
import { FriendProfileCard } from '@/components/FriendProfileCard'
import type { FriendDockUser } from '@/lib/friend-types'
import type { StudioCreatorSummary } from '@/lib/studio/types'
import styles from './studio.module.css'

export function CreatorProfileIdentity({ creator, viewerId }: Readonly<{ creator: StudioCreatorSummary; viewerId: string | null }>) {
  const [open, setOpen] = useState(false)
  const [friend, setFriend] = useState<FriendDockUser | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!open || !viewerId) return
    const controller = new AbortController()
    setFriend(null)
    setError('')
    void fetch('/api/friends/list?exactUid=' + encodeURIComponent(creator.uid), { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(response.status === 401 ? '登录已失效，请重新登录。' : '暂时无法加载用户资料。')
        const body = await response.json() as { viewerId?: string; results?: FriendDockUser[] }
        if (controller.signal.aborted) return
        if (body.viewerId !== viewerId) throw new Error('当前账号已更换，请刷新页面。')
        const result = body.results?.find(item => item.id === creator.id && item.uid === creator.uid)
        if (!result || !result.relationshipStatus || result.relationshipStatus === 'BLOCKED') throw new Error('该用户资料暂不可查看。')
        // The search DTO's top-level bio is moderation-filtered.
        setFriend({ ...result, profile: result.profile ? { ...result.profile, bio: result.bio } : null })
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '暂时无法加载用户资料。')
      })
    return () => controller.abort()
  }, [open, viewerId, creator.id, creator.uid, retry])

  function close() {
    setOpen(false)
    setFriend(null)
    setError('')
  }

  function show() {
    setFriend(null)
    setError('')
    setOpen(true)
  }

  const placeholder: FriendDockUser = {
    id: creator.id, uid: creator.uid, nickname: creator.name, displayName: creator.name,
    avatarUrl: creator.avatar, bio: null, profile: null, level: 0, levelName: '—',
    isOnline: false, lastActiveAt: null, createdAt: '', relationshipStatus: 'NONE',
  }

  return <>
    <button type="button" className={`${styles.artistAvatar} ${styles.artistIdentityButton}`} onClick={show} aria-label={`查看${creator.name}的资料卡`}>
      {creator.avatar ? <img src={creator.avatar} alt="" /> : creator.name.slice(0, 1)}
    </button>
    <div className="min-w-0">
      <span className={styles.artistKicker}>ARTIST</span>
      <h1 id="creator-profile-title" className={styles.artistName}><button type="button" className={styles.artistNameButton} onClick={show}>{creator.name}</button></h1>
      <p className={styles.artistDescription}>{creator.description || '用作品留下属于自己的声音。'}</p>
    </div>
    {open ? <FriendProfileCard
      friend={friend || placeholder}
      viewerId={viewerId || ''}
      manageHistory={false}
      loading={Boolean(viewerId && !friend && !error)}
      error={error || null}
      unavailableMessage={!viewerId ? '登录后可查看完整资料。' : undefined}
      onRetry={() => setRetry(value => value + 1)}
      onClose={close}
      onNavigate={close}
      onMessage={friend ? () => {
        window.dispatchEvent(new CustomEvent('friend-dock:open', { detail: { action: 'chat', friend } }))
        close()
      } : undefined}
    /> : null}
  </>
}
