'use client'

import { useRef, useState, type FormEvent } from 'react'
import { SafeAvatar } from '@/components/SafeAvatar'
import type { AvatarFramePublicInfo } from '@/lib/avatar-frame'
import { createBrowserAccountTransport, type BrowserAccountAction, type BrowserAccountView } from '@/lib/web-account-browser'

export type WebAccountRow = Readonly<{
  slotId: string
  uid: number
  nickname: string
  avatarUrl: string | null
  frame: AvatarFramePublicInfo | null
  current: boolean
  status: 'VALID' | 'EXPIRED'
}>

export type AccountSwitcherSnapshot = Readonly<{
  view: BrowserAccountView | null
  accounts: readonly WebAccountRow[]
  maxSlots: number
}>

type Options = Readonly<{
  snapshot: AccountSwitcherSnapshot
  beforeChange: (action: BrowserAccountAction['action']) => Promise<boolean>
  onIdentityChange: () => void
  onUncertainOutcome: () => void
}>

const actionClass = 'min-h-11 rounded-xl border border-current/15 px-4 text-sm font-medium transition-colors hover:bg-current/5 disabled:cursor-not-allowed disabled:opacity-50'
const fieldClass = 'min-h-11 w-full rounded-xl border border-current/20 bg-transparent px-3 text-base focus-visible:outline-2'
const labels: Record<string, string> = {
  AUTH_REQUIRED: '目前的登入狀態已失效，請重新登入。',
  REAUTH_REQUIRED: '登入狀態已過期，請重新驗證。',
  INVALID_CREDENTIALS: '帳號或密碼不正確。',
  INVALID_INPUT: '請檢查帳號及密碼後重試。',
  RATE_LIMITED: '嘗試過於頻繁，請稍後再試。',
  LIMIT_REACHED: '已達本瀏覽器可儲存的帳號上限。',
  SLOT_NOT_AVAILABLE: '這個帳號已變更，請更新列表後再試。',
  DISABLED: '切換帳號暫未開放。',
}

/** Integration owns draft preservation and cleanup before it allows an identity change. */
export function AccountSwitcherPanel({ snapshot, beforeChange, onIdentityChange, onUncertainOutcome }: Options) {
  const [transport] = useState(() => createBrowserAccountTransport())
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState('')
  const [manage, setManage] = useState(false)
  const [login, setLogin] = useState<'add' | WebAccountRow | null>(null)
  const [identifierType, setIdentifierType] = useState<'email' | 'phone'>('email')
  const [confirm, setConfirm] = useState<WebAccountRow | 'all' | 'current' | null>(null)
  const locked = useRef(false)
  const accounts = [...snapshot.accounts].sort((a, b) => Number(b.current) - Number(a.current))

  async function submit(action: BrowserAccountAction, row?: WebAccountRow) {
    if (locked.current) return
    locked.current = true
    setWorking(true)
    setMessage('')
    let superseded = false
    try {
      if (!await beforeChange(action.action)) return
      const result = await transport.change(action, snapshot.view ?? undefined)
      if (result.ok) {
        superseded = true
        onIdentityChange()
      } else if (['OUTCOME_UNKNOWN', 'STALE_ACCOUNT_VIEW', 'IDENTITY_UNAVAILABLE'].includes(result.code)) {
        superseded = true
        setMessage('無法確認目前帳號狀態，正在重新確認。')
        onUncertainOutcome()
      } else if (result.code === 'REAUTH_REQUIRED' && action.action === 'switch' && row) {
        setLogin(row)
      } else {
        setMessage(labels[result.code] ?? '未能完成操作，請稍後再試。')
      }
    } catch {
      if (!superseded) setMessage('未能完成操作，請稍後再試。')
    } finally {
      if (!superseded) {
        locked.current = false
        setWorking(false)
      }
    }
  }

  function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (locked.current || !login) return
    const form = event.currentTarget
    const data = new FormData(form)
    const passwordInput = form.elements.namedItem('password')
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = ''
    const credentials = { identifierType, identifier: String(data.get('identifier') ?? '').trim(), password: String(data.get('password') ?? '') }
    void submit(login === 'add' ? { action: 'add', login: credentials } : { action: 'reverify', slotId: login.slotId, login: credentials })
  }

  return (
    <section className="mx-auto w-full max-w-lg space-y-5 px-4 py-6" aria-labelledby="web-account-heading" aria-busy={working}>
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 id="web-account-heading" className="text-xl font-bold">切換帳號</h1>
          <p className="mt-1 text-sm opacity-75">登入狀態只保留在這個瀏覽器。</p>
        </div>
        {snapshot.view && <button type="button" className={actionClass} disabled={working} aria-pressed={manage} onClick={() => { setManage(!manage); setConfirm(null); setLogin(null) }}>{manage ? '完成' : '管理'}</button>}
      </header>
      {!snapshot.view ? (
        <button type="button" className={actionClass} disabled={working} onClick={() => { void submit({ action: 'establish' }) }}>儲存目前登入</button>
      ) : (
        <>
          <ul className="divide-y divide-current/15 rounded-2xl border border-current/15" aria-label="已儲存帳號">
            {accounts.map((row) => (
              <li key={row.slotId} className="flex items-center gap-2 px-2 sm:px-3">
                <button type="button" className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-xl p-2 text-left hover:bg-current/5 disabled:hover:bg-transparent"
                  disabled={working || (row.current && row.status === 'VALID')}
                  onClick={() => { if (row.status === 'EXPIRED') setLogin(row); else void submit({ action: 'switch', slotId: row.slotId }, row) }}>
                  <SafeAvatar name={row.nickname} uid={row.uid} src={row.avatarUrl} frame={row.frame} className="h-10 w-10 shrink-0" frameOutset={4} scene="header" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{row.nickname}</span>
                    <span className="block text-xs opacity-70">UID {String(row.uid).padStart(5, '0')}</span>
                  </span>
                  <span className="shrink-0 text-right text-xs font-medium opacity-80">
                    {row.current && <span className="block">✓ 目前帳號</span>}
                    {row.status === 'EXPIRED' ? <span className="block">登入已過期</span> : !row.current && '可切換'}
                  </span>
                </button>
                {manage && <button type="button" className={actionClass} aria-label={'移除 ' + row.nickname} disabled={working} onClick={() => { setConfirm(row); setLogin(null) }}>移除</button>}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={actionClass} disabled={working || accounts.length >= snapshot.maxSlots} onClick={() => { setLogin('add'); setConfirm(null) }}>＋ 添加帳號</button>
            {manage && accounts.some((row) => row.current) && <button type="button" disabled={working} className={actionClass} onClick={() => { setConfirm('current'); setLogin(null) }}>退出目前帳號</button>}
            {manage && <button type="button" disabled={working} className={actionClass} onClick={() => { setConfirm('all'); setLogin(null) }}>退出全部帳號</button>}
          </div>
        </>
      )}
      {login && (
        <form className="space-y-3 rounded-2xl border border-current/15 p-4" onSubmit={submitLogin} aria-label={login === 'add' ? '添加帳號' : '重新驗證帳號'}>
          <p className="font-medium">{login === 'add' ? '登入要添加的帳號' : '重新驗證 ' + login.nickname}</p>
          <label className="block space-y-1"><span className="text-sm">登入方式</span>
            <select className={fieldClass} value={identifierType} onChange={(event) => setIdentifierType(event.currentTarget.value === 'phone' ? 'phone' : 'email')} disabled={working}>
              <option value="email">電子郵件</option><option value="phone">手機號碼</option>
            </select>
          </label>
          <label className="block space-y-1"><span className="text-sm">{identifierType === 'email' ? '電子郵件' : '手機號碼（境外號碼請含國碼）'}</span>
            <input required name="identifier" className={fieldClass} autoComplete="username" disabled={working} inputMode={identifierType === 'email' ? 'email' : 'tel'} />
          </label>
          <label className="block space-y-1"><span className="text-sm">密碼</span>
            <input required name="password" className={fieldClass} autoComplete="current-password" disabled={working} type="password" />
          </label>
          <div className="flex gap-2"><button className={actionClass} disabled={working}>驗證並切換</button>
            <button type="button" className={actionClass} disabled={working} onClick={() => setLogin(null)}>取消</button></div>
        </form>
      )}
      {confirm && (
        <div className="space-y-3 rounded-2xl border border-current/20 p-4" role="group" aria-label="確認退出或移除">
          <p className="text-sm">{confirm === 'all' ? '確定退出這個瀏覽器的所有帳號？' : confirm === 'current' ? '確定退出目前帳號？' : '確定從這個瀏覽器移除 ' + confirm.nickname + '？'}</p>
          <div className="flex gap-2"><button type="button" className={actionClass} disabled={working}
            onClick={() => { void submit(confirm === 'all' ? { action: 'logout-all', confirmed: true } : confirm === 'current' ? { action: 'logout-active' } : { action: 'remove', slotId: confirm.slotId }) }}>確認</button>
            <button type="button" className={actionClass} disabled={working} onClick={() => setConfirm(null)}>取消</button></div>
        </div>
      )}
      <p role="status" className="text-sm">{message || (working ? '處理中…' : '')}</p>
    </section>
  )
}
