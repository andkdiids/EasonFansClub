'use client'

import { useEffect, useRef, useState } from 'react'
import { AccountSwitcherPanel } from './AccountSwitcherPanel'
import { clearNavigationCache } from '@/lib/clear-navigation-cache'
import { createBrowserAccountTransport, openBrowserAccountInvalidation, type BrowserAccountView } from '@/lib/web-account-browser'
import { webAccountDocumentDraftGuard, type AccountDraftChoice, type AccountDraftTransitionPlan } from '@/lib/web-account-draft-guard'
import { snapshotForSettingsDocument, type AccountSwitcherSnapshot } from '@/lib/web-account-snapshot'
import { prepareOtherDocumentDrafts } from '@/lib/web-account-cross-tab-draft'

type Props = Readonly<{ ownerId: string; uid: number; view: BrowserAccountView | null }> | Readonly<{ ownerId: null; uid: null; view: BrowserAccountView }>

export function AccountSwitcherSettings(props: Props) {
  // The server-rendered identity is immutable for this document. Never adopt
  // another browser view from a late or unexpected list response.
  const [expected] = useState(() => props)
  const ownerId = expected.ownerId
  const [snapshot, setSnapshot] = useState<AccountSwitcherSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [draftNotice, setDraftNotice] = useState('')
  const [stale, setStale] = useState(false)
  const [reauthRequired, setReauthRequired] = useState(false)
  const [retry, setRetry] = useState(0)
  const [refreshUnavailable, setRefreshUnavailable] = useState(false)
  const refreshSnapshot = useRef<(() => Promise<void>) | null>(null)
  const [choiceOpen, setChoiceOpen] = useState(false)
  const resolveChoice = useRef<((choice: AccountDraftChoice) => void) | null>(null)
  const draftPlan = useRef<AccountDraftTransitionPlan | null>(null)
  const invalidated = useRef(false)
  const invalidation = useRef<ReturnType<typeof openBrowserAccountInvalidation>>(null)

  useEffect(() => {
    let cancelled = false
    void createBrowserAccountTransport().list(expected.view ?? undefined).then((reply) => {
      if (cancelled || invalidated.current) return
      const next = snapshotForSettingsDocument(reply, expected)
      setSnapshot(next)
      setReauthRequired(!expected.view && reply.code === 'REAUTH_REQUIRED')
      if (reply.code === 'STALE_ACCOUNT_VIEW' || reply.code === 'AUTH_REQUIRED' || reply.code === 'WEB_ACCOUNT_AUTH_REQUIRED' || (reply.ok && !next)) setStale(true)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [expected, retry])

  useEffect(() => {
    invalidation.current = openBrowserAccountInvalidation(() => {
      invalidated.current = true
      draftPlan.current?.cancel()
      draftPlan.current = null
      setSnapshot(null)
      setStale(true)
      setLoading(false)
      resolveChoice.current?.('cancel')
      resolveChoice.current = null
      setChoiceOpen(false)
    })
    return () => {
      invalidation.current?.close()
      draftPlan.current?.cancel()
      resolveChoice.current?.('cancel')
      resolveChoice.current = null
    }
  }, [])

  useEffect(() => {
    // Reconcile only the document's original, pinned group. A stale or
    // replaced actor must still navigate afresh; a transient error is unknown.
    const view = expected.view
    if (!view || stale || loading) return
    let cancelled = false
    let pending = false
    const verify = async () => {
      if (cancelled || pending || invalidated.current || document.visibilityState !== 'visible') return
      pending = true
      try {
        const reply = await createBrowserAccountTransport().list(view)
        if (cancelled || invalidated.current) return
        const next = snapshotForSettingsDocument(reply, expected)
        if (reply.code === 'STALE_ACCOUNT_VIEW' || reply.code === 'AUTH_REQUIRED' || reply.code === 'WEB_ACCOUNT_AUTH_REQUIRED' || (reply.ok && !next)) {
          invalidated.current = true
          setSnapshot(null)
          setStale(true)
          setLoading(false)
        } else if (next) {
          setSnapshot(next)
          setRefreshUnavailable(false)
        } else {
          // Do not overwrite a known snapshot with synthetic expiry, or adopt
          // another account, when the network or identity service is unavailable.
          setRefreshUnavailable(true)
        }
      } finally { pending = false }
    }
    refreshSnapshot.current = verify
    window.addEventListener('focus', verify)
    window.addEventListener('online', verify)
    window.addEventListener('pageshow', verify)
    document.addEventListener('visibilitychange', verify)
    return () => {
      cancelled = true
      if (refreshSnapshot.current === verify) refreshSnapshot.current = null
      window.removeEventListener('focus', verify)
      window.removeEventListener('online', verify)
      window.removeEventListener('pageshow', verify)
      document.removeEventListener('visibilitychange', verify)
    }
  }, [expected, stale, loading])

  async function beforeChange() {
    setDraftNotice('')
    if (stale || invalidated.current) return false
    // Recovery shell contains no business actor or editors, and cannot save or discard a former account's drafts.
    if (expected.ownerId === null) return true
    const prepared = await webAccountDocumentDraftGuard.plan(expected.ownerId, () => new Promise<AccountDraftChoice>((resolve) => {
      resolveChoice.current = resolve
      setChoiceOpen(true)
    }))
    if (!prepared || invalidated.current || !prepared.valid()) { prepared?.cancel(); return false }
    if (!await prepareOtherDocumentDrafts() || invalidated.current || !prepared.valid()) {
      prepared.cancel()
      setDraftNotice('另一个标签页可能有未保存内容，请处理后再切换。')
      return false
    }
    draftPlan.current = prepared
    return true
  }

  function choose(choice: AccountDraftChoice) {
    resolveChoice.current?.(choice)
    resolveChoice.current = null
    setChoiceOpen(false)
  }

  function confirmedChange() {
    // Only after a confirmed server transition, retire view caches (not UID-
    // scoped drafts), tell other documents to reconcile, and replace the document.
    invalidated.current = true
    const preserved = expected.ownerId === null || (draftPlan.current?.confirm() ?? false)
    draftPlan.current = null
    invalidation.current?.notify()
    window.dispatchEvent(new Event('ecfc:account-view-invalidated'))
    if (!preserved) { setSnapshot(null); setStale(true); setLoading(false); return }
    const clear = Promise.resolve().then(clearNavigationCache).catch(() => undefined)
    void Promise.race([clear, new Promise<void>((resolve) => window.setTimeout(resolve, 500))])
      .finally(() => window.location.replace('/settings/accounts'))
  }

  function rejected() {
    draftPlan.current?.cancel()
    draftPlan.current = null
  }

  function uncertainOutcome() {
    rejected()
    // Do not replay writes, clear drafts, or silently adopt an unknown identity.
    invalidated.current = true
    setSnapshot(null)
    setStale(true)
    setLoading(false)
  }

  const buttonClass = 'min-h-11 rounded-xl border border-current/15 px-4 text-sm font-medium'
  if (!snapshot && reauthRequired && !stale) return <div className="space-y-3 p-5" aria-live="polite">
    <h1 className="text-xl font-semibold">切換帳號</h1>
    <p>目前帳號需要重新驗證，才能啟用多帳號管理。你現有的網站登入狀態不受影響。</p>
    <div className="flex flex-wrap gap-2">
      <a className={buttonClass + ' inline-flex items-center'} href="/login?next=%2Fsettings%2Faccounts">重新驗證目前帳號</a>
      <a className={buttonClass + ' inline-flex items-center'} href="/settings">返回設定</a>
    </div>
  </div>
  if (!snapshot) return <div className="space-y-3 p-5" aria-live="polite">
    <h1 className="text-xl font-semibold">切換帳號</h1>
    <p>{loading ? '正在確認登入狀態…' : stale ? '目前帳號已變更，請更新頁面重新確認。' : '暫時無法確認帳號，請稍後再試。'}</p>
    {!loading && <button type="button" className={buttonClass} onClick={() => {
      if (stale) window.location.replace('/settings/accounts')
      else { setLoading(true); setRetry((value) => value + 1) }
    }}>{stale ? '更新頁面' : '重試'}</button>}
  </div>

  return <>
    <AccountSwitcherPanel snapshot={snapshot} ownerId={ownerId ?? undefined} autoEstablish beforeChange={beforeChange}
      onIdentityChange={confirmedChange} onUncertainOutcome={uncertainOutcome} onRejected={rejected} />
    {refreshUnavailable && <p className="px-4 pb-4 text-sm" role="status">暫時無法更新登入狀態，請稍後重試。 <button type="button" className={buttonClass} onClick={() => { void refreshSnapshot.current?.() }}>重試</button></p>}
    {draftNotice && <p className="px-4 pb-4 text-sm" role="status">{draftNotice}</p>}
    {choiceOpen && <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-label="儲存草稿">
      <section className="w-full max-w-sm space-y-4 rounded-xl bg-[var(--surface)] p-5 text-[var(--foreground)]">
        <p>当前内容尚未保存，是否保存草稿后切换账号？</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={() => choose('save')}>保存并切换</button>
          <button type="button" className={buttonClass} onClick={() => choose('discard')}>放弃并切换</button>
          <button type="button" className={buttonClass} onClick={() => choose('cancel')}>取消</button>
        </div>
      </section>
    </div>}
  </>
}