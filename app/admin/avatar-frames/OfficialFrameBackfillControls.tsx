'use client'

import { useEffect, useRef, useState } from 'react'

type Backfill = {
  id: string
  phase: 'previewing' | 'ready' | 'granting' | 'complete' | 'failed'
  updatedAt: number
  scanned: number
  eligible: number
  granted: number
  failures: number
  previewCount: number | null
  error: string | null
}
const phaseLabel: Record<Backfill['phase'], string> = {
  previewing: '正在预览扫描（不会发放）', ready: '预览完成', granting: '后台补发中', complete: '补发完成', failed: '扫描未完整完成',
}
const messages: Record<string, string> = {
  OFFER_UNAVAILABLE: '请先启用并保存自动发放规则，且当前时间必须在允许发放的范围内。',
  OFFER_CHANGED: '已保存的发放规则或有效期已变更，任务已停止，请重新预览。',
  PREVIEW_REQUIRED: '预览已失效或不可由当前账号确认，请重新预览。',
  JOB_CHANGED: '任务状态发生变化，请刷新后重试。',
  CANDIDATES_FAILED: '部分记录处理失败。可重新预览并补发，已发放的不会重复发放。',
  SCAN_FAILED: '扫描暂未完成，请重新预览。',
  RETRYING: '本批处理遇到临时错误，后台会重试。',
}

export function OfficialFrameBackfillControls({ endpoint, disabled }: { endpoint: string; disabled: boolean }) {
  const [job, setJob] = useState<Backfill | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const actionSequence = useRef(0)
  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    async function poll() {
      const sequence = actionSequence.current
      try {
        const response = await fetch(endpoint + '?backfill=1', { cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw new Error()
        const result = await response.json() as { backfill: Backfill | null }
        if (!controller.signal.aborted && actionSequence.current === sequence && sequence % 2 === 0) setJob(result.backfill)
      } catch { /* retain existing progress through brief network drops */ }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 4000)
    }
    void poll()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [endpoint])

  async function start(action: 'preview' | 'confirm') {
    if (busy || disabled || actionSequence.current % 2 !== 0) return
    actionSequence.current++
    setBusy(true); setError('')
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'preview' ? { action } : { action, previewId: job?.id }) })
      const body = await response.json()
      if (!response.ok) throw new Error(messages[body.code] ?? '请求未成功，请稍后再试。')
      setJob(body.backfill)
      setConfirming(false)
    } catch (err) { setError(err instanceof Error ? err.message : '请求未成功，请稍后再试。') }
    finally { actionSequence.current++; setBusy(false) }
  }
  const working = job?.phase === 'previewing' || job?.phase === 'granting'
  const button = 'rounded-lg border border-slate-200 px-3 py-2 font-medium disabled:opacity-50 dark:border-slate-700'
  return <section aria-label="历史补发" className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
    <h3 className="font-bold">历史补发</h3>
    <p className="text-slate-600 dark:text-slate-300">仅检查此头像框。预览不发放；确认后后台按当前已保存规则分批补发，不改变原有资格、发放时间或佩戴状态。</p>
    {disabled ? <p>请先启用并保存此规则。</p> : null}
    {job ? <div role="status">
      <p>{phaseLabel[job.phase]} · 已检查 {job.scanned} 人</p>
      {job.previewCount === null ? <p>当前符合条件且未持有：{job.eligible} 人</p>
        : <p>预览时符合条件：{job.previewCount} 人 · 本次实际发放：{job.granted} 人</p>}
      {job.failures ? <p>处理失败：{job.failures} 人</p> : null}
      {job.error ? <p>{messages[job.error] ?? '处理暂未完成。'}</p> : null}
    </div> : null}
    {error ? <p role="alert" className="text-red-700 dark:text-red-300">{error}</p> : null}
    {working ? <p>关闭页面不会停止后台任务。</p> : null}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={disabled || busy || working} onClick={() => { setConfirming(false); void start('preview') }}>预览补发</button>
      <button type="button" className={button} disabled={disabled || busy || job?.phase !== 'ready' || !job.eligible || confirming} onClick={() => setConfirming(true)}>确认补发</button>
    </div>
    {confirming && job?.phase === 'ready' ? <div className="space-y-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-800">
      <p>预览显示 {job.eligible} 人符合条件。实际发放前会重新核验，已获得者不会重复领取。</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy || disabled} onClick={() => void start('confirm')}>启动扫描并补发</button>
        <button type="button" className={button} disabled={busy} onClick={() => setConfirming(false)}>取消</button>
      </div>
    </div> : null}
  </section>
}
