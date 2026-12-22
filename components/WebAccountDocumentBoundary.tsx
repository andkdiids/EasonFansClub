'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { clearNavigationCache } from '@/lib/clear-navigation-cache'
import { openBrowserAccountInvalidation, probeWebAccountDocument, renewBrowserAccount, type BrowserAccountView } from '@/lib/web-account-browser'
import { webAccountDocumentDraftGuard } from '@/lib/web-account-draft-guard'
import { listenForOtherDocumentDrafts } from '@/lib/web-account-cross-tab-draft'

type Props = Readonly<{ ownerId: string; view: BrowserAccountView | null; legacyVersion?:string; children: ReactNode }>

/** Only mounted when the complete runtime is enabled. A broadcast is an
 * invalidation hint, never proof of a new identity; revalidate on the server. */
export function WebAccountDocumentBoundary({ ownerId, view, legacyVersion,children }: Props) {
  const [identity] = useState(() => ({ ownerId, view,legacyVersion }))
  const [retired, setRetired] = useState<null | 'clean' | 'preserve'>(null)
  const retiredRef = useRef(false)

  useEffect(() => {
    let stopped = false
    let pending = false
    let queued = false
    let timer: number | undefined
    let lastRenewal=0
    async function verify() {
      if (stopped || retiredRef.current) return
      if (pending) { queued = true; return }
      pending = true
      try {
        let status = await probeWebAccountDocument(identity)
        if(status==='current'&&identity.view&&document.visibilityState==='visible'&&Date.now()-lastRenewal>=3600000&&!stopped&&!retiredRef.current){
          // A single foreground attempt per hour/document; the server's
          // transaction also serialises racing tabs. Never renew inactive slots.
          lastRenewal=Date.now()
          const renewal=await renewBrowserAccount(identity.view)
          if(renewal==='changed')status='changed'
        }
        if (stopped || retiredRef.current || status !== 'changed') return
        retiredRef.current = true
        stopDraftListener?.()
        // The server confirmed the old view is unusable. Do not move unsaved
        // data to the new account or pretend a stale document can safely save.
        const draft = webAccountDocumentDraftGuard.status(identity.ownerId)
        window.dispatchEvent(new Event('ecfc:account-view-invalidated'))
        if (draft !== 'clean') {
          setRetired('preserve')
          return
        }
        setRetired('clean')
        const clear = Promise.resolve().then(clearNavigationCache).catch(() => undefined)
        await Promise.race([clear, new Promise<void>((resolve) => window.setTimeout(resolve, 500))])
        if (!stopped) window.location.replace('/settings/accounts')
      } finally {
        pending = false
        if (queued && !stopped && !retiredRef.current) { queued = false; void verify() }
      }
    }
    const channel = openBrowserAccountInvalidation(() => { void verify() })
    const stopDraftListener = listenForOtherDocumentDrafts(identity.ownerId)
    const resumed = () => {
      if (document.visibilityState === 'visible') {
        window.clearTimeout(timer)
        timer = window.setTimeout(() => { void verify() }, 80)
      }
    }
    const pageRestored = (event: PageTransitionEvent) => { if (event.persisted) resumed() }
    window.addEventListener('focus', resumed)
    window.addEventListener('pageshow', pageRestored)
    window.addEventListener('online', resumed)
    document.addEventListener('visibilitychange', resumed)
    void verify()
    const foregroundRenewal=window.setInterval(()=>{if(document.visibilityState==='visible'&&identity.view)void verify()},3600000)
    return () => {
      stopped = true
      channel?.close()
      stopDraftListener?.()
      window.clearTimeout(timer)
      window.clearInterval(foregroundRenewal)
      window.removeEventListener('focus', resumed)
      window.removeEventListener('pageshow', pageRestored)
      window.removeEventListener('online', resumed)
      document.removeEventListener('visibilitychange', resumed)
    }
  }, [identity])

  return <>
    {retired !== 'clean' && <div hidden={Boolean(retired)} inert={Boolean(retired)} style={{ display: retired ? 'none' : 'contents' }}>{children}</div>}
    {retired && <main className="mx-auto max-w-lg p-6" role="status">
      <h1 className="text-xl font-semibold">账号已变更</h1>
      <p className="mt-2 text-sm">{retired === 'preserve'
        ? '另一个标签页已切换账号。原编辑内容暂时保留在此页面，不能以新账号提交。'
        : '正在重新确认当前账号…'}</p>
      {retired === 'preserve' && <p className="mt-2 text-sm">请返回原账号后从草稿箱继续编辑，暂不要关闭此标签页。</p>}
    </main>}
  </>
}