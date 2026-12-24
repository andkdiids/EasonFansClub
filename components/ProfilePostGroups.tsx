'use client'

import { useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { PostMediaCoverImage } from '@/components/PostMediaCoverImage'
import { ProfileCollectionCreateDialog, ProfileCollectionDialog } from '@/components/ProfileCollectionDialog'
import collectionStyles from '@/components/ProfileCollectionDialog.module.css'
import { isProfilePostGroupVisibility, MAX_PROFILE_POST_GROUP_DESCRIPTION_LENGTH, PROFILE_POST_GROUP_UNGROUPED, type ProfilePostGroupView, type ProfilePostGroupVisibility } from '@/lib/profile-post-groups'

type CoverChoice = { id: string; title: string; coverUrl: string | null; coverCandidates?: string[] }

type GroupBarProps = {
  manageOnly?: boolean
  manageOpen?: boolean
  groups: ProfilePostGroupView[]
  activeGroupId: string
  isSelf: boolean
  onSelect: (groupId: string) => void
  onChanged: () => void
}

async function readError(response: Response, fallback: string) {
  const data = await response.json().catch(() => ({})) as { message?: unknown }
  return typeof data.message === 'string' ? data.message : fallback
}

export function ProfilePostGroupBar({ groups, activeGroupId, isSelf, onSelect, onChanged, manageOnly = false, manageOpen: controlledOpen }: Readonly<GroupBarProps>) {
  const [localManageOpen, setManageOpen] = useState(false)
  const manageOpen = controlledOpen ?? localManageOpen
  const [createOpen, setCreateOpen] = useState(false)
  const [editingDescription, setEditingDescription] = useState('')
  const [editingVisibility, setEditingVisibility] = useState<ProfilePostGroupVisibility>('PUBLIC')
  const [deleteTarget, setDeleteTarget] = useState<ProfilePostGroupView | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function renameGroup(groupId: string) {
    if (isSubmitting) return
    setIsSubmitting(true)
    setError('')
    try {
      const response = await fetch(`/api/profile/post-groups/${encodeURIComponent(groupId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: editingName, description: editingDescription, visibility: editingVisibility }),
      })
      if (!response.ok) throw new Error(await readError(response, '分组重命名失败'))
      setEditingId(null)
      setEditingName('')
      onChanged()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '分组重命名失败')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function moveGroup(groupId: string, direction: 'up' | 'down') {
    if (isSubmitting) return
    setIsSubmitting(true)
    setError('')
    try {
      const response = await fetch(`/api/profile/post-groups/${encodeURIComponent(groupId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction }),
      })
      if (!response.ok) throw new Error(await readError(response, '分组排序失败'))
      onChanged()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '分组排序失败')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function deleteGroup(group: ProfilePostGroupView) {
    if (isSubmitting) return
    setIsSubmitting(true)
    setError('')
    try {
      const response = await fetch(`/api/profile/post-groups/${encodeURIComponent(group.id)}`, { method: 'DELETE' })
      if (!response.ok) throw new Error(await readError(response, '分组删除失败'))
      setDeleteTarget(null)
      if (activeGroupId === group.id) onSelect(PROFILE_POST_GROUP_UNGROUPED)
      else onChanged()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '分组删除失败')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <section hidden={manageOnly && controlledOpen === false} className={manageOnly ? "min-w-0" : "mb-4 min-w-0 border-b border-[var(--border)] pb-3"} aria-label="个人帖子合集">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {!manageOnly ? <>
        <button type="button" aria-pressed={activeGroupId === '' || activeGroupId === PROFILE_POST_GROUP_UNGROUPED} onClick={() => onSelect(PROFILE_POST_GROUP_UNGROUPED)} className={`rounded-none border px-3 py-1.5 text-xs font-black ${activeGroupId === '' || activeGroupId === PROFILE_POST_GROUP_UNGROUPED ? 'border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]' : 'border-[var(--border)] bg-[var(--surface)] text-[var(--primary)] hover:bg-[var(--surface-subtle)]'}`}>未分组</button>
        {groups.map((group) => (
          <button key={group.id} type="button" aria-pressed={activeGroupId === group.id} onClick={() => onSelect(group.id)} className={`max-w-full truncate rounded-none border px-3 py-1.5 text-xs font-black ${activeGroupId === group.id ? 'border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]' : 'border-[var(--border)] bg-[var(--surface)] text-[var(--primary)] hover:bg-[var(--surface-subtle)]'}`}>{group.name}</button>
        ))}
        </> : null}
        {isSelf && controlledOpen === undefined ? <button type="button" onClick={() => { if (manageOnly && !groups.length) setCreateOpen(true); else setManageOpen((value) => !value); setError('') }} className="ml-auto rounded-sm border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-black text-[var(--primary)] hover:bg-[var(--surface-subtle)]">{manageOpen ? '收起管理' : manageOnly ? (groups.length ? '管理合集' : '新建合集') : '管理分组'}</button> : null}
      </div>

      {isSelf && manageOpen ? (
        <div className="mt-3 border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
          <button type="button" disabled={isSubmitting} aria-haspopup="dialog" onClick={() => setCreateOpen(true)} className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--primary)]">新建合集</button>
          {groups.length ? (
            <ul className="mt-3 space-y-2">
              {groups.map((group, index) => (
                <li key={group.id} className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-bold text-brand-950">
                  {editingId === group.id ? (
                    <>
                      <input value={editingName} onChange={(event) => setEditingName(event.target.value)} maxLength={20} aria-label={`重命名${group.name}`} className="min-h-8 min-w-0 flex-1 border border-[var(--border)] bg-[var(--surface)] px-2 text-sm font-bold outline-none focus:border-brand-500" />
                      <CollectionMetadataFields description={editingDescription} visibility={editingVisibility} onDescription={setEditingDescription} onVisibility={setEditingVisibility} />
                      <button type="button" disabled={isSubmitting} onClick={() => void renameGroup(group.id)} className="text-xs text-brand-700">保存</button>
                      <button type="button" disabled={isSubmitting} onClick={() => setEditingId(null)} className="text-xs text-slate-500">取消</button>
                    </>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate">{group.name}</span>
                      <button type="button" disabled={isSubmitting} onClick={() => { setEditingId(group.id); setEditingName(group.name); setEditingDescription(group.description ?? ''); setEditingVisibility(group.visibility ?? 'PUBLIC') }} className="text-xs text-brand-700">重命名</button>
                      <button type="button" disabled={isSubmitting || index === 0} onClick={() => void moveGroup(group.id, 'up')} className="text-xs text-slate-500 disabled:opacity-40">上移</button>
                      <button type="button" disabled={isSubmitting || index === groups.length - 1} onClick={() => void moveGroup(group.id, 'down')} className="text-xs text-slate-500 disabled:opacity-40">下移</button>
                      <button type="button" disabled={isSubmitting} onClick={() => { setError(''); setDeleteTarget(group) }} className="text-xs text-red-600">删除</button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-xs font-bold text-slate-500">还没有自定义分组。</p>}
          {error ? <p className="mt-3 text-xs font-bold text-red-600" role="alert">{error}</p> : null}
        </div>
      ) : null}
      {isSelf ? <ProfileCollectionCreateDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreated={() => onChanged()} /> : null}
      <ConfirmDialog open={Boolean(deleteTarget)} title="删除合集"
        description={deleteTarget ? `删除“${deleteTarget.name}”？帖子不会被删除，并会变为未分组。` : undefined}
        confirmLabel="删除合集" loading={isSubmitting} error={error}
        onCancel={() => { if (!isSubmitting) { setDeleteTarget(null); setError('') } }}
        onConfirm={() => { if (deleteTarget) void deleteGroup(deleteTarget) }} />
    </section>
  )
}

/**
 * 合集卡片：显示封面、名称与「当前访问者可见」帖子数量。
 * 复用现有 /api/profile/post-groups 与 /api/posts/[id]/profile-group，不新增第二套模型或接口。
 */
export function ProfilePostCollectionCards({
  groups,
  activeGroupId,
  isSelf,
  uid,
  onSelect,
  onChanged,
  manageOpen,
}: Readonly<{
  groups: ProfilePostGroupView[]
  activeGroupId: string
  isSelf: boolean
  uid: string
  onSelect: (groupId: string) => void
  onChanged: () => void
  manageOpen?: boolean
}>) {
  const [coverPickerId, setCoverPickerId] = useState<string | null>(null)
  const [coverChoices, setCoverChoices] = useState<CoverChoice[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const coverRequest = useRef<AbortController | null>(null)
  const [coverLoading, setCoverLoading] = useState(false)
  useEffect(() => () => coverRequest.current?.abort(), [])

  async function openCoverPicker(group: ProfilePostGroupView) {
    setError('')
    setCoverChoices([])
    setCoverPickerId(group.id)
    coverRequest.current?.abort()
    const controller = new AbortController()
    coverRequest.current = controller
    setCoverLoading(true)
    try {
      const response = await fetch(`/api/users/${encodeURIComponent(uid)}/public-modules?module=posts&groupId=${encodeURIComponent(group.id)}&postsPage=1`, { cache: 'no-store', signal: controller.signal })
      if (!response.ok) throw new Error('合集内容加载失败')
      const data = await response.json() as { items?: Array<{ id: string; title: string; media?: Array<{ coverUrl: string; coverCandidates?: string[] }> }> }
      if (controller.signal.aborted) return
      setCoverChoices((data.items || []).slice(0, 24).map((item) => ({
        id: item.id,
        title: item.title,
        coverUrl: item.media?.[0]?.coverUrl || null,
        coverCandidates: item.media?.[0]?.coverCandidates,
      })))
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '合集内容加载失败')
    } finally {
      if (!controller.signal.aborted) setCoverLoading(false)
    }
  }

  async function saveCover(groupId: string, coverPostId: string | null) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/profile/post-groups/${encodeURIComponent(groupId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coverPostId }),
      })
      if (!response.ok) throw new Error(await readError(response, '封面设置失败'))
      setCoverPickerId(null)
      onChanged()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '封面设置失败')
    } finally {
      setBusy(false)
    }
  }

  if (!groups.length && !isSelf) return null
  return (
    <section className="profile-collection-cards" hidden={!groups.length && manageOpen === false} aria-label="帖子合集">
      {isSelf ? <ProfilePostGroupBar {...{ groups, activeGroupId, isSelf, onSelect, onChanged }} manageOnly manageOpen={manageOpen} /> : null}
      {groups.length ? <div className="profile-collection-card-row">
        <button
          type="button"
          className={`profile-collection-card${activeGroupId === '' || activeGroupId === PROFILE_POST_GROUP_UNGROUPED ? ' is-active' : ''}`}
          onClick={() => onSelect(PROFILE_POST_GROUP_UNGROUPED)}
        >
          <span className="profile-collection-card-thumb is-ungrouped">未分组</span>
          <span className="profile-collection-card-meta"><strong>未分组作品</strong><em>默认展示</em></span>
        </button>
        {groups.map((group) => (
          <button
            key={group.id}
            type="button"
            className={`profile-collection-card${activeGroupId === group.id ? ' is-active' : ''}`}
            onClick={() => onSelect(group.id)}
          >
            {group.coverUrl
              ? <PostMediaCoverImage className="profile-collection-card-thumb" candidates={[group.coverUrl]} alt="" loading="lazy" fallback={<span className="profile-collection-card-thumb is-empty">无封面</span>} />
              : <span className="profile-collection-card-thumb is-empty">无封面</span>}
            <span className="profile-collection-card-meta">
              <strong>{group.name}{isSelf && group.visibility === 'PRIVATE' ? ' · 私密' : null}</strong>
              {group.description ? <span>{group.description}</span> : null}
              <em>{group.postCount ?? 0} 篇可见</em>
            </span>
          </button>
        ))}
      </div> : null}
      {isSelf && groups.length && manageOpen !== false ? (
        <div className="profile-collection-manage">
          <button type="button" onClick={() => {
              if (coverPickerId) { coverRequest.current?.abort(); setCoverPickerId(null); setCoverLoading(false); return }
              const activeGroup = groups.find((group) => group.id === activeGroupId) ?? groups[0]
              if (activeGroup) void openCoverPicker(activeGroup)
            }} disabled={!groups.length}>
            {coverPickerId ? '收起封面设置' : '设置合集封面'}
          </button>
        </div>
      ) : null}
      {isSelf && coverPickerId ? (
        <div className="profile-collection-cover-picker">
          <label>
            合集
            <select value={coverPickerId} onChange={(event) => { const group = groups.find((item) => item.id === event.target.value); if (group) void openCoverPicker(group) }}>
              {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </label>
          {coverLoading ? <p role="status">正在读取封面…</p> : coverChoices.length ? (
            <div className="profile-collection-cover-grid">
              {coverChoices.map((post) => (
                <button key={post.id} type="button" disabled={busy} onClick={() => void saveCover(coverPickerId, post.id)} title={`设为封面：${post.title}`}>
                  {post.coverUrl ? <PostMediaCoverImage candidates={post.coverCandidates ?? [post.coverUrl]} alt="" loading="lazy" fallback={<span>{post.title.slice(0, 6)}</span>} /> : <span>{post.title.slice(0, 6)}</span>}
                </button>
              ))}
            </div>
          ) : <p className="profile-collection-cover-empty">该合集暂无可选封面帖子</p>}
          <button type="button" disabled={busy} onClick={() => void saveCover(coverPickerId, null)}>恢复自动封面</button>
          {error ? <p role="alert" className="profile-collection-cover-error">{error}</p> : null}
        </div>
      ) : null}
    </section>
  )
}

/** The selected posts stay mounted while membership changes. */
export function ProfilePostBatchBar({
  groupId, selectedIds, groups, onDone, onClear, onCreated, onDelete, onExit, selectionControls, deleting = false,
}: Readonly<{
  selectionControls?: import('react').ReactNode
  deleting?: boolean
  groupId: string
  selectedIds: string[]
  groups: ProfilePostGroupView[]
  onDone: (result: { mode: 'add'|'remove'; target: string; ids: string[]; moved: number; skipped: number }) => void
  onClear: () => void
  onCreated: (group: ProfilePostGroupView) => void
  onDelete: () => void
  onExit: () => void
}>) {
  const [targetGroupId, setTargetGroupId] = useState('')
  const [picking, setPicking] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const requestPending = useRef(false)

  async function submit(mode: 'add' | 'remove') {
    if (requestPending.current || !selectedIds.length) return
    const target = mode === 'add' ? targetGroupId : groupId
    if (!target) { setError('请选择目标合集'); return }
    requestPending.current = true
    setBusy(true)
    setError('')
    setFeedback('')
    const ids = [...selectedIds]
    try {
      const response = await fetch('/api/profile/post-groups/' + encodeURIComponent(target) + '/posts', {
        method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({postIds:ids,mode}),
      })
      if (!response.ok) throw new Error(await readError(response,'合集操作失败'))
      const result = await response.json() as {moved:number;unchanged?:number;skipped?:number}
      const skipped = result.skipped ?? 0
      const unchanged = result.unchanged ?? Math.max(0,ids.length-result.moved-skipped)
      const action = mode === 'add' ? '已加入' : '已移出'
      setFeedback(action + result.moved + ' 篇' + (unchanged ? '，' + unchanged + ' 篇无需更改' : '') + (skipped ? '，' + skipped + ' 篇未处理，可重试' : ''))
      onDone({mode,target,ids,moved:result.moved,skipped})
      if (!skipped) onClear()
      setPicking(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '合集操作失败')
    } finally {
      requestPending.current = false
      setBusy(false)
    }
  }

  return <>
    <div className={collectionStyles.batchBar} data-profile-batch-toolbar data-no-swipe role="group" aria-label="批量操作">
      <div className={collectionStyles.batchSummary}>
        {selectionControls}
        <span aria-live="polite" className={collectionStyles.selectionCount}>已选 {selectedIds.length} 篇</span>
      </div>
      <div className={collectionStyles.batchActions}>
        <button type="button" data-primary disabled={busy || deleting || !selectedIds.length} onClick={() => { setError(''); setPicking(true) }}>加入合集</button>
        <button type="button" data-danger aria-label="删除选中" disabled={busy || deleting || !selectedIds.length} onClick={onDelete}>删除</button>
        <button type="button" onClick={onExit}>完成</button>
      </div>
      {groupId ? <button type="button" className={collectionStyles.batchRemove} disabled={busy || deleting || !selectedIds.length} onClick={() => void submit('remove')}>从合集移除</button> : null}
      {feedback && <p role="status" className={collectionStyles.feedback}>{feedback}</p>}
      {error && !picking && <p role="alert" className={collectionStyles.error}>{error}</p>}
    </div>
    <ProfileCollectionDialog open={picking} title="加入合集" busy={busy} onClose={()=>setPicking(false)}>
      <div className={collectionStyles.scroll}>
        <p className={collectionStyles.feedback}>已选 {selectedIds.length} 篇作品</p>
        {groupId && <p className={collectionStyles.feedback}>加入其他合集后，作品会从当前合集移出。</p>}
        {groups.length ? <div className={collectionStyles.targets} role="group" aria-label="选择目标合集">
          {groups.map(group => <button key={group.id} type="button" aria-pressed={targetGroupId===group.id} onClick={()=>setTargetGroupId(group.id)} disabled={busy}>
            <span className={collectionStyles.targetCover} aria-hidden="true">{group.coverUrl ?
              // eslint-disable-next-line @next/next/no-img-element
              <PostMediaCoverImage candidates={[group.coverUrl]} alt="" loading="lazy" fallback={<span aria-hidden="true">无封面</span>} /> :
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>}
            </span>
            <span className={collectionStyles.targetCopy}><strong>{group.name}</strong>
              <small>{group.postCount ?? 0} 篇 · {group.visibility==='PRIVATE' ? '仅自己可见' : '公开'}</small>
            </span>
            <span className={collectionStyles.targetCheck} aria-hidden="true">{targetGroupId===group.id ? '✓' : ''}</span>
          </button>)}
        </div> : <p className={collectionStyles.feedback}>还没有合集，可以先新建一个。</p>}
        {error && <p role="alert" className={collectionStyles.error}>{error}</p>}
      </div>
      <footer className={collectionStyles.actions}>
        <button type="button" disabled={busy} onClick={()=>setCreateOpen(true)}>新建合集</button>
        <button type="button" disabled={busy} onClick={()=>setPicking(false)}>取消</button>
        <button type="button" data-primary disabled={busy || !targetGroupId} onClick={()=>void submit('add')}>{busy ? '处理中…' : '确认加入'}</button>
      </footer>
    </ProfileCollectionDialog>
    <ProfileCollectionCreateDialog open={createOpen} onClose={()=>setCreateOpen(false)}
      onCreated={group=>{ onCreated(group); setTargetGroupId(group.id) }} />
  </>
}

export function PersonalPostGroupMenu({
  postId,
  currentGroupId,
  groups,
  onChanged,
}: Readonly<{
  postId: string
  currentGroupId: string | null
  groups: ProfilePostGroupView[]
  onChanged: () => void
}>) {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function assignGroup(groupId: string) {
    if (isSubmitting) return
    setIsSubmitting(true)
    setError('')
    try {
      const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/profile-group`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId: groupId === PROFILE_POST_GROUP_UNGROUPED ? null : groupId }),
      })
      if (!response.ok) throw new Error(await readError(response, '帖子分组保存失败'))
      onChanged()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '帖子分组保存失败')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <label className="inline-flex min-w-0 max-w-full items-center gap-1 text-[11px] font-black text-slate-500" title={error || '设置个人分组'}>
      <span className="sr-only">设置个人分组</span>
      <select aria-label="设置个人分组" value={currentGroupId || PROFILE_POST_GROUP_UNGROUPED} disabled={isSubmitting} onChange={(event) => void assignGroup(event.target.value)} className="max-w-[140px] min-h-8 rounded-none border border-[var(--border)] bg-[var(--surface)] px-1.5 text-[11px] font-black text-[var(--primary)] outline-none shadow-none">
        <option value={PROFILE_POST_GROUP_UNGROUPED}>未分组</option>
        {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
      </select>
      {error ? <span className="sr-only">{error}</span> : null}
    </label>
  )
}

function CollectionMetadataFields({ description, visibility, onDescription, onVisibility }: {
  description: string; visibility: ProfilePostGroupVisibility; onDescription: (value: string) => void; onVisibility: (value: ProfilePostGroupVisibility) => void;
}) {
  return <>
    <textarea value={description} maxLength={MAX_PROFILE_POST_GROUP_DESCRIPTION_LENGTH} aria-label="合集简介" placeholder="简介（可选）" rows={2} onChange={event => onDescription(event.target.value)} />
    <select aria-label="合集可见范围" value={visibility} onChange={event => { if (isProfilePostGroupVisibility(event.target.value)) onVisibility(event.target.value) }}>
      <option value="PUBLIC">公开</option><option value="PRIVATE">仅自己可见</option>
    </select>
  </>
}
