'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Pagination } from '@/components/ui/Pagination'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { profileImageUrl } from '@/lib/images'
import { USER_REWARD_BATCH_LIMIT, USER_REWARD_MAX_AMOUNT, USER_REWARD_PAGE_SIZE } from '@/lib/user-reward-constants'
import { createUUID } from '@/lib/utils/uuid'
import { adminUserMatchLabels, type AdminUserSearchMatch } from '@/lib/admin-user-search'

type RewardUser = {
  id: string
  uid: number
  username: string
  nickname: string
  displayName: string
  email: string | null
  phone: string | null
  avatarUrl: string | null
  experience: number
  points: number
  searchMatch?: AdminUserSearchMatch
}

type RewardHistoryItem = {
  rewardId: string
  transactionId: string
  userId: string
  userUid: number
  nickname: string
  username: string
  experienceAmount: number
  registrationFeeAmount: number
  reason: string
  operatorId: string
  operatorName: string
  createdAt: string
}

type Operator = { id: string; uid: number; name: string }

type HistoryPayload = {
  items: RewardHistoryItem[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

type RewardRecipient = Pick<RewardUser, 'id' | 'uid' | 'username' | 'displayName'>
type RewardDraft = {
  users: RewardRecipient[]
  experienceAmount: number
  registrationFeeAmount: number
  reason: string
}

function formatUid(uid: number) {
  return String(uid).padStart(5, '0')
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', hour12: false }).format(new Date(value))
}

function createTransactionId() {
  return createUUID()
}

function readAmount(value: string, label: string) {
  if (!value.trim()) return 0
  const amount = Number(value)
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > USER_REWARD_MAX_AMOUNT) {
    throw new Error(`${label}必须是 0 到 ${USER_REWARD_MAX_AMOUNT} 之间的整数`)
  }
  return amount
}

function rewardLines(draft: Pick<RewardDraft, 'experienceAmount' | 'registrationFeeAmount'>) {
  return [
    draft.experienceAmount > 0 ? `经验值 +${draft.experienceAmount}` : '',
    draft.registrationFeeAmount > 0 ? `挂号费 +${draft.registrationFeeAmount}` : '',
  ].filter(Boolean)
}

function Avatar({ user, size = 'size-12' }: { user: Pick<RewardUser, 'avatarUrl' | 'uid' | 'displayName'>; size?: string }) {
  return (
    <span className={`grid ${size} shrink-0 place-items-center overflow-hidden rounded-full bg-brand-950 text-sm font-black text-white`}>
      {profileImageUrl(user.avatarUrl) ? (
        <img src={publicImageVariantUrl(user.avatarUrl, 'avatar-md') || profileImageUrl(user.avatarUrl)!} alt="" className="size-full object-cover" loading="lazy" />
      ) : formatUid(user.uid).slice(0, 1)}
    </span>
  )
}

function SearchMatchText({ value, query, exact = false }: { value: string; query: string; exact?: boolean }) {
  const marker = 'rounded bg-sky-100 px-0.5 font-black text-brand-950'
  if (exact) return <mark className={marker}>{value}</mark>
  if (!query) return value
  const index = value.toLocaleLowerCase().indexOf(query.toLocaleLowerCase())
  if (index < 0) return value
  return <>{value.slice(0, index)}<mark className={marker}>{value.slice(index, index + query.length)}</mark>{value.slice(index + query.length)}</>
}

export function UserRewardManager({ initialHistory, operators, operatorId }: { initialHistory: HistoryPayload; operators: Operator[]; operatorId: string }) {
  const [query, setQuery] = useState('')
  const [searchedQuery, setSearchedQuery] = useState('')
  const searchGeneration = useRef(0)
  const [searchResults, setSearchResults] = useState<RewardUser[]>([])
  const [selectedUsers, setSelectedUsers] = useState<RewardUser[]>([])
  const [searching, setSearching] = useState(false)
  const [experienceAmount, setExperienceAmount] = useState('0')
  const [registrationFeeAmount, setRegistrationFeeAmount] = useState('0')
  const [reason, setReason] = useState('')
  const [confirmDraft, setConfirmDraft] = useState<RewardDraft | null>(null)
  const [transactionId, setTransactionId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const submitLock = useRef(false)
  const [attempted, setAttempted] = useState(false)
  const [confirmVisible, setConfirmVisible] = useState(true)
  const pendingKey = 'ecfc:user-reward-batch:' + operatorId
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [history, setHistory] = useState(initialHistory.items)
  const [historyPage, setHistoryPage] = useState(initialHistory.page)
  const [historyTotal, setHistoryTotal] = useState(initialHistory.total)
  const [historyTotalPages, setHistoryTotalPages] = useState(initialHistory.totalPages)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyUserQuery, setHistoryUserQuery] = useState('')
  const [historyOperatorId, setHistoryOperatorId] = useState('')
  const [historyFrom, setHistoryFrom] = useState('')
  const [historyTo, setHistoryTo] = useState('')

  function changeSearchQuery(value: string) {
    searchGeneration.current++
    setQuery(value)
    setSearching(false)
    setSearchedQuery('')
    setSearchResults([])
    setError('')
  }

  async function searchUsers(event: FormEvent) {
    event.preventDefault()
    const keyword = query.trim()
    if (!keyword || searching) return
    const generation = ++searchGeneration.current
    setSearching(true)
    setSearchResults([])
    setSearchedQuery('')
    setError('')
    try {
      const response = await fetch(`/api/admin/user-rewards/users?q=${encodeURIComponent(keyword)}`, { cache: 'no-store' })
      const data = await response.json().catch(() => null) as { users?: RewardUser[]; message?: string } | null
      if (searchGeneration.current !== generation) return
      if (!response.ok) throw new Error(data?.message || '用户搜索失败')
      setSearchResults(Array.isArray(data?.users) ? data.users : [])
      setSearchedQuery(keyword)
    } catch (searchError) {
      if (searchGeneration.current === generation) setError(searchError instanceof Error ? searchError.message : '用户搜索失败')
    } finally {
      if (searchGeneration.current === generation) setSearching(false)
    }
  }

  // Pending submission metadata is scoped to the actual server-rendered
  // operator. Never store email, phone or other unrelated search details.
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(pendingKey)
      if (!raw) return
      const persisted = JSON.parse(raw) as { transactionId?: unknown; operatorId?: unknown; draft?: RewardDraft }
      const draft = persisted.draft
      if (persisted.operatorId !== operatorId || typeof persisted.transactionId !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(persisted.transactionId) ||
          !draft || !Array.isArray(draft.users) || !draft.users.length || draft.users.length > USER_REWARD_BATCH_LIMIT ||
          !draft.users.every(u => typeof u.id === 'string' && typeof u.uid === 'number' && typeof u.displayName === 'string' && typeof u.username === 'string') ||
          !Number.isSafeInteger(draft.experienceAmount) || !Number.isSafeInteger(draft.registrationFeeAmount) || typeof draft.reason !== 'string') return
      setTransactionId(persisted.transactionId)
      setConfirmDraft(draft)
      setConfirmVisible(true)
      setAttempted(true)
      setError('上次奖励结果尚待确认，请使用原批次重试。')
    } catch { /* absent or unreadable storage is never treated as a committed reward */ }
  }, [operatorId, pendingKey])

  function toggleUser(user: RewardUser) {
    setMessage('')
    setError('')
    if (selectedUsers.some(item => item.id === user.id)) {
      setSelectedUsers(current => current.filter(item => item.id !== user.id))
    } else if (selectedUsers.length < USER_REWARD_BATCH_LIMIT) {
      setSelectedUsers(current => current.some(item => item.id === user.id) || current.length >= USER_REWARD_BATCH_LIMIT ? current : [...current, user])
    } else setError('单批最多选择 '+USER_REWARD_BATCH_LIMIT+' 位用户')
  }

  function toggleSearchResults() {
    const resultIds = new Set(searchResults.map(user => user.id))
    const selectedIds = new Set(selectedUsers.map(user => user.id))
    if (searchResults.every(user => selectedIds.has(user.id))) {
      setSelectedUsers(current => current.filter(user => !resultIds.has(user.id)))
    } else {
      const next = [...selectedUsers, ...searchResults.filter(user => !selectedIds.has(user.id))]
      if (next.length > USER_REWARD_BATCH_LIMIT) { setError('单批最多选择 '+USER_REWARD_BATCH_LIMIT+' 位用户，请减少名单'); return }
      setSelectedUsers(next)
    }
    setError('')
  }

  function openConfirm(event: FormEvent) {
    event.preventDefault()
    if (confirmDraft && attempted) { setConfirmVisible(true); return }
    setMessage('')
    setError('')
    if (!selectedUsers.length) {
      setError('请先搜索并勾选用户')
      return
    }
    try {
      const nextExperience = readAmount(experienceAmount, '奖励经验值')
      const nextRegistrationFee = readAmount(registrationFeeAmount, '奖励挂号费')
      const nextReason = reason.trim()
      if (!nextReason) throw new Error('奖励说明不能为空')
      if (nextExperience === 0 && nextRegistrationFee === 0) throw new Error('经验值和挂号费至少需要填写一项')
      setTransactionId(createTransactionId())
      setConfirmVisible(true)
      setAttempted(false)
      setConfirmDraft({
        users: selectedUsers.map(({ id, uid, username, displayName }) => ({ id, uid, username, displayName })),
        experienceAmount: nextExperience,
        registrationFeeAmount: nextRegistrationFee,
        reason: nextReason,
      })
    } catch (validationError) {
      setError(validationError instanceof Error ? validationError.message : '请检查奖励填写内容')
    }
  }
  async function loadHistory(nextPage = historyPage) {
    setHistoryLoading(true)
    setError('')
    const params = new URLSearchParams({ page: String(nextPage), pageSize: String(USER_REWARD_PAGE_SIZE) })
    if (historyUserQuery.trim()) params.set('q', historyUserQuery.trim())
    if (historyOperatorId) params.set('operatorId', historyOperatorId)
    if (historyFrom) params.set('from', historyFrom)
    if (historyTo) params.set('to', historyTo)
    try {
      const response = await fetch(`/api/admin/user-rewards?${params.toString()}`, { cache: 'no-store' })
      const data = await response.json().catch(() => null) as HistoryPayload & { message?: string }
      if (!response.ok) throw new Error(data?.message || '奖励记录加载失败')
      setHistory(Array.isArray(data.items) ? data.items : [])
      setHistoryPage(Number(data.page || nextPage))
      setHistoryTotal(Number(data.total || 0))
      setHistoryTotalPages(Math.max(1, Number(data.totalPages || 1)))
    } catch (historyError) {
      setError(historyError instanceof Error ? historyError.message : '奖励记录加载失败')
    } finally {
      setHistoryLoading(false)
    }
  }

  function applyHistoryFilters() {
    setHistoryPage(1)
    void loadHistory(1)
  }

  async function submitReward() {
    if (!confirmDraft || submitLock.current || !transactionId) return
    submitLock.current = true
    setSubmitting(true)
    setError('')
    try {
      // Refuse to send when the original request cannot safely survive refresh.
      window.sessionStorage.setItem(pendingKey, JSON.stringify({ transactionId, operatorId, draft: confirmDraft }))
      setAttempted(true)
      const response = await fetch('/api/admin/user-rewards/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batchId: transactionId, expectedOperatorId: operatorId,
          userIds: confirmDraft.users.map(user => user.id),
          experienceAmount: confirmDraft.experienceAmount,
          registrationFeeAmount: confirmDraft.registrationFeeAmount,
          reason: confirmDraft.reason,
        }),
      })
      const data = await response.json().catch(() => null) as {
        ok?: boolean; message?: string; code?: string; batchId?: string; count?: number;
        rewards?: Array<{ userId: string; experienceAmount: number; registrationFeeAmount: number }>
      } | null
      if (!response.ok) {
        if ([400,404].includes(response.status) && ['INVALID_AMOUNT','INVALID_USER','INVALID_TRANSACTION_ID','REASON_REQUIRED','INVALID_REASON','REWARD_REQUIRED','USER_NOT_FOUND','BALANCE_OVERFLOW'].includes(data?.code || '')) {
          // These explicit validation/atomic rollback responses did not commit.
          window.sessionStorage.removeItem(pendingKey)
          setAttempted(false)
        }
        throw new Error(data?.message || '奖励结果暂未确认，请使用原批次重试')
      }
      const expectedIds = new Set(confirmDraft.users.map(user => user.id))
      if (!data?.ok || data.batchId !== transactionId || data.count !== expectedIds.size || !Array.isArray(data.rewards) ||
          data.rewards.length !== expectedIds.size || new Set(data.rewards.map(row => row.userId)).size !== expectedIds.size ||
          !data.rewards.every(row => expectedIds.has(row.userId) && row.experienceAmount === confirmDraft.experienceAmount && row.registrationFeeAmount === confirmDraft.registrationFeeAmount)) {
        throw new Error('批次回执暂未确认，请使用原批次重试')
      }
      window.sessionStorage.removeItem(pendingKey)
      setAttempted(false)
      setConfirmDraft(null)
      setTransactionId('')
      setSelectedUsers([])
      setExperienceAmount('0')
      setRegistrationFeeAmount('0')
      setReason('')
      setMessage('奖励发放成功，共 '+data.count+' 位用户')
      await loadHistory(1)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '奖励结果暂未确认，请使用原批次重试')
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const confirmationText = confirmDraft
    ? [
        '已选择 '+confirmDraft.users.length+' 位用户',
        '每人获得：'+rewardLines(confirmDraft).join(' · '),
        '合计经验值：'+(confirmDraft.experienceAmount * confirmDraft.users.length).toLocaleString('zh-CN'),
        '合计挂号费：'+(confirmDraft.registrationFeeAmount * confirmDraft.users.length).toLocaleString('zh-CN'),
        '',
        '奖励说明：'+confirmDraft.reason,
        attempted ? '如结果未确认，请保留原批次重试。' : '',
      ].filter(Boolean).join('\n')
    : ''
  return (
    <div className="space-y-5">
      <section className="rounded-[28px] border border-sky-100 bg-white/85 p-6 shadow-sm sm:p-8">
        <p className="text-sm font-black uppercase tracking-[0.18em] text-brand-700">Contribution Rewards</p>
        <h1 className="mt-2 text-3xl font-black text-brand-950 sm:text-4xl">用户奖励</h1>
        <p className="mt-3 max-w-3xl text-sm font-bold leading-7 text-slate-600 sm:text-base">
          用户的投稿、建议或内容被采纳后，可在这里记录并发放经验值和挂号费。操作会留下独立奖励记录与流水，且不受普通每日获取规则影响。
        </p>
      </section>

      {message ? <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-black text-emerald-700">{message}</p> : null}
      {error && (!confirmDraft || !confirmVisible) ? <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-black text-red-600">{error}</p> : null}

      {confirmDraft && attempted && !confirmVisible ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-900">
          <span>上次奖励结果待确认。确认原批次之前不会发送新批次。</span>
          <button type="button" className="rounded border border-amber-300 bg-white px-3 py-2" onClick={() => setConfirmVisible(true)}>继续确认原批次</button>
        </div>
      ) : null}
      <section className="rounded-[24px] border border-sky-100 bg-white/88 p-5 shadow-sm sm:p-6">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.16em] text-brand-700">Step 1</p>
          <h2 className="mt-1 text-2xl font-black text-brand-950">搜索并勾选用户</h2>
          <p className="mt-2 text-sm font-bold text-slate-500">支持昵称、登录账号、用户 ID、UID、手机号和邮箱。更换关键词时，已选用户会保留。</p>
        </div>
        <form onSubmit={searchUsers} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            value={query}
            onChange={(event) => changeSearchQuery(event.target.value)}
            placeholder="昵称 / 登录账号 / 用户 ID / UID / 手机号 / 邮箱"
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-sky-100 bg-white px-4 text-sm font-bold outline-none focus:border-brand-300"
          />
          <button type="submit" disabled={searching || !query.trim()} className="min-h-11 rounded-xl bg-brand-700 px-5 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50">
            {searching ? '搜索中...' : '搜索用户'}
          </button>
        </form>

        {searchResults.length ? (
          <div className="mt-4 grid gap-2">
            <div className="flex items-center justify-between gap-2 text-sm font-bold text-slate-600"><span>搜索结果 {searchResults.length} 人</span><button type="button" onClick={toggleSearchResults} className="rounded border border-sky-200 px-3 py-2 text-brand-700">{searchResults.every(user => selectedUsers.some(item => item.id === user.id)) ? '取消全选' : '全选当前结果'}</button></div>
            {searchResults.map((user) => (
              <label key={user.id} className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-sky-100 bg-sky-50/60 p-3 text-left transition hover:border-sky-300 hover:bg-sky-50"><input type="checkbox" aria-label={'勾选 '+user.displayName+' UID '+formatUid(user.uid)} checked={selectedUsers.some(item => item.id === user.id)} onChange={() => toggleUser(user)} className="size-5 shrink-0 accent-brand-700" />
                <Avatar user={user} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-black text-brand-950">
                    <SearchMatchText value={user.displayName} query={user.searchMatch?.field === 'NICKNAME' || user.searchMatch?.field === 'DISPLAY_NAME' ? searchedQuery : ''} />
                  </span>
                  <span className="mt-1 block truncate text-xs font-bold text-slate-500">
                    内部账号：<SearchMatchText value={user.username} query={user.searchMatch?.field === 'LOGIN' ? searchedQuery : ''} /> · UID <SearchMatchText value={formatUid(user.uid)} query="" exact={user.searchMatch?.field === 'UID'} />
                  </span>
                  <span className="mt-1 block truncate text-xs font-bold text-slate-400">
                    <SearchMatchText value={user.phone || '未绑定手机'} query={user.searchMatch?.field === 'PHONE' ? searchedQuery : ''} /> · <SearchMatchText value={user.email || '未绑定邮箱'} query={user.searchMatch?.field === 'EMAIL' ? searchedQuery : ''} />
                  </span>
                  {user.searchMatch ? <span data-admin-user-match={user.searchMatch.field} className="mt-1 inline-flex rounded-full bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-700">{user.searchMatch.mode === 'EXACT' ? '精确' : user.searchMatch.mode === 'PREFIX' ? '开头' : '包含'}匹配：{adminUserMatchLabels[user.searchMatch.field]}</span> : null}
                </span>
                <span className="hidden shrink-0 text-right text-xs font-black text-slate-500 sm:block">经验 {user.experience}<br />挂号费 {user.points}</span>
              </label>
            ))}
          </div>
        ) : searchedQuery && !searching ? <p className="mt-4 rounded-xl bg-sky-50 p-4 text-sm font-bold text-slate-500">没有找到匹配的有效用户。</p> : null}

        {selectedUsers.length ? (
          <div className="mt-5 rounded-xl border border-brand-200 bg-brand-50/55 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-black text-brand-950">已勾选 {selectedUsers.length}/{USER_REWARD_BATCH_LIMIT} 人</p>
              <button type="button" onClick={() => setSelectedUsers([])} className="rounded border border-sky-200 bg-white px-3 py-2 text-xs font-bold text-brand-700">清空名单</button>
            </div>
            <div className="mt-2 grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {selectedUsers.map(user => <div key={user.id} className="flex min-w-0 items-center gap-2 rounded border border-sky-100 bg-white px-2 py-2">
                <Avatar user={user} size="size-8" />
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{user.displayName}</p><p className="truncate text-xs text-slate-500">UID {formatUid(user.uid)} · {user.username}</p></div>
                <button type="button" onClick={() => toggleUser(user)} aria-label={'移除 '+user.displayName+' UID '+formatUid(user.uid)} className="shrink-0 rounded px-2 py-1 text-sm font-black text-slate-500">×</button>
              </div>)}
            </div>
          </div>
        ) : null}
      </section>

      <section className="rounded-[24px] border border-sky-100 bg-white/88 p-5 shadow-sm sm:p-6">
        <p className="text-xs font-black uppercase tracking-[0.16em] text-brand-700">Step 2</p>
        <h2 className="mt-1 text-2xl font-black text-brand-950">填写奖励</h2>
        <form onSubmit={openConfirm} className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-black text-slate-700">
              奖励经验值
              <input type="number" min={0} max={USER_REWARD_MAX_AMOUNT} step={1} inputMode="numeric" value={experienceAmount} onChange={(event) => setExperienceAmount(event.target.value)} className="mt-2 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 text-sm font-bold outline-none focus:border-brand-300" />
              <span className="mt-1 block text-xs font-bold text-slate-400">可填 0；允许任意合理的正整数。</span>
            </label>
            <label className="block text-sm font-black text-slate-700">
              奖励挂号费
              <input type="number" min={0} max={USER_REWARD_MAX_AMOUNT} step={1} inputMode="numeric" value={registrationFeeAmount} onChange={(event) => setRegistrationFeeAmount(event.target.value)} className="mt-2 min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 text-sm font-bold outline-none focus:border-brand-300" />
              <span className="mt-1 block text-xs font-bold text-slate-400">可填 0；不会消耗普通获取额度。</span>
            </label>
          </div>
          <label className="block text-sm font-black text-slate-700">
            奖励说明 <span className="text-red-500">*</span>
            <textarea required value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} className="mt-2 min-h-28 w-full rounded-xl border border-sky-100 bg-white px-3 py-3 text-sm font-bold leading-6 outline-none focus:border-brand-300" placeholder="例如：投稿内容已被采纳" />
            <span className="mt-1 block text-xs font-bold text-slate-400">该说明会进入奖励记录、挂号费流水和用户通知中心。</span>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sky-100 pt-4">
            <p className="text-xs font-bold text-slate-500">经验值和挂号费可以单独或同时奖励，但不能同时为 0。</p>
            <button type="submit" disabled={!selectedUsers.length || submitting || Boolean(confirmDraft)} className="min-h-11 rounded-xl bg-brand-950 px-5 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50">发放奖励（{selectedUsers.length} 人）</button>
          </div>
        </form>
      </section>

      <section className="rounded-[24px] border border-sky-100 bg-white/88 p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.16em] text-brand-700">Audit History</p>
            <h2 className="mt-1 text-2xl font-black text-brand-950">奖励历史记录</h2>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[220px_180px_150px_150px_auto]">
            <input value={historyUserQuery} onChange={(event) => setHistoryUserQuery(event.target.value)} placeholder="按用户 / UID 查询" className="min-h-10 rounded-xl border border-sky-100 px-3 text-sm font-bold outline-none" />
            <select value={historyOperatorId} onChange={(event) => setHistoryOperatorId(event.target.value)} className="min-h-10 rounded-xl border border-sky-100 px-3 text-sm font-bold outline-none"><option value="">全部操作管理员</option>{operators.map((operator) => <option key={operator.id} value={operator.id}>{operator.name} · {formatUid(operator.uid)}</option>)}</select>
            <input type="date" value={historyFrom} onChange={(event) => setHistoryFrom(event.target.value)} aria-label="开始日期" className="min-h-10 rounded-xl border border-sky-100 px-3 text-sm font-bold outline-none" />
            <input type="date" value={historyTo} onChange={(event) => setHistoryTo(event.target.value)} aria-label="结束日期" className="min-h-10 rounded-xl border border-sky-100 px-3 text-sm font-bold outline-none" />
            <button type="button" onClick={applyHistoryFilters} disabled={historyLoading} className="min-h-10 rounded-xl bg-brand-700 px-4 text-sm font-black text-white disabled:opacity-50">筛选</button>
          </div>
        </div>
        <div className="mt-5 overflow-x-auto">
          <table className="min-w-[900px] w-full border-separate border-spacing-y-2 text-left text-sm">
            <thead className="text-xs font-black text-slate-400"><tr><th className="px-3 py-2">用户</th><th className="px-3 py-2">经验值</th><th className="px-3 py-2">挂号费</th><th className="px-3 py-2">奖励说明</th><th className="px-3 py-2">操作人</th><th className="px-3 py-2">发放时间</th></tr></thead>
            <tbody>
              {historyLoading ? <tr><td colSpan={6} className="rounded-xl bg-sky-50 px-4 py-8 text-center font-bold text-slate-500">加载中...</td></tr> : history.length ? history.map((item) => (
                <tr key={item.rewardId} className="bg-white shadow-sm"><td className="rounded-l-xl px-3 py-3"><p className="font-black text-brand-950">{item.nickname}</p><p className="mt-1 text-xs font-bold text-slate-500">UID {formatUid(item.userUid)}</p><p className="mt-1 text-[11px] font-bold text-slate-400">内部账号：{item.username}</p></td><td className="px-3 py-3 font-black text-emerald-700">{item.experienceAmount > 0 ? `+${item.experienceAmount}` : '—'}</td><td className="px-3 py-3 font-black text-emerald-700">{item.registrationFeeAmount > 0 ? `+${item.registrationFeeAmount}` : '—'}</td><td className="max-w-xs whitespace-pre-wrap px-3 py-3 font-bold text-slate-600">{item.reason}</td><td className="px-3 py-3 font-bold text-slate-600">{item.operatorName}</td><td className="rounded-r-xl px-3 py-3 font-bold text-slate-500">{formatTime(item.createdAt)}</td></tr>
              )) : <tr><td colSpan={6} className="rounded-xl bg-sky-50 px-4 py-8 text-center font-bold text-slate-500">暂无匹配的奖励记录。</td></tr>}
            </tbody>
          </table>
        </div>
        {historyTotal > USER_REWARD_PAGE_SIZE ? <Pagination currentPage={historyPage} totalPages={historyTotalPages} onPageChange={(page) => { setHistoryPage(page); void loadHistory(page) }} disabled={historyLoading} ariaLabel="奖励记录分页" className="mt-4" /> : null}
      </section>

      <ConfirmDialog
        open={Boolean(confirmDraft) && confirmVisible}
        title="确认发放奖励？"
        description={confirmationText}
        error={error}
        confirmLabel={attempted ? '确认原批次' : '确认发放'}
        cancelLabel={attempted ? '稍后确认' : '取消'}
        loading={submitting}
        onConfirm={() => void submitReward()}
        onCancel={() => {
          if (submitting) return
          if (attempted) { setConfirmVisible(false); return }
          {
            setConfirmDraft(null)
            setTransactionId('')
            setError('')
          }
        }}
      >
        <div className="mt-3 max-h-36 overflow-y-auto border border-sky-100 p-2 text-xs text-slate-600">{confirmDraft?.users.map(user => <p key={user.id} className="truncate py-1">{user.displayName} · UID {formatUid(user.uid)} · {user.username}</p>)}</div>
      </ConfirmDialog>
    </div>
  )
}
