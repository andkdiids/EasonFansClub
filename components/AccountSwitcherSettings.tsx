'use client'

import { useEffect, useRef, useState } from 'react'
import { AccountSwitcherPanel } from './AccountSwitcherPanel'
import { clearNavigationCache } from '@/lib/clear-navigation-cache'
import { createBrowserAccountTransport, openBrowserAccountInvalidation, type BrowserAccountView } from '@/lib/web-account-browser'
import { webAccountDocumentDraftGuard, type AccountDraftChoice } from '@/lib/web-account-draft-guard'
import { snapshotForSettingsDocument, type AccountSwitcherSnapshot } from '@/lib/web-account-snapshot'

type Props = Readonly<{ ownerId: string; uid: number; view: BrowserAccountView | null }>

export function AccountSwitcherSettings({ ownerId, uid, view }: Props) {
  // The server-rendered identity is immutable for this document. Never adopt
  // another browser view from a late or unexpected list response.
  const [expected] = useState(() => ({ ownerId, uid, view }))
  const [snapshot, setSnapshot] = useState<AccountSwitcherSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [stale, setStale] = useState(false)
  const [retry, setRetry] = useState(0)
  const [choiceOpen, setChoiceOpen] = useState(false)
  const resolveChoice = useRef<((choice: AccountDraftChoice) => void) | null>(null)
  const invalidated = useRef(false)
  const invalidation = useRef<ReturnType<typeof openBrowserAccountInvalidation>>(null)

  useEffect(() => {
    let cancelled = false
    void createBrowserAccountTransport().list(expected.view ?? undefined).then((reply) => {
      if (cancelled || invalidated.current) return
      const next = snapshotForSettingsDocument(reply, expected)
      setSnapshot(next)
      if (reply.code === 'STALE_ACCOUNT_VIEW' || (reply.ok && !next)) setStale(true)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [expected, retry])

  useEffect(() => {
    invalidation.current = openBrowserAccountInvalidation(() => {
      invalidated.current = true
      setSnapshot(null)
      setStale(true)
      setLoading(false)
      resolveChoice.current?.('cancel')
      resolveChoice.current = null
      setChoiceOpen(false)
    })
    return () => {
      invalidation.current?.close()
      resolveChoice.current?.('cancel')
      resolveChoice.current = null
    }
  }, [])

  async function beforeChange() {
    if (stale || invalidated.current) return false
    const prepared = await webAccountDocumentDraftGuard.prepare(expected.ownerId, () => new Promise<AccountDraftChoice>((resolve) => {
      resolveChoice.current = resolve
      setChoiceOpen(true)
    }))
    return prepared && !invalidated.current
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
    invalidation.current?.notify()
    const clear = Promise.resolve().then(clearNavigationCache).catch(() => undefined)
    void Promise.race([clear, new Promise<void>((resolve) => window.setTimeout(resolve, 500))])
      .finally(() => window.location.replace('/settings/accounts'))
  }

  function uncertainOutcome() {
    // Do not replay writes, clear drafts, or silently adopt an unknown identity.
    invalidated.current = true
    setSnapshot(null)
    setStale(true)
    setLoading(false)
  }

  const buttonClass = 'min-h-11 rounded-xl border border-current/15 px-4 text-sm font-medium'
  if (!snapshot) return <div className="space-y-3 p-5" aria-live="polite">
    <h1 className="text-xl font-semibold">切換帳號</h1>
    <p>{loading ? '正在確認登入狀態…' : stale ? '目前帳號已變更，請更新頁面重新確認。' : '暫時無法確認帳號，請稍後再試。'}</p>
    {!loading && <button type="button" className={buttonClass} onClick={() => {
      if (stale) window.location.replace('/settings/accounts')
      else { setLoading(true); setRetry((value) => value + 1) }
    }}>{stale ? '更新頁面' : '重試'}</button>}
  </div>

  return <>
    <AccountSwitcherPanel snapshot={snapshot} ownerId={ownerId} beforeChange={beforeChange}
      onIdentityChange={confirmedChange} onUncertainOutcome={uncertainOutcome} />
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